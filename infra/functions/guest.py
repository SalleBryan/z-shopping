"""Orders without an account, and the key that opens one.

Whoever buys without an account is known by the phone number the parcel goes
with: orders for the same number belong together, so the limit on unpaid ones
holds for them too. Nobody checked that the number is theirs, so knowing it
opens nothing by itself. Each order has a secret key instead, which the browser
that placed it keeps and the shop's messages carry in their link.

Someone who lost that link can find the order again by its number and the
phone. A courier knows both, and staff do, so what is found that way has a key
of its own that opens less: the steps, the pieces and, until it leaves, what is
owed, but never
the name and address, the code told to the courier, where the messages go, nor
what was sent back.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
from typing import Any

from boto3.dynamodb.conditions import Key

from address import parse_phone
from common import ORDER_ID, BadRequest, user_id
from message_rules import number

# Sent as a header, so it is in no address and no access log.
HEADER = "x-order-key"
PREFIX = "guest#"
# Whose order it is, then the secret (96 bits).
WHO, SECRET = 12, 16
KEY = re.compile(rf"^[A-Za-z0-9_-]{{{WHO + SECRET}}}$")
NUMBER = re.compile(r"^[0-9A-F]{8}$")


def _short(text: str, length: int) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(text.encode()).digest()).decode()[:length]


def customer_of(phone: str) -> str:
    """Who a guest is in the orders table. No account has such an id."""
    return PREFIX + _short(phone, WHO)


def new_key(customer: str) -> str:
    return customer.removeprefix(PREFIX) + secrets.token_urlsafe(SECRET * 3 // 4)


def _found_key(key: str) -> str:
    """The key that opens less. The full one cannot be told from it."""
    return key[:WHO] + _short(key, SECRET)


def _sent(event: dict[str, Any]) -> str:
    key = (event.get("headers") or {}).get(HEADER, "")
    return key if KEY.match(key) else ""


def asking(event: dict[str, Any]) -> str | None:
    """Whose orders a request is about: the account's, or those of the guest whose key it carries."""
    if account := user_id(event):
        return account
    key = _sent(event)
    return PREFIX + key[:WHO] if key else None


def found_only(event: dict[str, Any], order: dict[str, Any]) -> bool:
    """Whether an order was opened by its number and phone alone."""
    return "guest" in order and not hmac.compare_digest(_sent(event), order["guest"]["key"])


def read(table: Any, event: dict[str, Any], order_id: str) -> dict[str, Any] | None:
    """An order, for the account it belongs to or for whoever has its key."""
    customer = asking(event)
    if customer is None or not ORDER_ID.match(order_id):
        return None
    order = table.get_item(Key={"userId": customer, "orderId": order_id}, ConsistentRead=True).get("Item")
    if order and found_only(event, order) and not hmac.compare_digest(_sent(event), _found_key(order["guest"]["key"])):
        return None
    return order


# What an order cost, and each of its pieces.
MONEY = {"itemsCents", "shippingCents", "totalCents", "promo", "payment", "unitPriceCents", "offCents"}


def _less(order: dict[str, Any]) -> dict[str, Any]:
    kept = {k: v for k, v in order.items() if k not in ("updates", "returns", "returnsOpen", "returnsSince")} | {"guest": {"key": _found_key(order["guest"]["key"]), "found": True}}
    if "handover" in kept:
        kept["handover"] = {k: v for k, v in kept["handover"].items() if k != "code"}
    if any(h["status"] == "SHIPPED" for h in kept.get("history", [])):
        # Whoever carried it knows its number and phone by then, not what it cost.
        kept = {k: v for k, v in kept.items() if k not in MONEY} | {"items": [{k: v for k, v in i.items() if k not in MONEY} for i in kept["items"]]}
    if "shipping" in kept:
        # The country alone: it decides the ways to pay and when it should arrive.
        kept["shipping"] = kept["shipping"] | {"address": {"country": kept["shipping"]["address"]["country"]}}
    return kept


def shown(event: dict[str, Any], order: dict[str, Any]) -> dict[str, Any]:
    """An order as whoever asked for it may see it."""
    return _less(order) if found_only(event, order) else order


def find(table: Any, body: Any) -> dict[str, Any] | None:
    """A guest's order by its number and the phone number it was placed with."""
    asked, phone, country = (body.get(k) if isinstance(body, dict) else None for k in ("number", "phone", "country"))
    if not all(isinstance(v, str) and len(v) <= 40 for v in (asked, phone, country)):
        raise BadRequest("Send the order's 'number', the 'phone' it was placed with and its 'country'.")
    asked, whole = re.sub(r"[\s#]", "", asked).upper(), parse_phone(phone, country)
    if not NUMBER.match(asked) or whole is None:
        raise BadRequest("Send the order's number, 8 letters and digits, and a phone number.")
    query: dict[str, Any] = {"KeyConditionExpression": Key("userId").eq(customer_of(whole)), "ScanIndexForward": False}
    while True:
        page = table.query(**query)
        for order in page["Items"]:
            if hmac.compare_digest(number(order), asked):
                return _less(order)
        if "LastEvaluatedKey" not in page:
            return None
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]
