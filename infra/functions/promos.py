"""Promo codes: what a shop makes and stops, what a shopper types, and what an order takes off.

  GET  /admin/promos    every code, with how often it was used
  POST /admin/promos    {"do": "make", "code", ...}      a new one
                        {"do": "edit", "code", "rev", ...}
                        {"do": "stop" | "start" | "delete", "code"}
  POST /promo           {"code"}    what a code gives, or why it cannot be used

An order sends the code with what the page said it takes off (orders.py). It is
worked out again here, and counted in the same transaction that saves the order,
so the last use of a code can only be had once, and nobody uses one twice that
is for one order each. A cancelled order gives its use back (stock.give_back).

Rows of the Promos table, by `shelf`:
  codes         one for each code, under its `id`
  used#<code>   how many orders of a person used it: `id` is the account, or
                the phone number in a form that cannot be read back (guest.py)
"""

from __future__ import annotations

import os
import secrets
from datetime import UTC, date, datetime
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

import guest
import promo_rules
import staff
import terms
from common import BadRequest, error, logger, parse_json_body, response, shop_settings
from promo_rules import clean, rules
from stock import whole

FEATURE, PERMISSION = "promos", "products.edit"
CODES = "codes"
MONEY = ("value", "atLeast")


class Refused(Exception):
    """A code that cannot be used. `why` tells the site what to say; `more` what it needs for that."""

    def __init__(self, why: str, **more: Any) -> None:
        super().__init__(f"This code cannot be used: {why}.")
        self.why, self.more = why, more


class Changed(Exception):
    """Someone else changed the code meanwhile."""


def refusal(exc: Refused) -> dict[str, Any]:
    return response(409, {"error": str(exc), "code": "promo", "why": exc.why, **exc.more})


def _table(resource: Any) -> Any:
    return resource.Table(os.environ["PROMOS_TABLE"])


def _day(now: datetime) -> str:
    return promo_rules.today(shop_settings()["country"], now)


def _amounts(row: dict[str, Any]) -> dict[str, Any]:
    """Its amounts in units of the shop's currency; a percentage is one already."""
    return {k: int(row[k]) if k == "value" and row["gives"] == "percent" else whole(row[k]) for k in MONEY if k in row}


def told(row: dict[str, Any]) -> dict[str, Any]:
    """What a shopper is told of a code: never how often it was used, nor how often it can be."""
    return {"code": row["id"]} | {k: row[k] for k in ("gives", "who", "ends") if k in row} | _amounts(row)


def _read(resource: Any, code: Any, now: datetime) -> dict[str, Any]:
    """A code that can be used today, or why it cannot."""
    found = clean(code)
    row = _table(resource).get_item(Key={"shelf": CODES, "id": found}, ConsistentRead=True).get("Item") if found and terms.has(FEATURE) else None
    if row is None:
        raise Refused("unknown")
    day = _day(now)
    if why := promo_rules.over(row, day):
        # That the shop stopped it is its own business.
        raise Refused("used" if why == "used" else "ended")
    if promo_rules.state(row, day) == "soon":
        raise Refused("early", starts=row["starts"])
    return row


def _people(order: dict[str, Any]) -> list[str]:
    """Who an order is from: the account, and the phone number it is delivered with."""
    phone = order["shipping"]["address"].get("phone")
    return list(dict.fromkeys([order["userId"], *([guest.customer_of(phone)] if phone else [])]))


def _ordered(resource: Any, person: str) -> bool:
    page = resource.Table(os.environ["ORDERS_TABLE"]).query(KeyConditionExpression=Key("userId").eq(person), ScanIndexForward=False, Limit=50, ConsistentRead=True)
    return any(o["status"] != "CANCELLED" for o in page["Items"])


def _used(resource: Any, code: str, person: str) -> bool:
    row = _table(resource).get_item(Key={"shelf": f"used#{code}", "id": person}, ConsistentRead=True).get("Item")
    return row is not None and int(row["times"]) > 0


def _count(code: str, n: int, order: dict[str, Any]) -> list[dict[str, Any]]:
    """The writes that count one use of a code by this order, or take it back (`n` is -1)."""
    name = os.environ["PROMOS_TABLE"]
    off = int(order["promo"]["cents"])
    sold = int(order["itemsCents"]) - (0 if order["promo"]["gives"] == "delivery" else off)
    return [
        {"Update": {
            "TableName": name, "Key": {"shelf": CODES, "id": code},
            "UpdateExpression": "ADD #used :n, #off :off, #sold :sold",
            "ExpressionAttributeNames": {"#used": "used", "#off": "offCents", "#sold": "soldCents"},
            "ExpressionAttributeValues": {":n": n, ":off": n * off, ":sold": n * sold},
        }},
        *({"Update": {
            "TableName": name, "Key": {"shelf": f"used#{code}", "id": person},
            "UpdateExpression": "ADD #times :n", "ExpressionAttributeNames": {"#times": "times"}, "ExpressionAttributeValues": {":n": n},
        }} for person in _people(order)),
    ]


def use(resource: Any, order: dict[str, Any], typed: Any, shown: Any, now: datetime) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """The order with the code taken off, and the writes that count it, to be saved together."""
    row = _read(resource, typed, now)
    code, items, delivery = row["id"], int(order["itemsCents"]), int(order["shippingCents"])
    if items < int(row.get("atLeast", 0)):
        raise Refused("atLeast", promo=told(row))
    people = _people(order)
    if row["who"] == "new" and any(_ordered(resource, person) for person in people):
        raise Refused("new")
    if row["who"] != "all" and any(_used(resource, code, person) for person in people):
        raise Refused("once")
    off = promo_rules.worth(row, items, delivery)
    if shown != off:
        # It gives something else than what they agreed to.
        raise Refused("changed", promo=told(row))
    lines = order["items"]
    if row["gives"] != "delivery":
        parts = promo_rules.shares([int(line["unitPriceCents"]) * int(line["quantity"]) for line in lines], off)
        lines = [line | ({"offCents": share} if share else {}) for line, share in zip(lines, parts, strict=True)]
    order = order | {
        "items": lines, "shippingCents": delivery - off if row["gives"] == "delivery" else delivery,
        "totalCents": int(order["totalCents"]) - off, "promo": {"code": code, "gives": row["gives"], "cents": off},
    }
    counted, *each = _count(code, 1, order)
    counted["Update"] |= {
        # A change to the code, or its last use, since it was read.
        "ConditionExpression": "#rev = :rev AND (attribute_not_exists(#most) OR #used < #most)",
        "ExpressionAttributeNames": counted["Update"]["ExpressionAttributeNames"] | {"#rev": "rev", "#most": "most"},
        "ExpressionAttributeValues": counted["Update"]["ExpressionAttributeValues"] | {":rev": row["rev"]},
    }
    if row["who"] != "all":
        for write in each:
            write["Update"]["ConditionExpression"] = "attribute_not_exists(#times) OR #times < :n"
    return order, [counted, *each]


def back(order: dict[str, Any]) -> list[dict[str, Any]]:
    """The writes that give a cancelled order's use of its code back."""
    return _count(order["promo"]["code"], -1, order) if order.get("promo") else []


# What the staff do.

def _day_of(value: Any, what: str) -> str:
    try:
        if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
            raise ValueError
    except ValueError as exc:
        raise BadRequest(f"Send '{what}' as a day, like 2026-12-31.") from exc
    return value


def _number(value: Any, what: str, most: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= most:
        raise BadRequest(f"Send '{what}' as a whole number from 1 to {most}.")
    return value


def _terms(body: dict[str, Any], day: str) -> dict[str, Any]:
    """What a code gives, to whom and when, as it is kept."""
    gives, who = body.get("gives"), body.get("who")
    if gives not in [g["id"] for g in rules()["gives"]] or who not in [w["id"] for w in rules()["who"]]:
        raise BadRequest("Say what the code 'gives', and 'who' can use it.")
    found: dict[str, Any] = {"gives": gives, "who": who}
    highest = 10**9
    if gives == "percent":
        found["value"] = _number(body.get("value"), "value", rules()["percent"]["max"])
    elif gives == "amount":
        found["value"] = _number(body.get("value"), "value", highest) * 100
    if body.get("atLeast") is not None:
        found["atLeast"] = _number(body["atLeast"], "atLeast", highest) * 100
    if body.get("most") is not None:
        found["most"] = _number(body["most"], "most", rules()["most"])
    for when in ("starts", "ends"):
        if body.get(when) is not None:
            found[when] = _day_of(body[when], when)
    if "ends" in found and found["ends"] < max(found.get("starts", day), day):
        raise BadRequest("It ends before it starts, or in the past.")
    return found


def _shown(row: dict[str, Any]) -> dict[str, Any]:
    kept = {k: row[k] for k in ("gives", "who", "starts", "ends", "most", "stopped", "rev") if k in row}
    return {
        "code": row["id"], **kept, **_amounts(row), "used": int(row["used"]), "off": whole(row["offCents"]), "sold": whole(row["soldCents"]),
        "changes": [{k: v for k, v in c.items() if k != "byId"} for c in row["changes"]],
    }


def every(resource: Any) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    asked: dict[str, Any] = {"KeyConditionExpression": Key("shelf").eq(CODES), "ConsistentRead": True}
    while True:
        page = _table(resource).query(**asked)
        rows += page["Items"]
        if "LastEvaluatedKey" not in page:
            return [_shown(r) for r in sorted(rows, key=lambda r: r["changes"][-1]["at"], reverse=True)]
        asked["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def change(resource: Any, who: staff.Member, body: dict[str, Any], now: datetime) -> None:
    table, code, what = _table(resource), clean(body.get("code")), body["do"]
    if code is None:
        raise BadRequest("Send a 'code' of letters and digits.")
    if not terms.has(FEATURE) and what != "stop":
        raise BadRequest("This shop has no promo codes.")
    line = {"at": now.isoformat(), "by": who.name, "byId": who.id, "what": what}
    key = {"shelf": CODES, "id": code}
    try:
        if what == "make":
            given = _terms(body, _day(now))
            if table.query(KeyConditionExpression=Key("shelf").eq(CODES), Select="COUNT")["Count"] >= rules()["codes"]:
                raise Refused("many")
            table.put_item(
                Item=key | given | {"rev": secrets.token_hex(6), "used": 0, "offCents": 0, "soldCents": 0, "changes": [line]},
                ConditionExpression="attribute_not_exists(id)",
            )
            return
        row = table.get_item(Key=key, ConsistentRead=True).get("Item")
        if row is None:
            raise Changed
        if what == "delete":
            # One that was used stays: orders name it.
            table.delete_item(Key=key, ConditionExpression=Attr("used").eq(0) & Attr("soldCents").eq(0) & Attr("rev").eq(row["rev"]))
            return
        given = {k: row[k] for k in ("gives", "who", "value", "atLeast", "starts", "ends", "most") if k in row}
        stopped = bool(row.get("stopped"))
        if what == "edit":
            if body.get("rev") != row["rev"]:
                raise Changed
            wanted = _terms(body, _day(now))
            if wanted == given:
                return
            given = wanted
        elif stopped == (what == "stop"):
            return  # Already so.
        else:
            stopped = what == "stop"
        sets = given | {"rev": secrets.token_hex(6), "changes": [line, *row["changes"]][: rules()["historySize"]]} | ({"stopped": True} if stopped else {})
        gone = [k for k in ("value", "atLeast", "starts", "ends", "most", "stopped") if k not in sets]
        table.update_item(
            Key=key,
            UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in sets) + (" REMOVE " + ", ".join(f"#{k}" for k in gone) if gone else ""),
            ConditionExpression="#rev = :before",
            ExpressionAttributeNames={f"#{k}": k for k in [*sets, *gone]},
            ExpressionAttributeValues={f":{k}": v for k, v in sets.items()} | {":before": row["rev"]},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        raise (Refused("taken") if what == "make" else Changed) from exc


ACTIONS = ("make", "edit", "stop", "start", "delete")


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    resource, now = boto3.resource("dynamodb"), datetime.now(UTC)
    try:
        http = event["requestContext"]["http"]
        if http.get("path", "").endswith("/promo"):
            body = parse_json_body(event)
            return response(200, {"promo": told(_read(resource, body.get("code") if isinstance(body, dict) else None, now))})
        who = staff.enter(event, os.environ["SHOP"], now)
        who.need(PERMISSION)
        if http["method"] == "POST":
            body = parse_json_body(event)
            if not isinstance(body, dict) or body.get("do") not in ACTIONS:
                raise BadRequest(f"Say what to 'do': {', '.join(ACTIONS)}.")
            change(resource, who, body, now)
            logger.info("Promo code: %s by %s", body["do"], who.id)
        return response(200, {"promos": every(resource), "today": _day(now)})
    except BadRequest as exc:
        return error(400, str(exc))
    except staff.NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except Refused as exc:
        return refusal(exc)
    except Changed:
        return response(409, {"error": "Someone changed this meanwhile.", "code": "changed"})
    except Exception:
        logger.exception("Unhandled error in promos handler")
        return error(500, "Something went wrong.")
