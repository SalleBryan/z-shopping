"""What the shop's staff do with its stock: GET and POST /admin/stock.

The Stock table has what is left to sell (stock.py). On the shelf there is more:
pieces of orders that are not packed yet, and those set aside for exchanges, are
sold but still there. So someone who counts by hand is shown both, and the site
sends by how many the count differs. A difference stays right when an order
comes in meanwhile, so nobody has to count twice; two people of the team who
save at the same time do not add up, and the second is told.

A colour and size that is not counted is always available; the first number given
for it starts the count. Beside `left`, the row of a product has:
  rev       new each time staff change it (orders leave it alone)
  changes   who changed what, newest first
"""

from __future__ import annotations

import os
import secrets
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import pieces
import staff
from common import BadRequest, error, logger, parse_json_body, response
from pieces import SLUG, Changed, rules
from return_rules import steps
from stock import TRIES, Levels

PERMISSION = "stock.edit"
# Orders whose pieces are sold and still on the shelf (as in web/src/lib/local-stock.ts); those of a packed one are in its parcel.
ON_SHELF = ("PENDING_PAYMENT", "PAID", "CONFIRMED")
WHY = ("arrived", "counted")


def _table(name: str) -> Any:
    return boto3.resource("dynamodb").Table(os.environ[name])


def _all(ask: Any, **asked: Any) -> list[dict[str, Any]]:
    """Every page of a query or a scan."""
    found: list[dict[str, Any]] = []
    while True:
        page = ask(**asked)
        found += page["Items"]
        if "LastEvaluatedKey" not in page:
            return found
        asked["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def waiting() -> Levels:
    """The pieces that are sold and still on the shelf."""
    orders, found = _table("ORDERS_TABLE"), defaultdict(lambda: defaultdict(int))
    lines: list[dict[str, Any]] = []
    for status in ON_SHELF:
        for order in _all(orders.query, IndexName="status", KeyConditionExpression=Key("status").eq(status)):
            lines += order["items"]
    for order in _all(orders.query, IndexName="returns", KeyConditionExpression=Key("returnsOpen").eq("open")):
        for ret in order.get("returns", []):
            if steps()[ret["status"]]["next"]:
                lines += ret.get("held", [])
    for line in lines:
        found[line["productId"]][f"{line['color']}|{line['size']}"] += int(line["quantity"])
    return {product: dict(variants) for product, variants in found.items()}


def _shown(product: dict[str, Any], row: dict[str, Any], sold: Levels) -> dict[str, Any]:
    edited = pieces.content_of(product) if product.get("edition") else None
    return {
        "id": product["id"],
        "left": pieces.plain(row.get("left", {})),
        "waiting": sold.get(product["id"], {}),
        **({"rev": row["rev"]} if "rev" in row else {}),
        **({"hidden": True} if product.get("hidden") else {}),
        # The page was built with the rest of a product nobody edited.
        **({"edition": int(product["edition"]), "card": pieces.card(edited), "colors": edited["colors"], "sizes": edited["sizes"]} if edited else {}),
        "changes": [{k: v for k, v in pieces.plain(c).items() if k != "byId"} for c in row.get("changes", [])],
    }


def every() -> dict[str, Any]:
    """The stock of every product in the shop."""
    names = {f"#{k}": k for k in ("id", "hidden", "edition", *(f for f in pieces.FIELDS if f != "description"))}
    products = _all(_table("PRODUCTS_TABLE").scan, ProjectionExpression=", ".join(names), ExpressionAttributeNames=names, ConsistentRead=True)
    rows = {r["id"]: r for r in _all(_table("STOCK_TABLE").scan, ConsistentRead=True)}
    sold = waiting()
    stock = [_shown(p, rows.get(p["id"], {}), sold) for p in sorted(products, key=lambda p: p["id"])]
    return {"stock": stock, "photos": pieces.photo_urls([s["card"]["image"] for s in stock if "image" in s.get("card", {})])}


def _asked(body: dict[str, Any], product: dict[str, Any]) -> dict[str, int]:
    """By how much each colour and size changes; checked against what the product has."""
    given, most = body.get("pieces"), rules()["stockMost"]
    has = {f"{c['id']}|{s}" for c in product["colors"] for s in product["sizes"]}
    if not isinstance(given, dict) or not given or not set(given) <= has:
        raise BadRequest("Send 'pieces': a number for colours and sizes the product has.")
    if any(isinstance(n, bool) or not isinstance(n, int) or abs(n) > most for n in given.values()):
        raise BadRequest(f"Each number must be a whole one, up to {most}.")
    return given


def _after(left: dict[str, int], asked: dict[str, int]) -> tuple[dict[str, int], list[dict[str, Any]]]:
    """What is left then, and what that changed."""
    now, lines = dict(left), []
    for variant, by in asked.items():
        was = left.get(variant)
        # Never below nothing: what is missing was sold to someone already.
        now[variant] = max(0, min(rules()["stockMost"], (was or 0) + by))
        if now[variant] != was:
            lines.append({"variant": variant, **({} if was is None else {"was": was}), "now": now[variant]})
    return now, lines


def change(who: staff.Member, body: dict[str, Any], at: datetime) -> dict[str, Any]:
    """The stock of a product after what arrived, a count by hand, or the end of counting it."""
    product_id = body.get("id")
    if not isinstance(product_id, str) or not SLUG.match(product_id):
        raise BadRequest("Send the 'id' of a product.")
    product = _table("PRODUCTS_TABLE").get_item(Key={"id": product_id}, ConsistentRead=True).get("Item")
    if product is None:
        raise BadRequest("There is no such product.")
    asked = None if body["do"] == "stop" else _asked(body, product)
    table = _table("STOCK_TABLE")
    for _ in range(TRIES):
        row = table.get_item(Key={"id": product_id}, ConsistentRead=True).get("Item", {})
        if row.get("rev") != body.get("rev"):
            raise Changed  # Someone of the team was quicker.
        left = {v: int(n) for v, n in row.get("left", {}).items()}
        now, lines = ({}, []) if asked is None else _after(left, asked)
        if now == left:
            return _shown(product, row, waiting())
        entry = {"at": at.isoformat(), "by": who.name, "byId": who.id, "what": body["do"], **({"pieces": lines} if lines else {})}
        sets = {"left": now, "rev": secrets.token_hex(6), "changes": [entry, *row.get("changes", [])][: rules()["historySize"]]}
        try:
            after = table.update_item(
                Key={"id": product_id},
                UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in sets),
                # Only if no order took a piece, and nobody else changed it, since it was read.
                ConditionExpression=("#left = :read" if "left" in row else "attribute_not_exists(#left)") + " AND " + ("#rev = :before" if "rev" in row else "attribute_not_exists(#rev)"),
                ExpressionAttributeNames={f"#{k}": k for k in sets},
                ExpressionAttributeValues={f":{k}": v for k, v in sets.items()} | ({":read": row["left"]} if "left" in row else {}) | ({":before": row["rev"]} if "rev" in row else {}),
                ReturnValues="ALL_NEW",
            )["Attributes"]
        except ClientError as exc:
            if exc.response["Error"]["Code"] in ("ConditionalCheckFailedException", "TransactionConflictException"):
                continue  # Read it again: an order most likely.
            raise
        return _shown(product, after, waiting())
    raise Changed


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        who = staff.enter(event, os.environ["SHOP"], datetime.now(UTC))
        who.need(PERMISSION)
        if event["requestContext"]["http"]["method"] == "GET":
            return response(200, every())
        body = parse_json_body(event)
        if not isinstance(body, dict) or body.get("do") not in (*WHY, "stop"):
            raise BadRequest(f"Say what to 'do': {', '.join(WHY)} or stop.")
        item = change(who, body, datetime.now(UTC))
        logger.info("Stock of %s: %s by %s", item["id"], body["do"], who.id)
        return response(200, {"item": item})
    except BadRequest as exc:
        return error(400, str(exc))
    except staff.NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except Changed:
        return response(409, {"error": "Someone changed this meanwhile.", "code": "changed"})
    except Exception:
        logger.exception("Unhandled error in stockroom handler")
        return error(500, "Something went wrong.")
