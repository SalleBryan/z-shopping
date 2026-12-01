"""Signed-in customers' orders: POST /orders and GET /orders.

Prices always come from the products table. Whatever price the browser
shows or sends is ignored, so a customer cannot change what they pay.
"""

from __future__ import annotations

import os
import re
import uuid
from datetime import UTC, datetime
from typing import Any, Protocol

import boto3
from boto3.dynamodb.conditions import Key

from common import BadRequest, error, logger, parse_json_body, response, user_id

PRODUCT_ID = re.compile(r"^[a-z0-9-]{1,80}$")
MAX_LINES = 20
MAX_QUANTITY = 10


class ProductLookup(Protocol):
    def __call__(self, product_ids: list[str]) -> dict[str, dict[str, Any]]: ...


def build_order(body: Any, lookup: ProductLookup) -> dict[str, Any]:
    """Validate the requested lines and price them from the catalogue."""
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
        if not isinstance(product_id, str) or not PRODUCT_ID.match(product_id):
            raise BadRequest("Each item needs a valid productId.")
        if not isinstance(size, str) or not isinstance(color, str):
            raise BadRequest("Each item needs a size and a colour.")
        # bool is a subclass of int, so rule it out explicitly.
        if isinstance(quantity, bool) or not isinstance(quantity, int) or not 1 <= quantity <= MAX_QUANTITY:
            raise BadRequest(f"Quantity must be a whole number from 1 to {MAX_QUANTITY}.")
        requested.append((product_id, size, color, quantity))

    products = lookup(sorted({r[0] for r in requested}))
    lines, total, currencies = [], 0, set()
    for product_id, size, color, quantity in requested:
        product = products.get(product_id)
        if product is None:
            raise BadRequest(f"Unknown product: {product_id}.")
        if size not in product.get("sizes", []):
            raise BadRequest(f"{product['name']} is not available in size {size}.")
        if color not in {c["name"] for c in product.get("colors", [])}:
            raise BadRequest(f"{product['name']} is not available in {color}.")
        unit = int(product["price_cents"])
        currencies.add(product["currency"])
        total += unit * quantity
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
    return {"items": lines, "totalCents": total, "currency": currencies.pop()}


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
    try:
        if method == "GET":
            page = orders.query(
                KeyConditionExpression=Key("userId").eq(customer),
                ScanIndexForward=False,
                Limit=50,
            )
            return response(200, {"orders": page.get("Items", [])})

        if method == "POST":
            priced = build_order(parse_json_body(event), _lookup_products)
            now = datetime.now(UTC)
            order = {
                "userId": customer,
                # Sortable by time, unique by the random suffix.
                "orderId": f"{now.strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex[:12]}",
                "status": "PENDING_PAYMENT",
                "createdAt": now.isoformat(),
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
