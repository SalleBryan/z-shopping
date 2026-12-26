"""The shop's daily summary: GET /admin/summary.

What it sold on each of the last days and what that left it (summary_rules.py),
which products still need a cost, and the cash couriers have not brought back
yet (cash.py). Everything is worked out from the orders as they are now, so
nothing has to be closed at night. Only for whoever may see what the shop
earns, and only on a plan that has it.
"""

from __future__ import annotations

import os
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

import cash
import staff
import summary_rules
import terms
from common import error, logger, response, shop_settings
from message_rules import local_clock
from promo_rules import today

PERMISSION = "money.view"
# Every status of an order the shop once counted on. One that is not paid yet has none of this.
STATUSES = ("PAID", "CONFIRMED", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED")
FIELDS = ("orderId", "createdAt", "status", "history", "items", "returns")


def _all(ask: Any, **query: Any) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    while True:
        page = ask(**query)
        found += page["Items"]
        if "LastEvaluatedKey" not in page:
            return found
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _only(*names: str) -> dict[str, Any]:
    return {"ProjectionExpression": ", ".join(f"#{n}" for n in names), "ExpressionAttributeNames": {f"#{n}": n for n in names}}


def _orders(table: Any, since: datetime) -> list[dict[str, Any]]:
    return [
        order for status in STATUSES
        for order in _all(table.query, IndexName="status", KeyConditionExpression=Key("status").eq(status) & Key("createdAt").gte(since.astimezone(UTC).isoformat()), **_only(*FIELDS))
    ]


def summary(resource: Any, now: datetime) -> dict[str, Any]:
    table, country = resource.Table(os.environ["ORDERS_TABLE"]), shop_settings()["country"]
    day = today(country, now)
    since = datetime.combine(date.fromisoformat(day) - timedelta(days=summary_rules.rules()["days"] - 1), time(), local_clock(country))
    orders = _orders(table, since)
    costs = {p["id"]: p["costs"] for p in _all(resource.Table(os.environ["PRODUCTS_TABLE"]).scan, **_only("id", "costs")) if p.get("costs")}
    due = _all(table.query, KeyConditionExpression=Key("userId").eq(cash.SHELF))
    return {
        "today": day, "days": summary_rules.days_of(orders, costs, day, country), "uncosted": summary_rules.uncosted(orders, costs), "sold": summary_rules.sold(orders),
        "cash": sorted(map(cash.told, due), key=lambda row: row["since"]),
    }


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        now = datetime.now(UTC)
        staff.enter(event, os.environ["SHOP"], now).need(PERMISSION)
        if not terms.has(cash.FEATURE):
            raise staff.NotYours("The shop's plan does not have this.")
        return response(200, summary(boto3.resource("dynamodb"), now))
    except staff.NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except Exception:
        logger.exception("Unhandled error in summary handler")
        return error(500, "Something went wrong.")
