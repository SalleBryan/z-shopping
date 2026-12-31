"""A customer cancels their own order: POST /orders/{orderId}/cancel.

`customerCancels` in web/src/data/admin.json says from which steps. One that
nobody paid for and nobody started packing is cancelled at once, and its pieces
go back on sale. While a payment page of it is still open somewhere, it waits
until that has closed: holds.py then cancels it, so nobody can pay for an order
that is gone. Money never moves by itself here, so for one that was paid, all
of it or a part, or that is packed already, the customer asks instead: that is
kept as `cancelAsked`, the shop sees it (admin.py), gives the money back and
cancels it. Until then the customer can change their mind.

web/src/lib/cancel.ts follows the same rules; web/src/lib/cancel.cases.json
holds the examples both are tested with.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime
from typing import Any

import boto3

import guest
from admin import money_in, rules, save, step
from common import BadRequest, error, logger, parse_json_body, response
from holds import still_open
from payment_providers import ProviderError
from payments import settle
from returns import NotAllowed
from stock import Changed, give_back

# The reason in admin.json that a customer's own word is.
ASKED = "asked"


def way(order: dict[str, Any], at: datetime) -> str | None:
    """How a customer can cancel an order: `now`, once its payment pages closed (`wait`), `ask` the shop, or not at all."""
    may, started = rules()["customerCancels"], any(line.get("packed") for line in order.get("held", []))
    if order["status"] in may["now"] and not money_in(order) and not started:
        attempts = (order.get("payment") or {}).get("attempts", [])
        # Approved and on its way: it may be paid in a moment.
        if any(a["state"] == "processing" for a in attempts):
            return None
        return "wait" if any(still_open(a, at) for a in attempts) else "now"
    return "ask" if order["status"] in may["ask"] else None


def cancel(resource: Any, order: dict[str, Any], now: datetime) -> None:
    """Cancel an order, or have the shop asked to."""
    how = way(order, now)
    if how is None:
        raise NotAllowed("This order can no longer be cancelled.")
    if how in ("ask", "wait"):
        if "cancelAsked" not in order:
            save(resource, _keep(order, "SET #asked = :now", {":now": now.isoformat()}))
        return
    dropped = tuple(k for k in ("hold", "holdUntil", "cancelAsked") if k in order)
    if not give_back(resource, order, step(order, "CANCELLED", now, sets={"cancelledBecause": ASKED}, removes=dropped)):
        raise Changed


def keep(resource: Any, order: dict[str, Any]) -> None:
    """The customer wants it after all."""
    if order["status"] == "CANCELLED":
        raise NotAllowed("This order is cancelled already.")
    if "cancelAsked" in order:
        save(resource, _keep(order, "REMOVE #asked", {}))


def _keep(order: dict[str, Any], change: str, values: dict[str, Any]) -> dict[str, Any]:
    return {
        "TableName": os.environ["ORDERS_TABLE"], "Key": {"userId": order["userId"], "orderId": order["orderId"]},
        "UpdateExpression": change, "ConditionExpression": "#status = :seen",
        "ExpressionAttributeNames": {"#asked": "cancelAsked", "#status": "status"}, "ExpressionAttributeValues": values | {":seen": order["status"]},
    }


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    if guest.asking(event) is None:
        return error(401, "Sign in first.")
    order_id = (event.get("pathParameters") or {}).get("orderId", "")
    resource, now = boto3.resource("dynamodb"), datetime.now(UTC)
    table = resource.Table(os.environ["ORDERS_TABLE"])
    try:
        body = parse_json_body(event)
        if not isinstance(body, dict) or not isinstance(body.get("cancel"), bool):
            raise BadRequest("Send 'cancel': true, or false to keep the order after all.")
        order = guest.read(table, event, order_id)
        # Its number and phone are known to others too, such as the courier.
        if order is None or guest.found_only(event, order):
            return error(404, "Order not found.")
        if body["cancel"]:
            # Never cancel what was just paid as if it was not: ask the provider first.
            cancel(resource, settle(table, order), now)
        else:
            keep(resource, order)
        return response(200, {"order": table.get_item(Key={"userId": order["userId"], "orderId": order_id}, ConsistentRead=True)["Item"]})
    except BadRequest as exc:
        return error(400, str(exc))
    except (NotAllowed, Changed):
        return response(409, {"error": "This order has moved on. Look at it again.", "code": "cancel"})
    except ProviderError as exc:
        logger.warning("Payment provider: %s", exc)
        return error(502, "The payment service is not answering. Try again in a moment.")
    except Exception:
        logger.exception("Unhandled error in cancel handler")
        return error(500, "Something went wrong.")
