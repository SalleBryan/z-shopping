"""Paying for an order.

POST /orders/{orderId}/payment   start (or start again), giving the provider's page
GET  /orders/{orderId}/payment   ask the provider how it went, and give the order
POST /payments/{provider}        the provider says something changed

An order becomes paid in one place, `settle`, and only on the provider's own
answer to a question this server asks. When only a part is paid first and the
courier collects the rest, that answer confirms it instead. What a notification says is never
believed: it is a reason to ask. To keep anyone from paying twice, a page is
used again while it lasts and no other opens once a payment is on its way; if
two pages are paid all the same, the second is logged as money to give back.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

import guest
import terms
from common import BadRequest, error, logger, parse_json_body, response
from holds import GRACE, longer
from orders import choose_payment
from settings import selling
from payment_providers import PROVIDERS, ProviderError, configured, provider

# A page about to close is not given again: there would be no time to pay on it.
TOO_LATE = timedelta(minutes=2)
MAX_ATTEMPTS = 20


def _table():
    return boto3.resource("dynamodb").Table(os.environ["ORDERS_TABLE"])


def save(table, order: dict[str, Any], changes: dict[str, Any], status: str | None = None) -> dict[str, Any]:
    """Change an unpaid order, moving it on when it has a new status. No other order changes."""
    now = datetime.now(UTC).isoformat()
    if status:
        changes = changes | {"status": status, "history": [*order.get("history", []), {"status": status, "at": now}]}
    # Paid, or to be paid on delivery: its pieces are no longer held for a limited time.
    dropped = ["hold", "holdUntil"] if status else []
    try:
        table.update_item(
            Key={"userId": order["userId"], "orderId": order["orderId"]},
            UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in changes) + (" REMOVE " + ", ".join(f"#{k}" for k in dropped) if dropped else ""),
            ConditionExpression="#status = :unpaid",
            ExpressionAttributeNames={f"#{k}": k for k in {*changes, *dropped, "status"}},
            ExpressionAttributeValues={f":{k}": v for k, v in changes.items()} | {":unpaid": "PENDING_PAYMENT"},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        # Someone else got there first (the notification and the shopper's return often race).
        return table.get_item(Key={"userId": order["userId"], "orderId": order["orderId"]}, ConsistentRead=True)["Item"]
    return {k: v for k, v in order.items() if k not in dropped} | changes


def _same_amount(state: Any, attempt: dict[str, Any]) -> bool:
    try:
        return state.currency == attempt["currency"] and Decimal(state.amount) == Decimal(attempt["amount"])
    except (InvalidOperation, TypeError):
        return False


def settle(table, order: dict[str, Any]) -> dict[str, Any]:
    """Ask about every payment still undecided and mark the order paid once one is."""
    payment = order.get("payment") or {}
    if order["status"] != "PENDING_PAYMENT" or not payment.get("attempts"):
        return order
    attempts, paid = [], None
    for attempt in payment["attempts"]:
        if attempt["state"] != "failed":
            state = provider(attempt["provider"]).state(attempt["id"])
            now = state.state
            if now == "paid" and not _same_amount(state, attempt):
                logger.error("Payment %s for order %s is not the amount asked for", attempt["id"], order["orderId"])
                now = "processing"
            elif now == "open" and datetime.now(UTC) - datetime.fromisoformat(attempt["at"]) > timedelta(hours=24):
                now = "failed"
            attempt = {k: v for k, v in attempt.items() if k != "reason"} | {"state": now}
            if state.reason:
                attempt["reason"] = state.reason
            if now == "paid":
                if paid:
                    logger.error("Order %s was paid twice: refund %s", order["orderId"], attempt["id"])
                paid = paid or attempt
        attempts.append(attempt)
    if attempts == payment["attempts"]:
        return order
    if paid:
        way = {k: paid[k] for k in ("method", "provider", "country", "currency", "amount") if k in paid}
        if "rest" in paid:
            # What a page was opened for counts, whatever was picked since.
            rest = {k: v for k, v in paid["rest"].items() if k != "cents"}
            return save(table, order, {"payment": rest | {"first": way | {"cents": paid["rest"]["cents"]}, "attempts": attempts}}, "CONFIRMED")
        return save(table, order, {"payment": way | {"attempts": attempts}}, "PAID")
    return save(table, order, {"payment": payment | {"attempts": attempts}})


def _return_url(event: dict[str, Any], order: dict[str, Any]) -> str:
    origins = os.environ["SITE_ORIGINS"].split(",")
    sent = (event.get("headers") or {}).get("origin")
    origin = sent if sent in origins else origins[0]
    locale = order.get("locale") or os.environ["DEFAULT_LOCALE"]
    # A guest's browser has the key; anywhere else the page asks for the phone number.
    return f"{origin}/{locale}/account/order/?id={order['orderId']}&paid=1{'&guest=1' if 'guest' in order else ''}"


def start(table, order: dict[str, Any], choice: Any, event: dict[str, Any]) -> dict[str, Any]:
    order = settle(table, order)
    if order["status"] != "PENDING_PAYMENT":
        return {"order": order}
    kept = order.get("payment") or {}
    attempts = kept.get("attempts", [])
    if any(a["state"] == "processing" for a in attempts):
        # Approved and on its way: another page now could charge twice.
        return {"order": order}
    if "cancelAsked" in order:
        # Its customer cancelled it: it waits for its open pages to close, not for another one.
        return {"order": order}

    way = choose_payment(choice if choice is not None else kept, order, selling(datetime.now(UTC)))
    # What is paid now: all of it, or the part before the courier collects the rest.
    now_due = {k: v for k, v in way["first"].items() if k != "cents"} if "first" in way else way
    if "provider" not in now_due:
        return {"order": save(table, order, {"payment": way | {"attempts": attempts}}, "CONFIRMED")}
    if "first" in way:
        now_due["rest"] = {k: v for k, v in way.items() if k != "first"} | {"cents": way["first"]["cents"]}

    fresh = [a for a in attempts if a["state"] == "open" and datetime.now(UTC) + TOO_LATE < datetime.fromisoformat(a["until"])]
    same = next((a for a in reversed(fresh) if all(a.get(k) == now_due.get(k) for k in ("method", "country", "amount", "currency", "rest"))), None)
    if same:
        return {"order": order, "url": same["url"]}
    if len(attempts) >= MAX_ATTEMPTS:
        raise BadRequest("Too many attempts to pay for this order.")

    company, now = provider(now_due["provider"]), datetime.now(UTC)
    page = company.start(order, now_due, _return_url(event, order))
    until = now + timedelta(minutes=company.page_minutes)
    attempt = now_due | {"id": page.id, "url": page.url, "at": now.isoformat(), "until": until.isoformat(), "state": "open"}
    # Which order a payment is for, so a notification can find it. Kept in the
    # orders table under a key no customer id can have.
    table.put_item(Item={"userId": f"payment#{now_due['provider']}#{page.id}", "orderId": order["orderId"], "customer": order["userId"], "attempt": attempt})
    # Its pieces are kept while the page can be paid on.
    order = save(table, order, {"payment": way | {"attempts": [*attempts, attempt]}} | longer(order, until + GRACE))
    return {"order": order, **({"url": page.url} if order["status"] == "PENDING_PAYMENT" else {})}


def _counted(order: dict[str, Any], payment_id: str) -> bool:
    attempts = (order.get("payment") or {}).get("attempts", [])
    return any(a["id"] == payment_id and a["state"] == "paid" for a in attempts)


def notified(table, name: str, notice: Any) -> dict[str, Any]:
    if name not in PROVIDERS or name not in configured():
        return error(404, "Not found.")
    payment_id = provider(name).id_in(notice)
    if isinstance(payment_id, str) and 0 < len(payment_id) <= 200:
        found = table.query(KeyConditionExpression=Key("userId").eq(f"payment#{name}#{payment_id}"), Limit=1)
        for link in found.get("Items", []):
            order = table.get_item(Key={"userId": link["customer"], "orderId": link["orderId"]}, ConsistentRead=True).get("Item")
            if order and order["status"] == "PENDING_PAYMENT":
                payment = order.get("payment") or link["attempt"]
                attempts = payment.get("attempts", [])
                if all(a["id"] != payment_id for a in attempts):
                    # Two pages opened at the same moment: only one was kept on the order.
                    order = order | {"payment": payment | {"attempts": [*attempts, link["attempt"]]}}
                settle(table, order)
            elif order and not _counted(order, payment_id) and provider(name).state(payment_id).state == "paid":
                logger.error("Order %s was already settled: refund %s", order["orderId"], payment_id)
    # The same answer whether or not the payment is ours.
    return response(200, {"received": True})


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    method = event.get("requestContext", {}).get("http", {}).get("method")
    params = event.get("pathParameters") or {}
    table = _table()
    try:
        if "provider" in params:
            return notified(table, params["provider"], parse_json_body(event)) if method == "POST" else error(405, "Method not allowed.")

        if guest.asking(event) is None:
            return error(401, "Sign in first.")
        order = guest.read(table, event, params.get("orderId", ""))
        if order is None:
            return error(404, "Order not found.")
        if method == "GET":
            return response(200, {"order": guest.shown(event, settle(table, order))})
        if method == "POST":
            body = parse_json_body(event) if event.get("body") else {}
            if order["status"] == "PENDING_PAYMENT":
                terms.need_open()
            answer = start(table, order, body.get("payment") if isinstance(body, dict) else None, event)
            return response(200, answer | {"order": guest.shown(event, answer["order"])})
        return error(405, "Method not allowed.")
    except BadRequest as exc:
        return error(400, str(exc))
    except terms.Suspended as exc:
        return response(409, {"error": str(exc), "code": exc.code})
    except ProviderError as exc:
        logger.warning("Payment provider: %s", exc)
        return error(502, "The payment service is not answering. Try again in a moment.")
    except Exception:
        logger.exception("Unhandled error in payments handler")
        return error(500, "Something went wrong.")
