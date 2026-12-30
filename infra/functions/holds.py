"""How long an unpaid order keeps its pieces, and what happens after.

An order that waits for an online payment holds its pieces for the shop's
`holds.minutes` (shop.json). Opening a payment page keeps them at least until
that page has closed. A schedule runs `handler` every few minutes: it asks the
provider one last time about each order whose time is up, then cancels the
unpaid ones and puts their pieces back on sale. An order whose payment is still
being decided keeps them. One its customer cancelled while a payment page was
open (cancel.py) goes the same way. Orders paid on delivery, and all orders while no
payment provider is on, have no time limit.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

from common import logger, shop_settings
from payment_providers import ProviderError, configured
from stock import give_back

# The sparse index only holds orders that still have a time limit.
INDEX = "holds"
OPEN = "open"
# Time for a payment made in a page's last seconds to be known.
GRACE = timedelta(minutes=3)
WAIT_MORE = timedelta(minutes=15)


def rules() -> dict[str, int]:
    return shop_settings()["holds"]


def new_hold(now: datetime) -> dict[str, str]:
    """What an order waiting for an online payment is saved with."""
    if not configured():
        return {}
    return {"hold": OPEN, "holdUntil": (now + timedelta(minutes=rules()["minutes"])).isoformat()}


def longer(order: dict[str, Any], until: datetime) -> dict[str, str]:
    """The change that keeps an order's pieces at least until then, if it has a time limit."""
    if "holdUntil" not in order or datetime.fromisoformat(order["holdUntil"]) >= until:
        return {}
    return {"holdUntil": until.isoformat()}


def still_open(attempt: dict[str, Any], now: datetime) -> bool:
    """Whether someone can still pay on the page of this attempt, or just did."""
    return attempt["state"] == "open" and now < datetime.fromisoformat(attempt["until"]) + GRACE


def _cancel(resource: Any, order: dict[str, Any], now: datetime) -> bool:
    history = [*order.get("history", []), {"status": "CANCELLED", "at": now.isoformat()}]
    return give_back(resource, order, {
        "TableName": os.environ["ORDERS_TABLE"],
        "Key": {"userId": order["userId"], "orderId": order["orderId"]},
        "UpdateExpression": "SET #status = :cancelled, #history = :history, #why = :unpaid REMOVE #hold, #until",
        # Not if it was paid, or given more time, since it was read.
        "ConditionExpression": "#status = :waiting AND #until = :until",
        "ExpressionAttributeNames": {"#status": "status", "#history": "history", "#why": "cancelledBecause", "#hold": "hold", "#until": "holdUntil"},
        "ExpressionAttributeValues": {
            ":cancelled": "CANCELLED", ":history": history, ":unpaid": "asked" if "cancelAsked" in order else "unpaid", ":waiting": "PENDING_PAYMENT", ":until": order["holdUntil"],
        },
    })


def release(resource: Any, order: dict[str, Any], now: datetime) -> str:
    """What became of an order whose time is up: paid, waiting or cancelled."""
    from payments import save, settle  # payments.py uses this module too.

    table = resource.Table(os.environ["ORDERS_TABLE"])
    order = settle(table, order)
    if order["status"] != "PENDING_PAYMENT":
        return "paid"
    attempts = (order.get("payment") or {}).get("attempts", [])
    if any(a["state"] == "processing" or still_open(a, now) for a in attempts):
        save(table, order, {"holdUntil": (now + WAIT_MORE).isoformat()})
        return "waiting"
    return "cancelled" if _cancel(resource, order, now) else "waiting"


def handler(_event: Any, _context: Any) -> dict[str, int]:
    resource = boto3.resource("dynamodb")
    table, now = resource.Table(os.environ["ORDERS_TABLE"]), datetime.now(UTC)
    done = {"paid": 0, "waiting": 0, "cancelled": 0, "failed": 0}
    query: dict[str, Any] = {
        "IndexName": INDEX,
        "KeyConditionExpression": Key("hold").eq(OPEN) & Key("holdUntil").lt(now.isoformat()),
    }
    while True:
        page = table.query(**query)
        for key in page.get("Items", []):
            try:
                # The index can be a moment behind; the order itself is not.
                order = table.get_item(Key={"userId": key["userId"], "orderId": key["orderId"]}, ConsistentRead=True).get("Item")
                if order and order["status"] == "PENDING_PAYMENT" and order.get("holdUntil", "~") < now.isoformat():
                    done[release(resource, order, now)] += 1
            except ProviderError as exc:
                # Never cancel what may have been paid: the next run asks again.
                logger.warning("Order %s keeps its pieces: %s", key["orderId"], exc)
                done["failed"] += 1
            except Exception:
                logger.exception("Could not release order %s", key["orderId"])
                done["failed"] += 1
        if "LastEvaluatedKey" not in page:
            break
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    logger.info("Holds: %s", done)
    return done
