"""Customers' orders: POST /orders, GET /orders and GET /orders/{orderId}.

The same under /guest/orders is for people without an account (guest.py), who
have no list but can find an order again: POST /guest/orders/find.

Prices always come from the products table and delivery prices from the
shop's delivery areas (see delivery.py and settings.py).
Whatever price the browser shows or sends is ignored, so a customer cannot
change what they pay. What a promo code takes off is worked out here too (promos.py).
"""

from __future__ import annotations

import hashlib
import os
import re
import uuid
from datetime import UTC, datetime
from typing import Any, Protocol

import boto3
from boto3.dynamodb.conditions import Key

import guest
import promos
import terms as platform_terms
from address import check_address
from common import BadRequest, error, logger, parse_json_body, response
from delivery import kindest_quote
from holds import new_hold, rules as hold_rules
from payment_rules import choose_from, deposit_in, for_guests
from settings import return_terms, selling
from stock import HIDDEN, OutOfStock, Unmet, take, whole
from updates import check_updates

SLUG = re.compile(r"^[a-z0-9-]{1,80}$")
SIZE = re.compile(r"^[A-Za-z0-9-]{1,20}$")
ATTEMPT = re.compile(r"[0-9a-f]{32}")
MAX_LINES = 20
MAX_QUANTITY = 10


class PriceChanged(Exception):
    """The customer agreed to another price. Carries what the products cost now."""

    def __init__(self, products: dict[str, dict[str, Any]]) -> None:
        super().__init__("A price has just changed.")
        self.products = products


class DeliveryChanged(Exception):
    """Delivering it would cost more than the customer agreed to, or is no longer done that way."""


class NeedsAccount(Exception):
    """The shop sells only to people with an account."""


class ProductLookup(Protocol):
    def __call__(self, product_ids: list[str]) -> dict[str, dict[str, Any]]: ...


def _colour_ids(product: dict[str, Any]) -> set[str]:
    # Colours carry an id; older rows used the name as the key.
    return {c.get("id") or c.get("name") for c in product.get("colors", [])}


def build_order(body: Any, lookup: ProductLookup, terms: list[dict[str, Any]]) -> dict[str, Any]:
    """Validate the requested lines and delivery, and price them from the catalogue."""
    if not isinstance(body, dict) or not isinstance(body.get("items"), list):
        raise BadRequest("Send an object with an 'items' list.")
    raw_lines = body["items"]
    if not 1 <= len(raw_lines) <= MAX_LINES:
        raise BadRequest(f"An order needs between 1 and {MAX_LINES} lines.")

    requested: list[tuple[str, str, str, int]] = []
    for line in raw_lines:
        if not isinstance(line, dict):
            raise BadRequest("Each item must be an object.")
        product_id, size, color, quantity = (line.get(k) for k in ("productId", "size", "color", "quantity"))
        if not isinstance(product_id, str) or not SLUG.match(product_id):
            raise BadRequest("Each item needs a valid productId.")
        if not isinstance(size, str) or not SIZE.match(size) or not isinstance(color, str) or not SLUG.match(color):
            raise BadRequest("Each item needs a size and a colour.")
        # bool is a subclass of int, so rule it out explicitly.
        if isinstance(quantity, bool) or not isinstance(quantity, int) or not 1 <= quantity <= MAX_QUANTITY:
            raise BadRequest(f"Quantity must be a whole number from 1 to {MAX_QUANTITY}.")
        requested.append((product_id, size, color, quantity))

    shipping = body.get("shipping")
    if not isinstance(shipping, dict):
        raise BadRequest("Send a 'shipping' object with a method and an address.")
    address = check_address(shipping.get("address"))

    products = lookup(sorted({r[0] for r in requested}))
    if hidden := [p for p, product in products.items() if product.get("hidden")]:
        raise OutOfStock({p: HIDDEN for p in hidden})
    lines, items_cents, currencies = [], 0, set()
    for product_id, size, color, quantity in requested:
        product = products.get(product_id)
        if product is None:
            raise BadRequest(f"Unknown product: {product_id}.")
        if product.get("edition") and (size not in product["sizes"] or color not in _colour_ids(product)):
            # The staff took it away since the page they ordered from was built (pieces.py).
            raise OutOfStock({product_id: {f"{color}|{size}": 0}})
        if size not in product.get("sizes", []):
            raise BadRequest(f"{product_id} is not available in size {size}.")
        if color not in _colour_ids(product):
            raise BadRequest(f"{product_id} is not available in {color}.")
        unit = int(product["price_cents"])
        currencies.add(product["currency"])
        items_cents += unit * quantity
        lines.append({
            "productId": product_id,
            "name": product["name"],
            "size": size,
            "color": color,
            "quantity": quantity,
            "unitPriceCents": unit,
        })

    if len(currencies) != 1:
        raise BadRequest("All items must share one currency.")
    # Nobody pays more, or less, than what they saw when they ordered.
    if body.get("itemsCents", items_cents) != items_cents:
        raise PriceChanged({p: {"price": whole(product["price_cents"])} for p, product in products.items()})
    shown = body.get("shippingCents")
    try:
        delivery = kindest_quote(shipping.get("method"), address, items_cents, terms)
    except BadRequest as exc:
        if shown is None:
            raise
        # The page offered what the shop did when it was opened.
        raise DeliveryChanged from exc
    if isinstance(shown, int) and delivery["cents"] > shown:
        raise DeliveryChanged
    locale = body.get("locale")
    return {
        "items": lines,
        "itemsCents": items_cents,
        "shippingCents": delivery["cents"],
        "totalCents": items_cents + delivery["cents"],
        "currency": currencies.pop(),
        # The days are kept as promised, whatever the shop changes later.
        "shipping": {"method": shipping["method"], "area": delivery["area"], "days": delivery["days"], "address": address, **({"label": delivery["label"]} if "label" in delivery else {})},
        **({"locale": locale} if isinstance(locale, str) and SLUG.match(locale) else {}),
    }


def _offers(terms: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """What the shop lets people without an account pay with."""
    return [ways for t in terms if (ways := for_guests(t["payments"], t.get("guests"))) is not None]


def choose_payment(choice: Any, order: dict[str, Any], terms: list[dict[str, Any]]) -> dict[str, Any]:
    """The way an order will be paid, checked against the shop's rules for that order."""
    return choose_from(
        choice, _offers(terms) if "guest" in order else [t["payments"] for t in terms], receiver=order["shipping"]["address"]["country"], area=order["shipping"]["area"],
        cents=int(order["totalCents"]), currency=order["currency"], delivery=int(order.get("shippingCents", 0)),
    )


def _latest(orders: Any, customer: str) -> list[dict[str, Any]]:
    """A customer's last orders, with the one saved a second ago."""
    return orders.query(KeyConditionExpression=Key("userId").eq(customer), ScanIndexForward=False, Limit=50, ConsistentRead=True).get("Items", [])


def _attempt(body: Any) -> str | None:
    """What an order is known by when the browser sends it again, not having heard that it was taken. Only a hash is kept."""
    attempt = body.get("attempt") if isinstance(body, dict) else None
    if attempt is None:
        return None
    if not isinstance(attempt, str) or not ATTEMPT.fullmatch(attempt):
        raise BadRequest("Send 'attempt' as 32 characters, 0 to 9 and a to f.")
    return hashlib.sha256(attempt.encode()).hexdigest()


def _unpaid(latest: list[dict[str, Any]]) -> int:
    """How many of a customer's orders hold pieces that nobody has paid for."""
    waits = [o for o in latest if o["status"] == "CONFIRMED" or (o["status"] == "PENDING_PAYMENT" and "holdUntil" in o)]
    return sum(1 for o in waits if not deposit_in(o))


def _guest(body: Any) -> str:
    """Who orders without an account, known by the phone number the parcel goes with."""
    shipping = body.get("shipping") if isinstance(body, dict) else None
    phone = check_address(shipping.get("address") if isinstance(shipping, dict) else None).get("phone")
    if phone is None:
        raise BadRequest("Without an account, the delivery address needs a 'phone'.")
    return guest.customer_of(phone)


def _resource():
    return boto3.resource("dynamodb")


def _lookup_products(product_ids: list[str]) -> dict[str, dict[str, Any]]:
    name = os.environ["PRODUCTS_TABLE"]
    result = _resource().batch_get_item(
        RequestItems={name: {"Keys": [{"id": pid} for pid in product_ids], "ConsistentRead": True}}
    )
    return {item["id"]: item for item in result["Responses"].get(name, [])}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    customer = guest.asking(event)
    route = event.get("routeKey", "")
    if customer is None and route not in ("POST /guest/orders", "POST /guest/orders/find"):
        return error(401, "Sign in first.")

    orders = _resource().Table(os.environ["ORDERS_TABLE"])
    method = event.get("requestContext", {}).get("http", {}).get("method")
    order_id = (event.get("pathParameters") or {}).get("orderId")
    try:
        if method == "GET" and order_id is not None:
            item = guest.read(orders, event, order_id)
            return response(200, guest.shown(event, item)) if item else error(404, "Order not found.")

        if method == "GET":
            page = orders.query(
                KeyConditionExpression=Key("userId").eq(customer),
                ScanIndexForward=False,
                Limit=50,
            )
            return response(200, {"orders": page.get("Items", [])})

        if method == "POST":
            body = parse_json_body(event)
            if route == "POST /guest/orders/find":
                item = guest.find(orders, body)
                return response(200, {"order": item}) if item else error(404, "Order not found.")
            platform_terms.need_open()
            now = datetime.now(UTC)
            terms = selling(now)
            unknown = route == "POST /guest/orders"
            if unknown:
                if not _offers(terms):
                    raise NeedsAccount
                customer = _guest(body)
            latest, attempt = _latest(orders, customer), _attempt(body)
            if attempt and (taken := next((o for o in latest if o.get("attempt") == attempt and o["status"] != "CANCELLED"), None)):
                return response(200, taken)
            if _unpaid(latest) >= hold_rules()["unpaidOrders"]:
                # Otherwise one account, or one phone number, could empty the shop without paying.
                return response(409, {"error": "Pay for your other orders first.", "code": "unpaid"})
            priced = build_order(body, _lookup_products, terms) | ({"guest": {"key": guest.new_key(customer)}} if unknown else {})
            uses: list[dict[str, Any]] = []
            if body.get("promo") is not None:
                priced, uses = promos.use(_resource(), priced | {"userId": customer}, body["promo"], body.get("offCents"), now)
            # An order can be saved before a way to pay is picked; one paid whole on
            # delivery is confirmed at once, any other waits for its payment.
            payment = choose_payment(body["payment"], priced, terms) if body.get("payment") is not None else None
            # Left out when the plan has just lost messages: an order is worth more than its updates.
            wanted = body.get("updates") if platform_terms.has("autoMessages") else None
            updates = check_updates(wanted, priced["shipping"]["address"]["country"]) if wanted is not None else None
            steps = ["PENDING_PAYMENT", "CONFIRMED"] if payment and "provider" not in payment and "first" not in payment else ["PENDING_PAYMENT"]
            order = {
                "userId": customer,
                "orderId": f"{now.strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex[:12]}",
                "status": steps[-1],
                "createdAt": now.isoformat(),
                "history": [{"status": s, "at": now.isoformat()} for s in steps],
                **priced,
                # Kept as promised too, like the days of the delivery.
                "returnTerms": return_terms(now),
                **({"payment": payment} if payment else {}),
                **({"updates": updates} if updates else {}),
                **({"attempt": attempt} if attempt else {}),
                **(new_hold(now) if steps[-1] == "PENDING_PAYMENT" else {}),
            }
            save = {"TableName": os.environ["ORDERS_TABLE"], "ConditionExpression": "attribute_not_exists(orderId)"}
            try:
                return response(201, take(_resource(), order, save, uses))
            except Unmet as exc:
                # Someone changed the code, or had its last use, a moment ago: say which.
                promos.use(_resource(), build_order(body, _lookup_products, terms) | {"userId": customer}, body["promo"], body.get("offCents"), datetime.now(UTC))
                raise promos.Refused("again") from exc

        return error(405, "Method not allowed.")
    except BadRequest as exc:
        return error(400, str(exc))
    except platform_terms.Suspended as exc:
        return response(409, {"error": str(exc), "code": exc.code})
    except NeedsAccount:
        return response(409, {"error": "This shop needs you to sign in first.", "code": "account"})
    except PriceChanged as exc:
        return response(409, {"error": str(exc), "code": "price", "products": exc.products})
    except DeliveryChanged:
        return response(409, {"error": "The shop changed its delivery meanwhile.", "code": "delivery"})
    except promos.Refused as exc:
        return promos.refusal(exc)
    except OutOfStock as exc:
        return response(409, {"error": str(exc), "code": "stock", "availability": exc.levels})
    except Exception:
        logger.exception("Unhandled error in orders handler")
        return error(500, "Something went wrong.")
