"""Tells customers about their orders by themselves, when they asked for it (updates.py).

The orders table's stream starts `handler` for every change, so nothing that
changes an order has to know about messages. Each message is first written to
the Messages table, once per order and event, then sent from there: a change
seen twice sends one message, and one that could not be sent is tried again by
the same handler on a schedule. An order that is confirmed also gets its
"running late" message written, for the day after the last one promised; if it
has arrived by then, nothing is sent.

Numbers are read from the order at the last moment, so they are kept in one
place and stopping works at once.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import TypeDeserializer
from botocore.exceptions import ClientError

import terms
from common import logger
from message_channels import NotSent, channel
from message_rules import LATE, about_order, event_for, events, late_from

# The sparse index only holds messages still to be sent.
INDEX = "queue"
QUEUE = "open"
MAX_TRIES = 3
# Also how long a message being sent is left alone.
AGAIN = timedelta(minutes=15)
KEPT = timedelta(days=90)


def _plan(table: Any, order: dict[str, Any], event: str, due: datetime) -> dict[str, Any] | None:
    """Write a message to be sent then, unless this order already had it."""
    item = {
        "orderId": order["orderId"], "event": event, "customer": order["userId"], "queue": QUEUE,
        "dueAt": due.isoformat(), "tries": 0, "state": "planned", "expires": int((due + KEPT).timestamp()),
    }
    try:
        table.put_item(Item=item, ConditionExpression="attribute_not_exists(orderId)")
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        return None
    return item


def _claim(table: Any, item: dict[str, Any], now: datetime) -> int | None:
    """Take a message to send it now; None when another run has it."""
    try:
        taken = table.update_item(
            Key={"orderId": item["orderId"], "event": item["event"]},
            UpdateExpression="SET #tries = #tries + :one, #due = :later",
            ConditionExpression="#queue = :open AND #due = :due",
            ExpressionAttributeNames={"#tries": "tries", "#due": "dueAt", "#queue": "queue"},
            ExpressionAttributeValues={":one": 1, ":later": (now + AGAIN).isoformat(), ":open": QUEUE, ":due": item["dueAt"]},
            ReturnValues="UPDATED_NEW",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        return None
    return int(taken["Attributes"]["tries"])


def _close(table: Any, item: dict[str, Any], state: str, **more: str) -> str:
    changes = {"state": state} | more
    table.update_item(
        Key={"orderId": item["orderId"], "event": item["event"]},
        UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in changes) + " REMOVE #queue",
        ExpressionAttributeNames={f"#{k}": k for k in (*changes, "queue")},
        ExpressionAttributeValues={f":{k}": v for k, v in changes.items()},
    )
    return state


def deliver(resource: Any, item: dict[str, Any], now: datetime) -> str:
    """Send one message if it still makes sense: sent, skipped, failed, or waiting for another try."""
    messages, orders = resource.Table(os.environ["MESSAGES_TABLE"]), resource.Table(os.environ["ORDERS_TABLE"])
    tries = _claim(messages, item, now)
    if tries is None:
        return "waiting"
    order = orders.get_item(Key={"userId": item["customer"], "orderId": item["orderId"]}, ConsistentRead=True).get("Item")
    wanted = (order or {}).get("updates")
    if not order or not wanted or order["status"] not in events()[item["event"]]["when"] or not terms.has("autoMessages"):
        return _close(messages, item, "skipped")
    try:
        sent = channel(wanted["channel"]).send(wanted["phone"], about_order(item["event"], order))
    except NotSent as exc:
        logger.warning("Message %s for order %s, try %d: %s", item["event"], item["orderId"], tries, exc)
        return _close(messages, item, "failed") if tries >= MAX_TRIES else "waiting"
    return _close(messages, item, "sent", channel=wanted["channel"], carrierId=sent, sentAt=now.isoformat())


def changed(resource: Any, record: dict[str, Any], now: datetime) -> None:
    """One change from the orders table's stream."""
    read = TypeDeserializer().deserialize
    after, before = ({k: read(v) for k, v in record["dynamodb"].get(image, {}).items()} for image in ("NewImage", "OldImage"))
    status = after.get("status")
    # Links for payments and couriers share the table, and have no status.
    if status is None or status == before.get("status"):
        return
    # A step the shop took back is no news.
    if len(after.get("history", [])) < len(before.get("history", [])):
        return
    table, event = resource.Table(os.environ["MESSAGES_TABLE"]), event_for(status)
    if event == "confirmed":
        late = late_from(after)
        if late:
            # The queue is sorted as text, so every time in it is in UTC.
            _plan(table, after, LATE, late.astimezone(UTC))
    if event and after.get("updates"):
        item = _plan(table, after, event, now)
        if item:
            deliver(resource, item, now)


def due(resource: Any, now: datetime) -> dict[str, int]:
    """Send what is late, and what could not be sent before."""
    table, done = resource.Table(os.environ["MESSAGES_TABLE"]), {"sent": 0, "skipped": 0, "failed": 0, "waiting": 0}
    query: dict[str, Any] = {"IndexName": INDEX, "KeyConditionExpression": Key("queue").eq(QUEUE) & Key("dueAt").lte(now.isoformat())}
    while True:
        page = table.query(**query)
        for item in page["Items"]:
            try:
                done[deliver(resource, item, now)] += 1
            except Exception:
                logger.exception("Could not send %s for order %s", item["event"], item["orderId"])
                done["waiting"] += 1
        if "LastEvaluatedKey" not in page:
            return done
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def handler(event: Any, _context: Any) -> dict[str, int] | None:
    resource, now = boto3.resource("dynamodb"), datetime.now(UTC)
    if not isinstance(event, dict) or "Records" not in event:
        done = due(resource, now)
        logger.info("Messages: %s", done)
        return done
    for record in event["Records"]:
        # An error here gives the change back to the stream, which tries it
        # again; what was already written is not written or sent twice.
        changed(resource, record, now)
    return None
