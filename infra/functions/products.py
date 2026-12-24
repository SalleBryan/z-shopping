"""Public, read-only product catalogue: GET /products and GET /products/{id}.

Categories are data (web/src/data/taxonomy.json, later staff-managed), so
this code only checks that filters are well-formed ids, never a fixed list.
"""

from __future__ import annotations

import os
import re
from typing import Any

import boto3

from common import error, logger, response

SLUG = re.compile(r"^[a-z0-9-]{1,80}$")
PUBLIC_FIELDS = ("id", "name", "brand", "category", "subcategory", "price_cents", "currency", "colors", "sizes", "description")

_table = None


def table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(os.environ["PRODUCTS_TABLE"])
    return _table


def public(item: dict[str, Any]) -> dict[str, Any]:
    return {k: item[k] for k in PUBLIC_FIELDS if k in item}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        product_id = (event.get("pathParameters") or {}).get("id")
        if product_id is not None:
            if not SLUG.match(product_id):
                return error(404, "Product not found.")
            item = table().get_item(Key={"id": product_id}).get("Item")
            return response(200, public(item)) if item and not item.get("hidden") else error(404, "Product not found.")

        query = event.get("queryStringParameters") or {}
        category, subcategory = query.get("category"), query.get("subcategory")
        for value in (category, subcategory):
            if value is not None and not SLUG.match(value):
                return error(400, "Filters must be lowercase ids like 'shoes' or 't-shirts-polos'.")

        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {}
        while True:  # The catalogue is small; a scan keeps this simple and cheap.
            page = table().scan(**kwargs)
            # What the staff hid is not on sale (catalogue.py).
            items.extend(i for i in page.get("Items", []) if not i.get("hidden"))
            if "LastEvaluatedKey" not in page:
                break
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        if category:
            items = [i for i in items if i.get("category") == category]
        if subcategory:
            items = [i for i in items if i.get("subcategory") == subcategory]
        items.sort(key=lambda i: i["id"])
        return response(200, {"products": [public(i) for i in items]})
    except Exception:
        logger.exception("Unhandled error in products handler")
        return error(500, "Something went wrong.")
