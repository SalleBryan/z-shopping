"""Handing a parcel over: POST /handover, for the courier who carries it.

The shop sends an order out (`send_out`), which makes a secret link for the
courier and a short code only the customer sees, on their order's page. The
customer checks the parcel, then says the code; typing it is what marks the
order delivered, so neither side can later claim otherwise.

The courier has no account: the link is the key. Only its hash is kept, it
opens one parcel, and it stops working once the order is sent out again or
after `handover.days` (shop.json). The code is never told to the courier's
page, and only `handover.tries` guesses are taken.

A parcel that cannot be delivered stays the shop's to settle: the courier says
why (`courier.problems` in web/src/data/admin.json), and the shop sees it on the
order. A link whose order was cancelled says so, since the courier may be about
to take money for it.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import boto3
from botocore.exceptions import ClientError

import cash
from common import BadRequest, error, logger, parse_json_body, response, shop_settings

TOKEN = re.compile(r"^[A-Za-z0-9_-]{32}$")
# Paid, or to be paid to the courier. One already on its way can be sent again,
# with another courier: the first link and code then stop working.
CAN_LEAVE = ("PAID", "CONFIRMED", "PACKED", "SHIPPED")


# What the shop reads when every try was used.
LOCKED = "locked"


class CannotLeave(Exception):
    """The order is not one that can be sent out."""


def rules() -> dict[str, int]:
    return shop_settings()["handover"]


def problems() -> set[str]:
    """Why a parcel may not be delivered, as a courier can say it."""
    return {p["id"] for p in json.loads((Path(os.environ.get("SHARED_RULES", "/opt")) / "admin.json").read_text(encoding="utf-8"))["courier"]["problems"]}


def _link_key(link: str) -> dict[str, str]:
    # In the orders table under a key no customer id can have, like payments.
    return {"userId": f"courier#{link}", "orderId": "link"}


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _refused(exc: ClientError) -> bool:
    return exc.response["Error"]["Code"] in ("ConditionalCheckFailedException", "TransactionCanceledException")


def send_out(table: Any, order: dict[str, Any], now: datetime | None = None, name: str = "", places: dict[str, str] | None = None) -> str:
    """Mark an order as on its way and give the secret for the courier's link.

    `name`: who carries it, for the shop only. `places`: what the shop calls each
    of its places, when it has several, so the courier knows where to collect.
    """
    now = now or datetime.now(UTC)
    if order["status"] not in CAN_LEAVE:
        raise CannotLeave(order["status"])
    token = secrets.token_urlsafe(24)
    link, before = _hash(token), (order.get("handover") or {}).get("link")
    code = "".join(secrets.choice("0123456789") for _ in range(rules()["digits"]))
    history = order.get("history", [])
    if order["status"] != "SHIPPED":
        history = [*history, {"status": "SHIPPED", "at": now.isoformat()}]
    orders = table.name
    changes: list[dict[str, Any]] = [
        {"Update": {
            "TableName": orders, "Key": {"userId": order["userId"], "orderId": order["orderId"]},
            "UpdateExpression": "SET #status = :sent, #history = :history, #handover = :handover",
            # Not if it was cancelled, delivered or sent by someone else since it was read.
            "ConditionExpression": "#status = :seen AND " + ("#handover.#link = :before" if before else "attribute_not_exists(#handover)"),
            "ExpressionAttributeNames": {"#status": "status", "#history": "history", "#handover": "handover"} | ({"#link": "link"} if before else {}),
            "ExpressionAttributeValues": {
                ":sent": "SHIPPED", ":seen": order["status"], ":history": history, ":handover": {"code": code, "link": link},
            } | ({":before": before} if before else {}),
        }},
        {"Put": {"TableName": orders, "Item": _link_key(link) | {
            "customer": order["userId"], "order": order["orderId"], "tries": 0,
            "until": (now + timedelta(days=rules()["days"])).isoformat(), **({"name": name} if name else {}), **({"places": places} if places else {}),
        }}},
    ]
    if before:
        changes.append({"Delete": {"TableName": orders, "Key": _link_key(before)}})
    try:
        table.meta.client.transact_write_items(TransactItems=changes)
    except ClientError as exc:
        if _refused(exc):
            raise CannotLeave("changed") from exc
        raise
    return token


def courier_of(table: Any, order: dict[str, Any]) -> str | None:
    """Who the shop said carries it."""
    return table.get_item(Key=_link_key(order["handover"]["link"])).get("Item", {}).get("name")


def _find(table: Any, token: Any, now: datetime) -> tuple[dict[str, Any], dict[str, Any]] | None:
    """The courier's link and its order, while the link still works."""
    if not isinstance(token, str) or not TOKEN.match(token):
        return None
    link = table.get_item(Key=_link_key(_hash(token)), ConsistentRead=True).get("Item")
    if not link or link["until"] <= now.isoformat():
        return None
    order = table.get_item(Key={"userId": link["customer"], "orderId": link["order"]}, ConsistentRead=True).get("Item")
    if order and order["status"] == "CANCELLED":
        return link, order  # Links that were replaced are gone, so this was the last one.
    if not order or order["status"] not in ("SHIPPED", "DELIVERED") or (order.get("handover") or {}).get("link") != _hash(token):
        return None
    return link, order


def _due(order: dict[str, Any]) -> dict[str, Any] | None:
    """What the courier collects: only an order paid on delivery has a payment and no provider. What was paid first is not in its amount."""
    payment = order.get("payment")
    return {k: payment[k] for k in ("amount", "currency")} if payment and "provider" not in payment else None


def _parts(link: dict[str, Any], order: dict[str, Any]) -> list[dict[str, Any]]:
    """Where the courier collects it, with the pieces of each place, in a shop with several."""
    names, held = link.get("places"), order.get("held")
    if not names or not held:
        return []
    return [
        {"place": place, "name": names.get(place, ""), "items": [{k: line[k] for k in ("productId", "size", "color", "quantity")} for line in held if line.get("place", "main") == place]}
        for place in dict.fromkeys(line.get("place", "main") for line in held)
    ]


def parcel(link: dict[str, Any], order: dict[str, Any]) -> dict[str, Any]:
    """What the courier may see: enough to deliver it, and no more once it is delivered."""
    if order["status"] == "DELIVERED":
        return {"orderId": order["orderId"], "status": "DELIVERED", "deliveredAt": order["handover"]["at"]}
    due, parts, problem = _due(order), _parts(link, order), order["handover"].get("problem")
    return {
        "orderId": order["orderId"],
        "status": order["status"],
        "address": order["shipping"]["address"],
        "items": [{k: item[k] for k in ("productId", "name", "size", "color", "quantity")} for item in order["items"]],
        "triesLeft": max(0, rules()["tries"] - int(link["tries"])),
        **({"collect": due} if due else {}),
        **({"parts": parts} if parts else {}),
        **({"problem": problem} if problem else {}),
    }


def _deliver(table: Any, link: dict[str, Any], order: dict[str, Any], now: str) -> None:
    due = _due(order)
    delivered = dict(
        TableName=table.name, Key={"userId": order["userId"], "orderId": order["orderId"]},
        UpdateExpression="SET #status = :done, #history = :history, #handover = :handover" + (", #payment.#paid = :now" if due else ""),
        ConditionExpression="#status = :sent AND #handover.#link = :before",
        ExpressionAttributeNames={"#status": "status", "#history": "history", "#handover": "handover", "#link": "link"} | ({"#payment": "payment", "#paid": "paidAt"} if due else {}),
        ExpressionAttributeValues={
            ":done": "DELIVERED", ":sent": "SHIPPED", ":before": order["handover"]["link"],
            ":history": [*order.get("history", []), {"status": "DELIVERED", "at": now}],
            # The code has done its work. The link stays, so a courier whose
            # connection dropped can ask again and see that it went through.
            ":handover": {"link": order["handover"]["link"], "at": now},
        } | ({":now": now} if due else {}),
    )
    # What they collected is the shop's until someone there says it arrived.
    table.meta.client.transact_write_items(TransactItems=[{"Update": delivered}, *cash.collected(table.name, order, link.get("name"), False, now)])


def _cancelled(order: dict[str, Any]) -> dict[str, Any]:
    return response(409, {"error": "This order was cancelled. Take no money.", "code": "cancelled", "orderId": order["orderId"]})


def report(table: Any, order: dict[str, Any], why: str, now: datetime) -> dict[str, Any]:
    """Keep why it was not delivered, for the shop. Gives the order as it is now."""
    try:
        return table.update_item(
            Key={"userId": order["userId"], "orderId": order["orderId"]},
            UpdateExpression="SET #handover.#problem = :problem", ConditionExpression="#status = :sent AND #handover.#link = :link",
            ExpressionAttributeNames={"#status": "status", "#handover": "handover", "#link": "link", "#problem": "problem"},
            ExpressionAttributeValues={":sent": "SHIPPED", ":link": order["handover"]["link"], ":problem": {"why": why, "at": now.isoformat()}},
            ReturnValues="ALL_NEW",
        )["Attributes"]
    except ClientError as exc:
        if not _refused(exc):
            raise
        return table.get_item(Key={"userId": order["userId"], "orderId": order["orderId"]}, ConsistentRead=True)["Item"]


def confirm(table: Any, link: dict[str, Any], order: dict[str, Any], code: Any, now: datetime) -> dict[str, Any]:
    if order["status"] == "DELIVERED":
        return response(200, parcel(link, order))
    allowed = rules()["tries"]
    if not isinstance(code, str) or not re.fullmatch(rf"[0-9]{{{rules()['digits']}}}", code):
        raise BadRequest(f"Send the code: {rules()['digits']} digits.")
    try:
        # Counted before it is looked at, so guesses sent together cannot outrun the limit.
        counted = table.update_item(
            Key={"userId": link["userId"], "orderId": link["orderId"]},
            # The same code again says nothing new: its first answer may have been lost on the way.
            UpdateExpression="SET #tries = #tries + :one, #last = :code", ConditionExpression="#tries < :allowed AND (attribute_not_exists(#last) OR #last <> :code)",
            ExpressionAttributeNames={"#tries": "tries", "#last": "last"}, ExpressionAttributeValues={":one": 1, ":allowed": allowed, ":code": code},
            ReturnValues="ALL_NEW",
        )["Attributes"]
    except ClientError as exc:
        if not _refused(exc):
            raise
        counted = table.get_item(Key={"userId": link["userId"], "orderId": link["orderId"]}, ConsistentRead=True).get("Item")
        if counted is None:
            return error(404, "This link no longer works.")
        if int(counted["tries"]) >= allowed:
            return response(409, {"error": "Too many wrong codes. Ask the shop for a new link.", "code": LOCKED, "triesLeft": 0})
    left = allowed - int(counted["tries"])
    if not hmac.compare_digest(code, order["handover"]["code"]):
        logger.warning("Order %s: wrong handover code, %d tries left", order["orderId"], left)
        if not left:
            report(table, order, LOCKED, now)
        return response(409, {"error": "That is not the code.", "code": "wrong" if left else "locked", "triesLeft": left})
    try:
        _deliver(table, link, order, now.isoformat())
    except ClientError as exc:
        if not _refused(exc):
            raise
        # It moved on meanwhile: delivered by the same tap sent twice, or sent out again.
    now_is = table.get_item(Key={"userId": order["userId"], "orderId": order["orderId"]}, ConsistentRead=True)["Item"]
    if now_is["status"] == "CANCELLED":
        return _cancelled(now_is)
    if now_is["status"] != "DELIVERED" or now_is["handover"]["link"] != order["handover"]["link"]:
        return error(404, "This link no longer works.")
    return response(200, parcel(link, now_is))


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    if event.get("requestContext", {}).get("http", {}).get("method") != "POST":
        return error(405, "Method not allowed.")
    try:
        # The secret comes in the body, so it is in no address and no access log.
        body = parse_json_body(event)
        if not isinstance(body, dict):
            raise BadRequest("Send an object with a 'token'.")
        table, now = boto3.resource("dynamodb").Table(os.environ["ORDERS_TABLE"]), datetime.now(UTC)
        found = _find(table, body.get("token"), now)
        if found is None:  # The same answer whether it never existed, ran out or was replaced.
            return error(404, "This link no longer works.")
        link, order = found
        if order["status"] == "CANCELLED":
            return _cancelled(order)
        if "code" in body:
            return confirm(table, link, order, body["code"], now)
        if "problem" in body and order["status"] == "SHIPPED":
            if not isinstance(body["problem"], str) or body["problem"] not in problems():
                raise BadRequest("Send one of the reasons as 'problem'.")
            order = report(table, order, body["problem"], now)
            if order["status"] == "CANCELLED":
                return _cancelled(order)
            if (order.get("handover") or {}).get("link") != link["userId"].removeprefix("courier#"):
                return error(404, "This link no longer works.")
        return response(200, parcel(link, order))
    except BadRequest as exc:
        return error(400, str(exc))
    except Exception:
        logger.exception("Unhandled error in handover handler")
        return error(500, "Something went wrong.")
