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
  at        what each place beside the shop itself has (places.py)
  moves     what is on its way between two places: {"id", "from", "to", "at", "by", "pieces"}

Pieces on their way are in neither place, so nobody can buy them until someone
says they arrived. The list of places is kept here too: changing it takes the
permission for settings, and more than one takes a plan that has it.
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
import terms
from common import BadRequest, error, logger, parse_json_body, response
from alerts import wanted
from pieces import SLUG, Changed, rules
from places import MAIN, ROW, at as in_place, kept, listed
from return_rules import steps
from stock import TRIES, Levels

PERMISSION = "stock.edit"
# Orders whose pieces are sold and still on the shelf (as in web/src/lib/local-stock.ts); those of a packed one are in its parcel.
ON_SHELF = ("PENDING_PAYMENT", "PAID", "CONFIRMED")
WHY = ("arrived", "counted")
MOVING = ("move", "here", "undo")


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


def waiting() -> dict[str, Levels]:
    """The pieces that are sold and still on the shelf, by the place whose shelf it is."""
    orders = _table("ORDERS_TABLE")
    found: dict[str, Any] = defaultdict(lambda: defaultdict(lambda: defaultdict(int)))

    def add(line: dict[str, Any], place: str, n: int) -> None:
        found[place][line["productId"]][f"{line['color']}|{line['size']}"] += n

    for status in ON_SHELF:
        for order in _all(orders.query, IndexName="status", KeyConditionExpression=Key("status").eq(status)):
            rest: dict[tuple[str, str, str], int] = defaultdict(int)
            for line in order.get("held", []):
                rest[line["productId"], line["color"], line["size"]] += int(line["quantity"])
                # What is packed, or on its way to where it will be, is on no shelf.
                if "from" not in line and not line.get("packed"):
                    add(line, line.get("place", MAIN), int(line["quantity"]))
            for line in order["items"]:
                key = line["productId"], line["color"], line["size"]
                known = min(rest[key], int(line["quantity"]))
                rest[key] -= known
                # Not counted when it was ordered: it is wherever the order leaves from.
                if n := int(line["quantity"]) - known:
                    add(line, order.get("places", [MAIN])[0], n)
    for order in _all(orders.query, IndexName="returns", KeyConditionExpression=Key("returnsOpen").eq("open")):
        for ret in order.get("returns", []):
            if steps()[ret["status"]]["next"]:
                for line in ret.get("held", []):
                    add(line, line.get("place", MAIN), int(line["quantity"]))
    return {place: {product: dict(variants) for product, variants in products.items()} for place, products in found.items()}


def _shown(product: dict[str, Any], row: dict[str, Any], sold: dict[str, Levels], where: list[dict[str, Any]], asked: dict[str, dict[str, Any]]) -> dict[str, Any]:
    edited = pieces.content_of(product) if product.get("edition") else None
    return {
        "id": product["id"],
        "left": kept(row, MAIN),
        "waiting": sold.get(MAIN, {}).get(product["id"], {}),
        **({"at": {p["id"]: {"left": kept(row, p["id"]), "waiting": sold.get(p["id"], {}).get(product["id"], {})} for p in where if p["id"] != MAIN}} if len(where) > 1 else {}),
        **({"moves": [_named(m) for m in row["moves"]]} if row.get("moves") else {}),
        **({"rev": row["rev"]} if "rev" in row else {}),
        # How many people asked to be told when a colour and size is back.
        **({"asked": back} if (back := asked.get(product["id"], {}).get("back")) else {}),
        **({"hidden": True} if product.get("hidden") else {}),
        # The page was built with the rest of a product nobody edited.
        **({"edition": int(product["edition"]), "card": pieces.card(edited), "colors": edited["colors"], "sizes": edited["sizes"]} if edited else {}),
        "changes": [_named(c) for c in row.get("changes", [])],
    }


def _named(line: dict[str, Any]) -> dict[str, Any]:
    """Who did something is shown by name; the id of their account stays here."""
    return {k: v for k, v in pieces.plain(line).items() if k != "byId"}


def _places(row: dict[str, Any]) -> dict[str, Any]:
    changed = row.get("changes", [])
    return {"list": listed(row), **({"rev": row["rev"]} if "rev" in row else {}), **({"changed": _named(changed[0])} if changed else {})}


def every() -> dict[str, Any]:
    """The stock of every product in the shop."""
    names = {f"#{k}": k for k in ("id", "hidden", "edition", *(f for f in pieces.FIELDS if f != "description"))}
    products = _all(_table("PRODUCTS_TABLE").scan, ProjectionExpression=", ".join(names), ExpressionAttributeNames=names, ConsistentRead=True)
    rows = {r["id"]: r for r in _all(_table("STOCK_TABLE").scan, ConsistentRead=True)}
    sold, places, asked = waiting(), _places(rows.get(ROW, {})), wanted()
    stock = [_shown(p, rows.get(p["id"], {}), sold, places["list"], asked) for p in sorted(products, key=lambda p: p["id"])]
    return {"stock": stock, "places": places, "photos": pieces.photo_urls([s["card"]["image"] for s in stock if "image" in s.get("card", {})])}


def _numbers(given: Any, has: set[str], least: int = 1) -> dict[str, int]:
    """Whole numbers for some of these colours and sizes."""
    most = rules()["stockMost"]
    if not isinstance(given, dict) or not given or not set(given) <= has:
        raise BadRequest("Send 'pieces': a number for colours and sizes the product has.")
    if any(isinstance(n, bool) or not isinstance(n, int) or not least <= n <= most for n in given.values()):
        raise BadRequest(f"Each number must be a whole one, from {least} to {most}.")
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


def _place(where: list[dict[str, Any]], place: Any) -> str:
    if all(p["id"] != place for p in where):
        raise BadRequest("Send one of the shop's places.")
    return place


class Shelves:
    """What every place has of one product, and what is on its way, while it is being changed."""

    def __init__(self, row: dict[str, Any]) -> None:
        self.at = {MAIN: kept(row, MAIN)} | {place: kept(row, place) for place in row.get("at", {})}
        self.moves = [pieces.plain(m) for m in row.get("moves", [])]

    def put(self, place: str, asked: dict[str, int]) -> list[dict[str, Any]]:
        self.at[place], lines = _after(self.at.get(place, {}), asked)
        return lines

    def fields(self) -> dict[str, Any]:
        """As they are saved."""
        others = {place: left for place, left in self.at.items() if place != MAIN}
        return {"left": self.at[MAIN], **({"at": others} if others else {}), **({"moves": self.moves} if self.moves else {})}


def _do(shelves: Shelves, who: staff.Member, body: dict[str, Any], product: dict[str, Any], where: list[dict[str, Any]], at: datetime) -> dict[str, Any]:
    """Changes the shelves, and gives what to write down about it."""
    what, has = body["do"], {f"{c['id']}|{s}" for c in product["colors"] for s in product["sizes"]}
    if what == "stop":
        who.works_in()  # It is about every place.
        shelves.at, shelves.moves = {MAIN: {}}, []
        return {}
    if what in WHY:
        place = _place(where, body.get("place", who.place or MAIN))
        who.works_in(place)
        lines = shelves.put(place, _numbers(body.get("pieces"), has, -rules()["stockMost"]))
        return {**in_place(place), "pieces": lines}
    if what == "move":
        start, to = _place(where, body.get("from")), _place(where, body.get("to"))
        who.works_in(start)
        if start == to:
            raise BadRequest("Send two different places.")
        sent = _numbers(body.get("pieces"), has)
        if len(shelves.moves) >= rules()["movesMost"]:
            raise BadRequest("Too much of it is on its way already.")
        if any(shelves.at.get(start, {}).get(v, 0) < n for v, n in sent.items()):
            raise Changed  # Sold, or moved, since they looked.
        lines = shelves.put(start, {v: -n for v, n in sent.items()})
        shelves.moves = [{"id": secrets.token_hex(4), "from": start, "to": to, "at": at.isoformat(), "by": who.name, "byId": who.id, "pieces": sent}, *shelves.moves]
        return {"from": start, "to": to, "pieces": lines}
    found = next((m for m in shelves.moves if m["id"] == body.get("move")), None)
    if found is None:
        raise Changed
    place = found["to"] if what == "here" else found["from"]
    who.works_in(place)
    came = _numbers(body["pieces"], set(found["pieces"]), 0) if what == "here" and "pieces" in body else {}
    came = {v: came.get(v, n) for v, n in found["pieces"].items()}
    if any(n > found["pieces"][v] for v, n in came.items()):
        raise BadRequest("More cannot arrive than was sent.")
    missing = {v: n - came[v] for v, n in found["pieces"].items() if came[v] < n}
    shelves.moves = [m for m in shelves.moves if m is not found]
    return {"from": found["from"], "to": found["to"], "pieces": shelves.put(place, came), **({"missing": missing} if missing else {})}


def _save(key: str, row: dict[str, Any], fields: dict[str, Any], seen: tuple[str, ...]) -> dict[str, Any] | None:
    """The row with these fields in it, or None when what was `seen` of it has changed since it was read."""
    gone = [k for k in seen if k in row and k not in fields]
    values = {f":{k}": v for k, v in fields.items()} | {f":was_{k}": row[k] for k in seen if k in row}
    try:
        return _table("STOCK_TABLE").update_item(
            Key={"id": key},
            UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in fields) + (" REMOVE " + ", ".join(f"#{k}" for k in gone) if gone else ""),
            ConditionExpression=" AND ".join(f"#{k} = :was_{k}" if k in row else f"attribute_not_exists(#{k})" for k in seen),
            ExpressionAttributeNames={f"#{k}": k for k in (*fields, *seen)}, ExpressionAttributeValues=values, ReturnValues="ALL_NEW",
        )["Attributes"]
    except ClientError as exc:
        if exc.response["Error"]["Code"] in ("ConditionalCheckFailedException", "TransactionConflictException"):
            return None
        raise


def _row(key: str) -> dict[str, Any]:
    return _table("STOCK_TABLE").get_item(Key={"id": key}, ConsistentRead=True).get("Item", {})


def _entry(who: staff.Member, what: str, at: datetime, more: dict[str, Any]) -> dict[str, Any]:
    return {"at": at.isoformat(), "by": who.name, "byId": who.id, "what": what, **{k: v for k, v in more.items() if v or k != "pieces"}}


def change(who: staff.Member, body: dict[str, Any], at: datetime) -> dict[str, Any]:
    """The stock of a product after a delivery, a count, a step of a transfer, or the end of counting it."""
    product_id = body.get("id")
    if not isinstance(product_id, str) or not SLUG.match(product_id):
        raise BadRequest("Send the 'id' of a product.")
    product = _table("PRODUCTS_TABLE").get_item(Key={"id": product_id}, ConsistentRead=True).get("Item")
    if product is None:
        raise BadRequest("There is no such product.")
    where = listed(_row(ROW))
    for _ in range(TRIES):
        row = _row(product_id)
        if row.get("rev") != body.get("rev"):
            raise Changed  # Someone of the team was quicker.
        shelves = Shelves(row)
        before = shelves.fields()
        more = _do(shelves, who, body, product, where, at)
        now = shelves.fields()
        if now == before:
            return _shown(product, row, waiting(), where, wanted(product_id))
        fields = now | {"rev": secrets.token_hex(6), "changes": [_entry(who, body["do"], at, more), *row.get("changes", [])][: rules()["historySize"]]}
        # Only if no order took a piece, and nobody else changed it, since it was read.
        if after := _save(product_id, row, fields, ("left", "at", "moves", "rev")):
            return _shown(product, after, waiting(), where, wanted(product_id))
        # Read it again: an order most likely.
    raise Changed


# ---- The places ----

def _wanted(given: Any, now: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The places as asked for, checked. One without an id is new."""
    known, kinds = {p["id"] for p in now}, rules()["placeKinds"]
    if not isinstance(given, list) or not 1 <= len(given) <= rules()["placesMost"] or not all(isinstance(p, dict) for p in given):
        raise BadRequest(f"Send 1 to {rules()['placesMost']} places.")
    found = []
    for p in given:
        name = " ".join(p["name"].split()) if isinstance(p.get("name"), str) else ""
        if len(name) > rules()["placeName"] or (not name and p.get("id") != MAIN) or p.get("kind") not in kinds or not isinstance(p.get("sends"), bool):
            raise BadRequest("Each place needs a name, a kind and whether it sends orders.")
        if "id" in p and p["id"] not in known:
            raise Changed  # Closed by someone else meanwhile.
        found.append({"id": p.get("id") or secrets.token_hex(4), "name": name, "kind": p["kind"], "sends": p["sends"]})
    if len({p["id"] for p in found}) < len(found) or len({p["name"].casefold() for p in found}) < len(found):
        raise BadRequest("Each place needs a name of its own.")
    if all(p["id"] != MAIN for p in found) or not any(p["sends"] for p in found):
        raise BadRequest("The shop itself stays, and one place at least has to send orders.")
    return found


def _empty(place: str) -> bool:
    """Whether a place has nothing, sold or not, and nothing on its way from or to it."""
    if waiting().get(place):
        return False
    rows = _all(_table("STOCK_TABLE").scan, ConsistentRead=True)
    return not any(any(kept(r, place).values()) or any(place in (m["from"], m["to"]) for m in r.get("moves", [])) for r in rows)


def set_places(who: staff.Member, body: dict[str, Any], at: datetime) -> dict[str, Any]:
    who.need("settings.edit")
    row = _row(ROW)
    if row.get("rev") != body.get("rev"):
        raise Changed
    now = listed(row)
    wanted = _wanted(body.get("places"), now)
    if len(wanted) > max(1, len(now)) and not terms.has("warehouses"):
        raise staff.NotYours("The shop's plan has one place.", "plan")
    if wanted == now:
        return _places(row)
    stay = {p["id"] for p in wanted}
    for p in now:
        if p["id"] not in stay and not _empty(p["id"]):
            raise NotEmpty(p["id"])
    line = {"added": [p["name"] for p in wanted if p not in now and p["id"] not in {n["id"] for n in now}], "closed": [p["name"] for p in now if p["id"] not in stay]}
    fields = {"places": wanted, "rev": secrets.token_hex(6), "changes": [_entry(who, "places", at, {k: v for k, v in line.items() if v}), *row.get("changes", [])][: rules()["historySize"]]}
    after = _save(ROW, row, fields, ("rev",))
    if after is None:
        raise Changed
    return _places(after)


class NotEmpty(Exception):
    """A place that still has pieces cannot be closed."""


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        who = staff.enter(event, os.environ["SHOP"], datetime.now(UTC))
        who.need(PERMISSION)
        if event["requestContext"]["http"]["method"] == "GET":
            # The Team page asks for the places only.
            if "places" in (event.get("queryStringParameters") or {}):
                return response(200, {"places": _places(_row(ROW))})
            return response(200, every())
        body = parse_json_body(event)
        if not isinstance(body, dict) or body.get("do") not in (*WHY, *MOVING, "stop", "places"):
            raise BadRequest(f"Say what to 'do': {', '.join((*WHY, *MOVING))}, places or stop.")
        if body["do"] == "places":
            places = set_places(who, body, datetime.now(UTC))
            logger.info("Places changed by %s", who.id)
            return response(200, {"places": places})
        item = change(who, body, datetime.now(UTC))
        logger.info("Stock of %s: %s by %s", item["id"], body["do"], who.id)
        return response(200, {"item": item})
    except BadRequest as exc:
        return error(400, str(exc))
    except staff.NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except NotEmpty:
        return response(409, {"error": "There are still pieces in it.", "code": "full"})
    except Changed:
        return response(409, {"error": "Someone changed this meanwhile.", "code": "changed"})
    except Exception:
        logger.exception("Unhandled error in stockroom handler")
        return error(500, "Something went wrong.")
