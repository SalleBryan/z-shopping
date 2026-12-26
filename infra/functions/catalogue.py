"""What the shop's staff do with its products: GET and POST /admin/products.

Texts, photos, colours and sizes, and new products, go through a draft
(pieces.py): GET /admin/products/{id} gives it, and GET /catalogue gives what
was published to the build of the site.

A price is what the next order pays (orders.py), and a hidden product cannot be
ordered, so both are in force as soon as they are saved. The pages ask for them
as they open (stock.py), and the site is built again with them.

What staff changed is kept on the product's own row of the Products table:
  price_cents   the price
  hidden        true while it is not on sale
  priced        true once someone set or confirmed the price
  rev           new at each change; loading the catalogue again (scripts/seed_products.py)
                leaves the price of a row that has one alone
  changes       who changed what, newest first
  costs         what a piece costs the shop, each with the time it began: only for whoever may see what the shop earns
  edition       how many times its texts and photos were published; none while it is as the shop's files say
"""

from __future__ import annotations

import os
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

import boto3
from botocore.exceptions import ClientError

import photos
import pieces
import staff
import terms
from alerts import wanted
from common import BadRequest, error, logger, parse_json_body, response, shared_rules
from pieces import SLUG, Changed, rules
from rebuild import start_update
from stock import whole

PERMISSION, EARNINGS = "products.edit", "money.view"


def _table() -> Any:
    return boto3.resource("dynamodb").Table(os.environ["PRODUCTS_TABLE"])


def _earns(who: staff.Member) -> bool:
    return EARNINGS in who.can and terms.has("summary")


def _shown(row: dict[str, Any], asked: dict[str, dict[str, Any]], earns: bool) -> dict[str, Any]:
    return {
        "id": row["id"], "price": whole(row["price_cents"]),
        **({"hidden": True} if row.get("hidden") else {}), **({"priced": True} if row.get("priced") else {}),
        **({"edition": int(row["edition"]), "card": pieces.card(pieces.content_of(row))} if row.get("edition") else {}),
        # At which prices people asked to be told of a lower one, and how many.
        **({"asked": prices} if (prices := asked.get(row["id"], {}).get("price")) else {}),
        "changes": [{k: whole(v) if k in ("was", "now") else v for k, v in c.items() if k != "byId"} for c in row.get("changes", []) if earns or c["what"] != "cost"],
        **({"cost": whole(row["costs"][-1]["cents"])} if earns and row.get("costs") else {}),
    }


def _rows() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    # By other names, since "hidden" is a word DynamoDB keeps for itself.
    names = {f"#{k}": k for k in ("id", "price_cents", "hidden", "priced", "changes", "costs", "edition", *pieces.FIELDS)}
    asked: dict[str, Any] = {"ProjectionExpression": ", ".join(names), "ExpressionAttributeNames": names, "ConsistentRead": True}
    while True:
        page = _table().scan(**asked)
        rows += page["Items"]
        if "LastEvaluatedKey" not in page:
            return sorted(rows, key=lambda r: r["id"])
        asked["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def every(earns: bool) -> dict[str, Any]:
    """Every product as the shop has it now. The page was built with the names and photos of those nobody edited."""
    drafts = {d["id"]: d for d in pieces.drafts()}
    asked = wanted()
    products = [_shown(r, asked, earns) | ({"draft": pieces.draft_note(drafts.pop(r["id"]))} if r["id"] in drafts else {}) for r in _rows()]
    products += [pieces.unpublished(d) for d in sorted(drafts.values(), key=lambda d: d["at"], reverse=True)]
    return {"products": products, "photos": pieces.photo_urls([p["card"]["image"] for p in products if "image" in p.get("card", {})])}


def one(product: str, earns: bool) -> dict[str, Any] | None:
    """One product with everything there is to edit; None when there is no such product."""
    found, row = pieces.piece(product), pieces.row_of(product)
    if found is None:
        return None
    draft = found.get("draft")
    shown = _shown(row, wanted(product), earns) | ({"draft": pieces.draft_note(draft)} if draft else {}) if row else pieces.unpublished(draft | {"id": product})
    return {"product": shown, "piece": found}


def _price(value: Any, what: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= rules()["maxPrice"]:
        raise BadRequest(f"Send '{what}' as a whole number from 1 to {rules()['maxPrice']}.")
    return value * 100


def _set_price(row: dict[str, Any], body: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """The price, or the same one again to say that it is right."""
    now, was = _price(body.get("price"), "price"), _price(body.get("was"), "was")
    if was != int(row["price_cents"]):
        raise Changed  # They were looking at another price.
    line = {"what": "price", "was": was, "now": now} if now != was else {"what": "confirm", "now": now}
    return {"price_cents": now, "priced": True}, line


def _hide(_row: dict[str, Any], _body: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    return {"hidden": True}, {"what": "hide"}


def _show(_row: dict[str, Any], _body: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    return {"hidden": False}, {"what": "show"}


def _set_cost(row: dict[str, Any], body: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """What a piece costs the shop from now on. Set again soon after, it puts the last one right instead."""
    cents, costs, now = _price(body.get("cost"), "cost"), row.get("costs", []), datetime.now(UTC)
    last = costs[-1] if costs else None
    if (body.get("was") is not None and _price(body["was"], "was")) != (int(last["cents"]) if last else False):
        raise Changed
    if last and int(last["cents"]) == cents:
        return {"costs": costs}, {"what": "cost"}  # Already so.
    limits = shared_rules("summary")
    slip = last and datetime.fromisoformat(last["from"]) > now - timedelta(hours=limits["costFixHours"])
    entry = {"from": last["from"] if slip else now.isoformat(), "cents": cents}
    return {"costs": [*(costs[:-1] if slip else costs), entry][-limits["costsKept"] :]}, {"what": "cost", **({"was": int(last["cents"])} if last else {}), "now": cents}


ACTIONS = {"price": _set_price, "hide": _hide, "show": _show, "cost": _set_cost}


def change(who: staff.Member, body: dict[str, Any], now: datetime) -> tuple[dict[str, Any], bool]:
    """The product after the change, and whether that is something shoppers see."""
    product = body.get("id")
    if not isinstance(product, str) or not SLUG.match(product):
        raise BadRequest("Send the 'id' of a product.")
    row = _table().get_item(Key={"id": product}, ConsistentRead=True).get("Item")
    if row is None:
        raise BadRequest("There is no such product.")
    earns = _earns(who)
    if body["do"] == "cost" and not earns:
        raise staff.NotYours("Your role does not include this.")
    sets, line = ACTIONS[body["do"]](row, body)
    if all(row.get(k, False) == v for k, v in sets.items()):
        return _shown(row, wanted(product), earns), False  # Already so.
    entry = {"at": now.isoformat(), "by": who.name, "byId": who.id, **line}
    sets |= {"rev": secrets.token_hex(6), "changes": [entry, *row.get("changes", [])][: rules()["historySize"]]}
    try:
        after = _table().update_item(
            Key={"id": product},
            UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in sets),
            # Only if it is still as it was read.
            ConditionExpression="price_cents = :read AND " + ("#rev = :before" if "rev" in row else "attribute_not_exists(#rev)"),
            ExpressionAttributeNames={f"#{k}": k for k in sets},
            ExpressionAttributeValues={f":{k}": v for k, v in sets.items()} | {":read": row["price_cents"]} | ({":before": row["rev"]} if "rev" in row else {}),
            ReturnValues="ALL_NEW",
        )["Attributes"]
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise Changed from exc
        raise
    return _shown(after, wanted(product), earns), line["what"] not in ("confirm", "cost")


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        http = event["requestContext"]["http"]
        if http.get("path", "").endswith("/catalogue"):
            return response(200, pieces.published(_rows()))
        now = datetime.now(UTC)
        who = staff.enter(event, os.environ["SHOP"], now)
        who.need(PERMISSION)
        if http["method"] == "GET":
            product = (event.get("pathParameters") or {}).get("id")
            if product is None:
                return response(200, every(_earns(who)))
            found = one(product, _earns(who)) if SLUG.match(product) else None
            return response(200, found) if found else error(404, "There is no such product.")
        body = parse_json_body(event)
        if not isinstance(body, dict) or not isinstance(body.get("do"), str) or body["do"] not in {*ACTIONS, *pieces.ACTIONS, "photo"}:
            raise BadRequest("Say what to 'do'.")
        if body["do"] == "photo":
            return response(200, photos.new(body.get("type")))
        if body["do"] in pieces.ACTIONS:
            if not (body["do"] == "draft" and body.get("id") is None) and not (isinstance(body.get("id"), str) and SLUG.match(body["id"])):
                raise BadRequest("Send the 'id' of a product.")
            product = pieces.ACTIONS[body["do"]](who, body, now)
            logger.info("Product %s: %s by %s", product, body["do"], who.id)
            started = {"started": start_update("The shop's products changed")} if body["do"] == "publish" else {}
            # A new product that was discarded is gone.
            return response(200, (one(product, _earns(who)) or {}) | started)
        product, seen = change(who, body, now)
        logger.info("Product %s: %s by %s", product["id"], body["do"], who.id)
        if seen:
            start_update("The shop's products changed")
        return response(200, {"product": product})
    except BadRequest as exc:
        return error(400, str(exc))
    except staff.NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except Changed:
        return response(409, {"error": "Someone changed this meanwhile.", "code": "changed"})
    except Exception:
        logger.exception("Unhandled error in catalogue handler")
        return error(500, "Something went wrong.")
