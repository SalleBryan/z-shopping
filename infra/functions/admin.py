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
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

import cash
import staff
from common import ORDER_ID, BadRequest, error, logger, parse_json_body, response, user_id
from handover import CAN_LEAVE, CannotLeave, courier_of, send_out
from payment_rules import deposit_in
from places import MAIN, read
from return_rules import country_of, terms
from returns import INDEX as RETURNS_INDEX
from returns import OPEN, NotAllowed, move
from stock import Changed, gather, give_back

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
    # Where its pieces are matters only to a shop with several places.
    kept = ("hold", "returnsOpen", "returnsSince") if "places" in order else ("hold", "held", "returnsOpen", "returnsSince")
    shown = {k: v for k, v in order.items() if k not in kept}
    if "handover" in shown:
        shown["handover"] = {k: v for k, v in shown["handover"].items() if k != "code"}
    if "guest" in shown:
        # Its key would open that code too.
        shown["guest"] = {}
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


def _here(place: str | None) -> dict[str, Any]:
    """Only orders with pieces in the one place someone works in."""
    if not place:
        return {}
    has = Attr("places").contains(place)
    return {"FilterExpression": has | Attr("places").not_exists() if place == MAIN else has}


def is_here(order: dict[str, Any], place: str | None) -> bool:
    return not place or place in order.get("places", [MAIN])


def listed(table: Any, view: dict[str, Any], after: str | None, place: str | None = None) -> dict[str, Any]:
    """One page of a view, in its own order. `next` asks for the page after it."""
    size, oldest, found = rules()["pageSize"], view["first"] == "oldest", []
    for index, key, value, by in _sources(view):
        condition = Key(key).eq(value)
        if after:
            condition &= Key(by).gt(after) if oldest else Key(by).lt(after)
        rows, _ = _pages(table, size + 1, IndexName=index, KeyConditionExpression=condition, ScanIndexForward=oldest, Limit=size + 1, **_here(place))
        found += [(row[by], row) for row in rows]
    found.sort(key=lambda f: f[0], reverse=not oldest)
    return {"orders": [seen(row) for _, row in found[:size]], **({"next": found[size - 1][0]} if len(found) > size else {})}


def counts(table: Any, place: str | None = None) -> dict[str, int]:
    """How many orders wait in each list that says so."""
    result = {}
    for view in rules()["views"]:
        if not view["count"]:
            continue
        total = 0
        for index, key, value, _ in _sources(view):
            query: dict[str, Any] = {"IndexName": index, "KeyConditionExpression": Key(key).eq(value), "Select": "COUNT", **_here(place)}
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
    typed = re.sub(r"\D", "", asked)
    # A phone is kept without the 0 it is dialled with; three digits are left of "0639".
    digits = typed.lstrip("0")
    if len(words) == 1 and len(words[0]) >= 3 and order["orderId"].split("-")[-1][:8].startswith(words[0].lstrip("#")):
        return True
    if len(typed) >= 4 and len(digits) >= 3 and re.fullmatch(r"[\d\s().+/-]+", asked) and digits in re.sub(r"\D", "", address.get("phone", "")):
        return True
    return bool(words) and all(w in _plain(address["name"]) for w in words)


def search(table: Any, asked: str, place: str | None = None) -> dict[str, Any]:
    """The newest orders that match. `cut` says that older ones were not looked at, `elsewhere` in which other places some are."""
    found, others, cut = [], [], False
    for status in dict.fromkeys(s for v in rules()["views"] for s in v["statuses"]):
        rows, more = _pages(table, rules()["searchDepth"], IndexName=INDEX, KeyConditionExpression=Key("status").eq(status), ScanIndexForward=False)
        for row in rows:
            if matches(row, asked):
                (found if is_here(row, place) else others).append(row)
        cut = cut or more
    found.sort(key=lambda row: row["createdAt"], reverse=True)
    size = rules()["pageSize"]
    where = list(dict.fromkeys(p for row in others for p in row.get("places", [MAIN])))
    return {"orders": [seen(row) for row in found[:size]], "cut": cut or len(found) > size, **({"elsewhere": where} if where else {})}


def done(table: Any, order_id: str) -> list[dict[str, Any]]:
    """Who took which step of an order, each at the very time its history has."""
    rows, _ = _pages(table, KeyConditionExpression=Key("userId").eq(f"done#{order_id}"))
    return [{"at": r["orderId"], "do": r["do"], "by": r["by"], **({"with": r["with"]} if "with" in r else {})} for r in rows]


def cash_due(table: Any, order_id: str) -> dict[str, Any]:
    """The cash of an order that has not reached the shop yet, if any."""
    row = table.get_item(Key=cash.key(order_id), ConsistentRead=True).get("Item")
    return {"cash": cash.told(row)} if row else {}


# ---- What the shop does ----

def money_in(order: dict[str, Any]) -> bool:
    """Whether the customer already paid online, all of it or a part before it leaves."""
    return deposit_in(order) or any(h["status"] == "PAID" for h in order.get("history", []))


def may_keep(order: dict[str, Any], reason: dict[str, Any], now: datetime) -> bool:
    """Whether the shop may keep the part paid first, for a trip made for nothing.

    Never before the parcel left. When the customer says they changed their
    mind, not where the law then gives back what delivery cost too.
    """
    rule = reason.get("keeps")
    return bool(rule) and order["status"] == "SHIPPED" and deposit_in(order) and (rule == "always" or not terms(country_of(order), now)["delivery"])


def step(order: dict[str, Any], status: str, now: datetime, *, sets: dict[str, Any] | None = None, removes: tuple[str, ...] = ()) -> dict[str, Any]:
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


def save(resource: Any, change: dict[str, Any]) -> None:
    table = resource.Table(change.pop("TableName"))
    try:
        table.update_item(**change)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise Changed from exc
        raise


def _parts(order: dict[str, Any]) -> list[str]:
    """The places this order is packed in."""
    return list(dict.fromkeys(line.get("place", MAIN) for line in order.get("held", []))) or order.get("places", [MAIN])[:1]


def _hold(order: dict[str, Any], held: list[dict[str, Any]], change: dict[str, Any] | None = None) -> dict[str, Any]:
    """The write that keeps where its pieces are, with a step if there is one, unless that moved since it was read."""
    froms = [line["from"] for line in held if "from" in line]
    places = list(dict.fromkeys([line.get("place", MAIN) for line in held] + froms)) or order.get("places", [MAIN])
    change = change or {
        "TableName": os.environ["ORDERS_TABLE"], "Key": {"userId": order["userId"], "orderId": order["orderId"]}, "UpdateExpression": "SET #status = :seen",
        "ConditionExpression": "#status = :seen", "ExpressionAttributeNames": {"#status": "status"}, "ExpressionAttributeValues": {":seen": order["status"]},
    }
    return change | {
        "UpdateExpression": change["UpdateExpression"].replace("SET ", "SET #held = :held, #places = :places, ", 1),
        "ConditionExpression": change["ConditionExpression"] + (" AND #held = :before" if "held" in order else " AND attribute_not_exists(#held)"),
        "ExpressionAttributeNames": change["ExpressionAttributeNames"] | {"#held": "held", "#places": "places"},
        "ExpressionAttributeValues": change["ExpressionAttributeValues"] | {":held": held, ":places": places} | ({":before": order["held"]} if "held" in order else {}),
    }


def _to_pack(order: dict[str, Any]) -> None:
    if order["status"] not in ("PAID", "CONFIRMED"):
        raise NotAllowed("Only a confirmed order can be packed.")


def pack(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> None:
    """Packed. An order in several places is once each of them packed its part."""
    _to_pack(order)
    parts = _parts(order)
    if len(parts) < 2:
        # Whatever was still on its way must be there: it is in the parcel.
        held = [{k: v for k, v in line.items() if k != "from"} for line in order.get("held", [])]
        return save(resource, _hold(order, held, step(order, "PACKED", now)) if "places" in order else step(order, "PACKED", now))
    if body.get("place") not in parts:
        raise BadRequest("Say in which 'place' its part was packed.")
    held = [line | {"packed": True} if line.get("place", MAIN) == body["place"] else line for line in order["held"]]
    save(resource, _hold(order, held, step(order, "PACKED", now) if all(line.get("packed") for line in held) else None))


def unpack(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> None:
    """Not packed after all: the order, or the part of one place, waits to be packed again."""
    parts, held = _parts(order), order.get("held", [])
    part = body.get("place") if len(parts) > 1 else parts[0]
    if part not in parts:
        raise BadRequest("Say in which 'place' its part is not packed.")
    kept = [{k: v for k, v in line.items() if k != "packed"} if line.get("place", MAIN) == part else line for line in held]
    if order["status"] != "PACKED":
        _to_pack(order)
        if len(parts) < 2 or kept == held:
            raise NotAllowed("That is not packed.")
        return save(resource, _hold(order, kept))
    # Back to the step before, as if this one had not been taken; who did both stays beside the order.
    history = [h for h in order.get("history", []) if h["status"] != "PACKED"]
    before = next((h["status"] for h in reversed(history) if h["status"] in ("PAID", "CONFIRMED")), "CONFIRMED")
    change = step(order, before, now, sets={"history": history})
    save(resource, _hold(order, kept, change) if held else change)


def bring(resource: Any, order: dict[str, Any], body: dict[str, Any], _now: datetime) -> None:
    """Pack all of it in one place: what that place has itself comes from there, the rest is brought over."""
    _to_pack(order)
    to = next((p["id"] for p in read(resource) if p["id"] == body.get("to") and p["sends"]), None)
    if to is None or not order.get("held"):
        raise BadRequest("Send a place that sends orders, for an order with counted pieces.")
    gather(resource, order["held"], to, lambda held: {"Update": _hold(order, held)})


def brought(resource: Any, order: dict[str, Any], _body: dict[str, Any], _now: datetime) -> None:
    """What was on its way for this order has arrived."""
    _to_pack(order)
    if not any("from" in line for line in order.get("held", [])):
        raise NotAllowed("Nothing is on its way for this order.")
    save(resource, _hold(order, [{k: v for k, v in line.items() if k != "from"} for line in order["held"]]))


def _parcel(given: dict[str, Any]) -> dict[str, str]:
    carrier, number, url = (" ".join(given[k].split()) if isinstance(given.get(k), str) else "" for k in ("carrier", "number", "url"))
    if not CARRIER.fullmatch(carrier) or (number and not TRACKING.fullmatch(number)) or (url and not LINK.fullmatch(url)):
        raise BadRequest("Send the carrier's name, and a tracking number and https link if there are any.")
    return {"carrier": carrier, **({"number": number} if number else {}), **({"url": url} if url else {})}


def _courier(body: dict[str, Any]) -> str:
    """The name of the shop's own courier, if it was given."""
    name = " ".join(body["name"].split()) if isinstance(body.get("name"), str) else ""
    if name and not CARRIER.fullmatch(name):
        raise BadRequest("Send the courier's name in 2 to 40 letters.")
    return name


def send(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """With the shop's courier, who gets a link; or with a carrier, who has a number of its own."""
    if body.get("by") == "courier":
        if order.get("tracking"):
            raise NotAllowed("A carrier already has this order.")
        # Only a shop with several places keeps where its pieces are.
        places = {p["id"]: p["name"] for p in read(resource)} if "places" in order else None
        return {"courier": send_out(resource.Table(os.environ["ORDERS_TABLE"]), order, now, _courier(body), places)}
    if body.get("by") != "carrier":
        raise BadRequest("Say who takes it: 'courier' or 'carrier'.")
    if order["status"] not in CAN_LEAVE or order.get("handover"):
        raise NotAllowed("This order cannot go to a carrier.")
    more = body.get("more", [])
    if not isinstance(more, list) or len(more) >= max(1, len(_parts(order))) or not all(isinstance(m, dict) for m in more):
        raise BadRequest("Send one parcel for each place it leaves from, at most.")
    change = step(order, "SHIPPED", now, sets={"tracking": _parcel(body) | ({"more": [_parcel(m) for m in more]} if more else {})})
    if order["status"] == "SHIPPED":  # Only the number is put right.
        change["ExpressionAttributeValues"][":history"] = order["history"]
    save(resource, change)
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
    table, carrier = resource.Table(os.environ["ORDERS_TABLE"]), order.get("tracking")
    who = carrier["carrier"] if carrier else courier_of(table, order) if "handover" in order else None
    arrived = step(order, "DELIVERED", now, sets=sets)
    try:
        table.meta.client.transact_write_items(TransactItems=[{"Update": arrived}, *cash.collected(table.name, order, who, bool(carrier), now.isoformat())])
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            raise Changed from exc
        raise


def cash_in(resource: Any, order: dict[str, Any], _body: dict[str, Any], _now: datetime) -> None:
    """The money of this order has reached the shop."""
    try:
        resource.Table(os.environ["ORDERS_TABLE"]).delete_item(Key=cash.key(order["orderId"]), ConditionExpression="attribute_exists(orderId)")
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise NotAllowed("Nobody owes the shop the cash of this order.") from exc
        raise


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
    paid, refunded = money_in(order), body.get("refunded")
    if paid and refunded is not True and not (refunded is False and may_keep(order, reason, now)):
        raise BadRequest("Give the money back first, then send 'refunded': true.")
    change = step(
        order, "CANCELLED", now, removes=("handover",) if "handover" in order else (),
        sets={"cancelledBecause": reason["id"]} | ({} if not paid else {"refundedAt": now.isoformat()} if refunded else {"depositKept": True}),
    )
    # Pieces that cannot be sold again stay out of the stock; its promo code can be used again all the same.
    if not give_back(resource, order if reason.get("resell", True) else {k: v for k, v in order.items() if k != "held"}, change):
        raise Changed


def refund(resource: Any, order: dict[str, Any], _body: dict[str, Any], now: datetime) -> None:
    """What was kept of a cancelled order was given back after all: the customer may still have the right to it."""
    if order["status"] != "CANCELLED" or not order.get("depositKept"):
        raise NotAllowed("Nothing was kept of this order.")
    save(resource, {
        "TableName": os.environ["ORDERS_TABLE"], "Key": {"userId": order["userId"], "orderId": order["orderId"]},
        "UpdateExpression": "SET #at = :now REMOVE #kept", "ConditionExpression": "attribute_exists(#kept)",
        "ExpressionAttributeNames": {"#at": "refundedAt", "#kept": "depositKept"}, "ExpressionAttributeValues": {":now": now.isoformat()},
    })


def turn(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> None:
    """Take a return to its next step (returns.py)."""
    status, note = body.get("status"), body.get("note", "")
    if not isinstance(status, str) or not isinstance(body.get("return"), str) or not isinstance(note, str):
        raise BadRequest("Send the 'return', its next 'status' and a 'note'.")
    if status == "CANCELLED":
        raise NotAllowed("Only the customer can call a return off.")
    if status in NEEDS_NOTE and not note.strip():
        raise BadRequest("Tell the customer how to send it back, or why it is refused.")
    place = body.get("place")
    if place is not None and all(p["id"] != place for p in read(resource)):
        raise BadRequest("Send one of the shop's places.")
    move(resource, order, body["return"], status, now, note=note, resell=body.get("resell") is not False, place=place)


def in_their_place(who: staff.Member, order: dict[str, Any], body: dict[str, Any]) -> None:
    """What someone who works in one place may do with an order."""
    if not is_here(order, who.place):
        raise staff.NotYours("This order is in another place of the shop.", "place")
    if not who.place:
        return
    parts = _parts(order)
    if body["do"] in ("pack", "unpack", "brought", "return") and body.get("place", parts[0]) != who.place:
        raise staff.NotYours("You work in another place of the shop.", "place")
    # The parts of the others may not be ready.
    if (body["do"] == "send" and order["status"] in ("PAID", "CONFIRMED") and parts != [who.place]) or (body["do"] == "bring" and body.get("to") != who.place):
        raise staff.NotYours("Part of this order is in another place.", "place")


ACTIONS = {"pack": pack, "unpack": unpack, "bring": bring, "brought": brought, "send": send, "deliver": deliver, "cash": cash_in, "cancel": cancel, "refund": refund, "return": turn}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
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
                return response(200, {"done": done(table, order_id)} | (cash_due(table, order_id) if ORDER_ID.match(order_id) else {}))
            asked = event.get("queryStringParameters") or {}
            if "q" in asked:
                words = asked["q"].strip()
                if not 1 <= len(words) <= 80:
                    raise BadRequest("Search for 1 to 80 characters.")
                return response(200, search(table, words, member.place))
            view = next((v for v in rules()["views"] if v["id"] == asked.get("view")), None)
            if view is None or len(asked.get("after", "")) > 40:
                raise BadRequest("Send one of the views.")
            page = listed(table, view, asked.get("after"), member.place)
            if asked.get("after"):
                return response(200, page)
            where = read(resource)
            return response(200, page | {"counts": counts(table, member.place)} | ({"places": where} if len(where) > 1 else {}))

        body = parse_json_body(event)
        action = ACTIONS.get(body["do"]) if isinstance(body, dict) and isinstance(body.get("do"), str) else None
        if action is None or not isinstance(body.get("customer"), str):
            raise BadRequest("Send the 'customer' and what to 'do'.")
        key = {"userId": body["customer"], "orderId": order_id}
        # The table also holds couriers' links and payments, which have no status.
        order = table.get_item(Key=key, ConsistentRead=True).get("Item") if ORDER_ID.match(order_id) and body["customer"] else None
        if order is None or "status" not in order:
            return error(404, "Order not found.")
        member.need(staff.needed(body, money_in(order)))
        in_their_place(member, order, body)
        extra = action(resource, order, body, now)
        table.put_item(Item={"userId": f"done#{order_id}", "orderId": now.isoformat(), "do": body["do"], "by": member.name, "byId": member.id, **({"with": name} if body["do"] == "send" and (name := _courier(body)) else {})})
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
