"""Whether a customer wants messages about an order, and where: POST /orders/{orderId}/updates.

Nobody gets a message without asking for it: the customer picks a channel and
a number, at checkout or later on the order's page, and can stop there too.
Kept on the order as {"channel": "sms", "phone": "+237..."}.
"""

from __future__ import annotations

import json
import os
from typing import Any

import boto3

import guest
import terms
from address import parse_phone
from common import BadRequest, error, logger, parse_json_body, response


def configured() -> dict[str, str]:
    """The channels this shop has turned on: {"sms": "<sender>", "whatsapp": "<phone number id>"}."""
    return json.loads(os.environ.get("MESSAGE_CHANNELS", "{}"))


def channels(feature: str = "autoMessages") -> dict[str, str]:
    """The same for one kind of message; none on a plan without it."""
    on = configured()
    return on if on and terms.has(feature) else {}


def check_updates(raw: Any, country: str, feature: str = "autoMessages") -> dict[str, str]:
    """The choice as it is kept. A number written the local way belongs to `country`."""
    if not isinstance(raw, dict) or raw.get("channel") not in list(channels(feature)):
        raise BadRequest("Choose one of the ways to get updates.")
    phone = parse_phone(raw["phone"], country) if isinstance(raw.get("phone"), str) and len(raw["phone"]) <= 40 else None
    if phone is None:
        raise BadRequest("Send a phone number for the updates.")
    return {"channel": raw["channel"], "phone": phone}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    if guest.asking(event) is None:
        return error(401, "Sign in first.")
    order_id = (event.get("pathParameters") or {}).get("orderId", "")
    table = boto3.resource("dynamodb").Table(os.environ["ORDERS_TABLE"])
    try:
        body = parse_json_body(event)
        if not isinstance(body, dict) or "updates" not in body:
            raise BadRequest("Send 'updates', or null to stop them.")
        order = guest.read(table, event, order_id)
        # They could send themselves the link that opens all of it.
        if order is None or guest.found_only(event, order):
            return error(404, "Order not found.")
        wanted = body["updates"]
        # Stopping always works, whatever is turned on.
        change = {"UpdateExpression": "REMOVE #updates"} if wanted is None else {
            "UpdateExpression": "SET #updates = :updates",
            "ExpressionAttributeValues": {":updates": check_updates(wanted, order["shipping"]["address"]["country"])},
        }
        saved = table.update_item(
            Key={"userId": order["userId"], "orderId": order_id}, **change, ExpressionAttributeNames={"#updates": "updates"},
            ConditionExpression="attribute_exists(orderId)", ReturnValues="ALL_NEW",
        )
        return response(200, {"order": saved["Attributes"]})
    except BadRequest as exc:
        return error(400, str(exc))
    except Exception:
        logger.exception("Unhandled error in updates handler")
        return error(500, "Something went wrong.")
