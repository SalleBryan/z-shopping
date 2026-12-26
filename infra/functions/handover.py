"""Handing a parcel over: POST /handover, for the courier who carries it.

The shop sends an order out (`send_out`), which makes a secret link for the
courier and a short code only the customer sees, on their order's page. The
customer checks the parcel, then says the code; typing it is what marks the
order delivered, so neither side can later claim otherwise.

The courier has no account: the link is the key. Only its hash is kept, it
opens one parcel, and it stops working once the order is sent out again or
after `handover.days` (shop.json). The code is never told to the courier's
page, and only `handover.tries` guesses are taken.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

import boto3
from botocore.exceptions import ClientError

import cash
from common import BadRequest, error, logger, parse_json_body, response, shop_settings

TOKEN = re.compile(r"^[A-Za-z0-9_-]{32}$")
# Paid, or to be paid to the courier. One already on its way can be sent again,
# with another courier: the first link and code then stop working.
CAN_LEAVE = ("PAID", "CONFIRMED", "PACKED", "SHIPPED")


class CannotLeave(Exception):
    """The order is not one that can be sent out."""


def rules() -> dict[str, int]:
    return shop_settings()["handover"]


def _link_key(link: str) -> dict[str, str]:
    # In the orders table under a key no customer id can have, like payments.
    return {"userId": f"courier#{link}", "orderId": "link"}


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _refused(exc: ClientError) -> bool:
    return exc.response["Error"]["Code"] in ("ConditionalCheckFailedException", "TransactionCanceledException")


def send_out(table: Any, order: dict[str, Any], now: datetime | None = None, name: str = "") -> str:
    """Mark an order as on its way and give the secret for the courier's link. `name`: who carries it, for the shop only."""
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
            "until": (now + timedelta(days=rules()["days"])).isoformat(), **({"name": name} if name else {}),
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
    if not order or order["status"] not in ("SHIPPED", "DELIVERED") or (order.get("handover") or {}).get("link") != _hash(token):
        return None
    return link, order


def _due(order: dict[str, Any]) -> dict[str, Any] | None:
    """What the courier collects: only an order paid on delivery has a payment and no provider. What was paid first is not in its amount."""
    payment = order.get("payment")
    return {k: payment[k] for k in ("amount", "currency")} if payment and "provider" not in payment else None


def parcel(link: dict[str, Any], order: dict[str, Any]) -> dict[str, Any]:
    """What the courier may see: enough to deliver it, and no more once it is delivered."""
    if order["status"] == "DELIVERED":
        return {"orderId": order["orderId"], "status": "DELIVERED", "deliveredAt": order["handover"]["at"]}
    due = _due(order)
    return {
        "orderId": order["orderId"],
        "status": order["status"],
        "address": order["shipping"]["address"],
        "items": [{k: item[k] for k in ("productId", "name", "size", "color", "quantity")} for item in order["items"]],
        "triesLeft": max(0, rules()["tries"] - int(link["tries"])),
        **({"collect": due} if due else {}),
    }


def _deliver(table: Any, link: dict[str, Any], order: dict[str, Any], now: str) -> None:
    due = _due(order)
    delivered = dict(
        TableName=table.name, Key={"userId": order["userId"], "orderId": order["orderId"]},
        UpdateExpression="SET #status = :done, #history = :history, #handover = :handover" + (", #payment.#paid = :now" if due else ""),
        ConditionExpression="#status = :sent AND #handover = :before",
        ExpressionAttributeNames={"#status": "status", "#history": "history", "#handover": "handover"} | ({"#payment": "payment", "#paid": "paidAt"} if due else {}),
        ExpressionAttributeValues={
            ":done": "DELIVERED", ":sent": "SHIPPED", ":before": order["handover"],
            ":history": [*order.get("history", []), {"status": "DELIVERED", "at": now}],
            # The code has done its work. The link stays, so a courier whose
            # connection dropped can ask again and see that it went through.
            ":handover": {"link": order["handover"]["link"], "at": now},
        } | ({":now": now} if due else {}),
    )
    # What they collected is the shop's until someone there says it arrived.
    table.meta.client.transact_write_items(TransactItems=[{"Update": delivered}, *cash.collected(table.name, order, link.get("name"), False, now)])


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
            UpdateExpression="SET #tries = #tries + :one", ConditionExpression="#tries < :allowed",
            ExpressionAttributeNames={"#tries": "tries"}, ExpressionAttributeValues={":one": 1, ":allowed": allowed},
            ReturnValues="UPDATED_NEW",
        )
    except ClientError as exc:
        if not _refused(exc):
            raise
        return response(409, {"error": "Too many wrong codes. Ask the shop for a new link.", "code": "locked", "triesLeft": 0})
    left = allowed - int(counted["Attributes"]["tries"])
    if not hmac.compare_digest(code, order["handover"]["code"]):
        logger.warning("Order %s: wrong handover code, %d tries left", order["orderId"], left)
        return response(409, {"error": "That is not the code.", "code": "wrong" if left else "locked", "triesLeft": left})
    try:
        _deliver(table, link, order, now.isoformat())
    except ClientError as exc:
        if not _refused(exc):
            raise
        # It moved on meanwhile: delivered by the same tap sent twice, or sent out again.
    now_is = table.get_item(Key={"userId": order["userId"], "orderId": order["orderId"]}, ConsistentRead=True)["Item"]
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
        return confirm(table, *found, body["code"], now) if "code" in body else response(200, parcel(*found))
    except BadRequest as exc:
        return error(400, str(exc))
    except Exception:
        logger.exception("Unhandled error in handover handler")
        return error(500, "Something went wrong.")
