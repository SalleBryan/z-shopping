"""Signed-in customers' orders: POST /orders, GET /orders and GET /orders/{orderId}.

Prices always come from the products table and delivery prices from the
shop's delivery methods (web/src/data/shipping.json, passed in by the stack).
Whatever price the browser shows or sends is ignored, so a customer cannot
change what they pay.
"""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import UTC, datetime
from typing import Any, Protocol

import boto3
from boto3.dynamodb.conditions import Key

from common import BadRequest, error, logger, parse_json_body, response, user_id

SLUG = re.compile(r"^[a-z0-9-]{1,80}$")
SIZE = re.compile(r"^[A-Za-z0-9-]{1,20}$")
ORDER_ID = re.compile(r"^[0-9]{8}T[0-9]{6}-[0-9a-f]{12}$")
COUNTRY = re.compile(r"^[A-Z]{2}$")
MAX_LINES = 20
MAX_QUANTITY = 10
ADDRESS_REQUIRED = ("name", "line1", "city", "postalCode", "country")
ADDRESS_OPTIONAL = ("line2", "phone")
MAX_FIELD = 200


class ProductLookup(Protocol):
    def __call__(self, product_ids: list[str]) -> dict[str, dict[str, Any]]: ...


def delivery_config() -> tuple[dict[str, dict[str, Any]], set[str]]:
    """Delivery methods by id and the countries the shop ships to, from the stack's environment."""
    methods = {m["id"]: m for m in json.loads(os.environ.get("SHIPPING_METHODS", "[]"))}
    countries = set(json.loads(os.environ.get("SHIP_TO_COUNTRIES", "[]")))
    return methods, countries


def _colour_ids(product: dict[str, Any]) -> set[str]:
    # Colours carry an id; older rows used the name as the key.
    return {c.get("id") or c.get("name") for c in product.get("colors", [])}


def _address(raw: Any, countries: set[str]) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise BadRequest("Send a delivery address.")
    address: dict[str, str] = {}
    for key in ADDRESS_REQUIRED + ADDRESS_OPTIONAL:
        value = raw.get(key)
        if value is None or value == "":
            if key in ADDRESS_REQUIRED:
                raise BadRequest(f"The delivery address needs '{key}'.")
            continue
        if not isinstance(value, str) or len(value.strip()) == 0 or len(value) > MAX_FIELD:
            raise BadRequest(f"Address field '{key}' is not valid.")
        address[key] = value.strip()
    if not COUNTRY.match(address["country"]) or (countries and address["country"] not in countries):
        raise BadRequest("We do not deliver to that country yet.")
    return address


def build_order(
    body: Any,
    lookup: ProductLookup,
    methods: dict[str, dict[str, Any]],
    countries: set[str] | frozenset[str] = frozenset(),
) -> dict[str, Any]:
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
    method = methods.get(shipping.get("method")) if isinstance(shipping.get("method"), str) else None
    if method is None:
        raise BadRequest("Choose one of the delivery methods.")
    address = _address(shipping.get("address"), set(countries))

    products = lookup(sorted({r[0] for r in requested}))
    lines, items_cents, currencies = [], 0, set()
    for product_id, size, color, quantity in requested:
        product = products.get(product_id)
        if product is None:
            raise BadRequest(f"Unknown product: {product_id}.")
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
    free_over = method.get("freeOver")
    shipping_cents = 0 if free_over is not None and items_cents >= free_over * 100 else int(round(method["price"] * 100))
    locale = body.get("locale")
    return {
        "items": lines,
        "itemsCents": items_cents,
        "shippingCents": shipping_cents,
        "totalCents": items_cents + shipping_cents,
        "currency": currencies.pop(),
        "shipping": {"method": method["id"], "address": address},
        **({"locale": locale} if isinstance(locale, str) and SLUG.match(locale) else {}),
    }


def _resource():
    return boto3.resource("dynamodb")


def _lookup_products(product_ids: list[str]) -> dict[str, dict[str, Any]]:
    name = os.environ["PRODUCTS_TABLE"]
    result = _resource().batch_get_item(
        RequestItems={name: {"Keys": [{"id": pid} for pid in product_ids], "ConsistentRead": True}}
    )
    return {item["id"]: item for item in result["Responses"].get(name, [])}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    customer = user_id(event)
    if customer is None:  # API Gateway should already have rejected this.
        return error(401, "Sign in first.")

    orders = _resource().Table(os.environ["ORDERS_TABLE"])
    method = event.get("requestContext", {}).get("http", {}).get("method")
    order_id = (event.get("pathParameters") or {}).get("orderId")
    try:
        if method == "GET" and order_id is not None:
            # The key includes the caller's id, so nobody can read another customer's order.
            item = orders.get_item(Key={"userId": customer, "orderId": order_id}).get("Item") if ORDER_ID.match(order_id) else None
            return response(200, item) if item else error(404, "Order not found.")

        if method == "GET":
            page = orders.query(
                KeyConditionExpression=Key("userId").eq(customer),
                ScanIndexForward=False,
                Limit=50,
            )
            return response(200, {"orders": page.get("Items", [])})

        if method == "POST":
            methods, countries = delivery_config()
            priced = build_order(parse_json_body(event), _lookup_products, methods, countries)
            now = datetime.now(UTC)
            order = {
                "userId": customer,
                # Sortable by time, unique by the random suffix.
                "orderId": f"{now.strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex[:12]}",
                "status": "PENDING_PAYMENT",
                "createdAt": now.isoformat(),
                "history": [{"status": "PENDING_PAYMENT", "at": now.isoformat()}],
                **priced,
            }
            orders.put_item(Item=order, ConditionExpression="attribute_not_exists(orderId)")
            return response(201, order)

        return error(405, "Method not allowed.")
    except BadRequest as exc:
        return error(400, str(exc))
    except Exception:
        logger.exception("Unhandled error in orders handler")
        return error(500, "Something went wrong.")
