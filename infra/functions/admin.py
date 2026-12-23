"""The shop's own side of its orders: GET /admin/orders and /admin/orders/{orderId}, and POST to the latter.

Only for people who work in this shop, each within their role: staff.py looks
that up on every call. The lists, and the reasons an
order can be cancelled for, are in web/src/data/admin.json, which the site uses
too; web/src/lib/admin.cases.json holds the examples both are tested with.

An order moves one step at a time and only from the step it is really at, so
two people with the same order open cannot undo each other. Two things are
never possible here: marking an online payment as received, which only its
provider can, and reading a customer's handover code, which is their proof.

Who took each step is kept beside the order, under `done#<orderId>`, and not on
it: a customer gets their order as it is stored.
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from datetime import UTC, datetime
from functools import cache
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import staff
from common import BadRequest, error, logger, parse_json_body, response, user_id
from handover import CAN_LEAVE, CannotLeave, send_out
from returns import INDEX as RETURNS_INDEX
from returns import OPEN, NotAllowed, move
from stock import Changed, give_back

INDEX = "status"
CARRIER = re.compile(r"[\w .,'&()/-]{2,40}")
TRACKING = re.compile(r"[A-Za-z0-9 ./-]{3,40}")
LINK = re.compile(r"https://[^\s\"'<>\\]{4,300}")
# What a return cannot reach without a word to the customer: how to send it back, or why not.
NEEDS_NOTE = ("ACCEPTED", "REFUSED")


@cache
def rules() -> dict[str, Any]:
    return json.loads((Path(os.environ.get("SHARED_RULES", "/opt")) / "admin.json").read_text(encoding="utf-8"))


def seen(order: dict[str, Any]) -> dict[str, Any]:
    """An order as the shop may see it: without the code its customer tells the courier."""
    shown = {k: v for k, v in order.items() if k not in ("hold", "held", "returnsOpen", "returnsSince")}
    if "handover" in shown:
        shown["handover"] = {k: v for k, v in shown["handover"].items() if k != "code"}
    return shown


# ---- The lists ----

def _pages(table: Any, limit: int | None = None, **query: Any) -> tuple[list[dict[str, Any]], bool]:
    """Everything a query finds, up to `limit`, and whether that left some out."""
    found: list[dict[str, Any]] = []
    while True:
        page = table.query(**query)
        found += page["Items"]
        if limit is not None and len(found) >= limit:
            return found[:limit], len(found) > limit or "LastEvaluatedKey" in page
        if "LastEvaluatedKey" not in page:
            return found, False
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _sources(view: dict[str, Any]) -> list[tuple[str, str, str, str]]:
    """Where a view's orders are: (index, its key, the value, what they are sorted by)."""
    if view.get("returns"):
        return [(RETURNS_INDEX, "returnsOpen", OPEN, "returnsSince")]
    return [(INDEX, "status", status, "createdAt") for status in view["statuses"]]


def listed(table: Any, view: dict[str, Any], after: str | None) -> dict[str, Any]:
    """One page of a view, in its own order. `next` asks for the page after it."""
    size, oldest, found = rules()["pageSize"], view["first"] == "oldest", []
    for index, key, value, by in _sources(view):
        condition = Key(key).eq(value)
        if after:
            condition &= Key(by).gt(after) if oldest else Key(by).lt(after)
        rows, _ = _pages(table, size + 1, IndexName=index, KeyConditionExpression=condition, ScanIndexForward=oldest, Limit=size + 1)
        found += [(row[by], row) for row in rows]
    found.sort(key=lambda f: f[0], reverse=not oldest)
    return {"orders": [seen(row) for _, row in found[:size]], **({"next": found[size - 1][0]} if len(found) > size else {})}


def counts(table: Any) -> dict[str, int]:
    """How many orders wait in each list that says so."""
    result = {}
    for view in rules()["views"]:
        if not view["count"]:
            continue
        total = 0
        for index, key, value, _ in _sources(view):
            query: dict[str, Any] = {"IndexName": index, "KeyConditionExpression": Key(key).eq(value), "Select": "COUNT"}
            while True:
                page = table.query(**query)
                total += page["Count"]
                if "LastEvaluatedKey" not in page:
                    break
                query["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        result[view["id"]] = total
    return result


def _plain(text: str) -> str:
    """Small letters without accents."""
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)).casefold()


def matches(order: dict[str, Any], asked: str) -> bool:
    """Whether an order is one someone means by its number, its customer's name or their phone."""
    words, address = _plain(asked).split(), order["shipping"]["address"]
    digits = re.sub(r"\D", "", asked).lstrip("0")
    if len(words) == 1 and len(words[0]) >= 3 and order["orderId"].split("-")[-1][:8].startswith(words[0].lstrip("#")):
        return True
    if len(digits) >= 4 and re.fullmatch(r"[\d\s().+/-]+", asked) and digits in re.sub(r"\D", "", address.get("phone", "")):
        return True
    return bool(words) and all(w in _plain(address["name"]) for w in words)


def search(table: Any, asked: str) -> dict[str, Any]:
    """The newest orders that match. `cut` says that older ones were not looked at."""
    found, cut = [], False
    for status in dict.fromkeys(s for v in rules()["views"] for s in v["statuses"]):
        rows, more = _pages(table, rules()["searchDepth"], IndexName=INDEX, KeyConditionExpression=Key("status").eq(status), ScanIndexForward=False)
        found += [row for row in rows if matches(row, asked)]
        cut = cut or more
    found.sort(key=lambda row: row["createdAt"], reverse=True)
    size = rules()["pageSize"]
    return {"orders": [seen(row) for row in found[:size]], "cut": cut or len(found) > size}


def done(table: Any, order_id: str) -> list[dict[str, Any]]:
    """Who took which step of an order, each at the very time its history has."""
    rows, _ = _pages(table, KeyConditionExpression=Key("userId").eq(f"done#{order_id}"))
    return [{"at": r["orderId"], "do": r["do"], "by": r["by"]} for r in rows]


# ---- What the shop does ----

def paid_online(order: dict[str, Any]) -> bool:
    return any(h["status"] == "PAID" for h in order.get("history", []))


def _step(order: dict[str, Any], status: str, now: datetime, *, sets: dict[str, Any] | None = None, removes: tuple[str, ...] = ()) -> dict[str, Any]:
    """The write that takes an order to a step, if it is still where it was seen."""
    values = {"status": status, "history": [*order.get("history", []), {"status": status, "at": now.isoformat()}]} | (sets or {})
    names = [*values, *removes]
    return {
        "TableName": os.environ["ORDERS_TABLE"],
        "Key": {"userId": order["userId"], "orderId": order["orderId"]},
        "UpdateExpression": "SET " + ", ".join(f"#{k} = :{k}" for k in values) + (" REMOVE " + ", ".join(f"#{k}" for k in removes) if removes else ""),
        "ConditionExpression": "#status = :seen",
        "ExpressionAttributeNames": {f"#{k}": k for k in names},
        "ExpressionAttributeValues": {f":{k}": v for k, v in values.items()} | {":seen": order["status"]},
    }


def _save(resource: Any, change: dict[str, Any]) -> None:
    table = resource.Table(change.pop("TableName"))
    try:
        table.update_item(**change)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise Changed from exc
        raise


def pack(resource: Any, order: dict[str, Any], _body: dict[str, Any], now: datetime) -> None:
    if order["status"] not in ("PAID", "CONFIRMED"):
        raise NotAllowed("Only a confirmed order can be packed.")
    _save(resource, _step(order, "PACKED", now))


def send(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """With the shop's courier, who gets a link; or with a carrier, who has a number of its own."""
    if body.get("by") == "courier":
        if order.get("tracking"):
            raise NotAllowed("A carrier already has this order.")
        return {"courier": send_out(resource.Table(os.environ["ORDERS_TABLE"]), order, now)}
    if body.get("by") != "carrier":
        raise BadRequest("Say who takes it: 'courier' or 'carrier'.")
    if order["status"] not in CAN_LEAVE or order.get("handover"):
        raise NotAllowed("This order cannot go to a carrier.")
    carrier, number, url = (" ".join(body[k].split()) if isinstance(body.get(k), str) else "" for k in ("carrier", "number", "url"))
    if not CARRIER.fullmatch(carrier) or (number and not TRACKING.fullmatch(number)) or (url and not LINK.fullmatch(url)):
        raise BadRequest("Send the carrier's name, and a tracking number and https link if there are any.")
    change = _step(order, "SHIPPED", now, sets={"tracking": {"carrier": carrier, **({"number": number} if number else {}), **({"url": url} if url else {})}})
    if order["status"] == "SHIPPED":  # Only the number is put right.
        change["ExpressionAttributeValues"][":history"] = order["history"]
    _save(resource, change)
    return None


def deliver(resource: Any, order: dict[str, Any], _body: dict[str, Any], now: datetime) -> None:
    """The shop's word that it arrived, for parcels no code was given for. The order says it was the shop's."""
    if order["status"] != "SHIPPED":
        raise NotAllowed("Only an order on its way can arrive.")
    sets: dict[str, Any] = {}
    if "handover" in order:
        sets["handover"] = {"link": order["handover"]["link"], "at": now.isoformat(), "by": "shop"}
    if order.get("payment") and "provider" not in order["payment"]:
        sets["payment"] = order["payment"] | {"paidAt": now.isoformat()}
    _save(resource, _step(order, "DELIVERED", now, sets=sets))


def cancel(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> None:
    """Cancel an order and put its pieces back on sale. One that was paid needs its money given back first."""
    reason = next((r for r in rules()["cancelReasons"] if r["id"] == body.get("reason")), None)
    if reason is None:
        raise BadRequest("Send one of the reasons.")
    if order["status"] not in reason["when"]:
        raise NotAllowed("This order cannot be cancelled for that.")
    if order["status"] == "PENDING_PAYMENT" and ("holdUntil" in order or (order.get("payment") or {}).get("attempts")):
        # Its customer may be paying right now; it is cancelled by itself when its time is up (holds.py).
        raise NotAllowed("This order may still be paid.")
    refunded = paid_online(order)
    if refunded and body.get("refunded") is not True:
        raise BadRequest("Give the money back first, then send 'refunded': true.")
    change = _step(
        order, "CANCELLED", now, removes=("handover",) if "handover" in order else (),
        sets={"cancelledBecause": reason["id"]} | ({"refundedAt": now.isoformat()} if refunded else {}),
    )
    if not give_back(resource, order if reason.get("resell", True) else {}, change):
        raise Changed


def turn(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> None:
    """Take a return to its next step (returns.py)."""
    status, note = body.get("status"), body.get("note", "")
    if not isinstance(status, str) or not isinstance(body.get("return"), str) or not isinstance(note, str):
        raise BadRequest("Send the 'return', its next 'status' and a 'note'.")
    if status == "CANCELLED":
        raise NotAllowed("Only the customer can call a return off.")
    if status in NEEDS_NOTE and not note.strip():
        raise BadRequest("Tell the customer how to send it back, or why it is refused.")
    move(resource, order, body["return"], status, now, note=note, resell=body.get("resell") is not False)


ACTIONS = {"pack": pack, "send": send, "deliver": deliver, "cancel": cancel, "return": turn}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    from orders import ORDER_ID  # orders.py also reads the stock module.

    who = user_id(event)
    if who is None:  # API Gateway should already have rejected this.
        return error(401, "Sign in first.")
    resource, now = boto3.resource("dynamodb"), datetime.now(UTC)
    table, order_id = resource.Table(os.environ["ORDERS_TABLE"]), (event.get("pathParameters") or {}).get("orderId", "")
    try:
        member = staff.enter(event, os.environ["SHOP"], now)
        member.need("orders.view")
        if event["requestContext"]["http"]["method"] == "GET":
            if order_id:
                return response(200, {"done": done(table, order_id)})
            asked = event.get("queryStringParameters") or {}
            if "q" in asked:
                words = asked["q"].strip()
                if not 1 <= len(words) <= 80:
                    raise BadRequest("Search for 1 to 80 characters.")
                return response(200, search(table, words))
            view = next((v for v in rules()["views"] if v["id"] == asked.get("view")), None)
            if view is None or len(asked.get("after", "")) > 40:
                raise BadRequest("Send one of the views.")
            page = listed(table, view, asked.get("after"))
            return response(200, page if asked.get("after") else page | {"counts": counts(table)})

        body = parse_json_body(event)
        action = ACTIONS.get(body["do"]) if isinstance(body, dict) and isinstance(body.get("do"), str) else None
        if action is None or not isinstance(body.get("customer"), str):
            raise BadRequest("Send the 'customer' and what to 'do'.")
        key = {"userId": body["customer"], "orderId": order_id}
        # The table also holds couriers' links and payments, which have no status.
        order = table.get_item(Key=key, ConsistentRead=True).get("Item") if ORDER_ID.match(order_id) and body["customer"] else None
        if order is None or "status" not in order:
            return error(404, "Order not found.")
        member.need(staff.needed(body, paid_online(order)))
        extra = action(resource, order, body, now)
        table.put_item(Item={"userId": f"done#{order_id}", "orderId": now.isoformat(), "do": body["do"], "by": member.name, "byId": member.id})
        # The log has the account id only.
        logger.info("Order %s: %s by %s", order_id, body["do"], who)
        return response(200, {"order": seen(table.get_item(Key=key, ConsistentRead=True)["Item"])} | (extra or {}))
    except BadRequest as exc:
        return error(400, str(exc))
    except staff.NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except (NotAllowed, CannotLeave) as exc:
        return response(409, {"error": str(exc), "code": "changed"})
    except Changed:
        return response(409, {"error": "This order has just changed. Look at it again.", "code": "changed"})
    except Exception:
        logger.exception("Unhandled error in admin handler")
        return error(500, "Something went wrong.")
