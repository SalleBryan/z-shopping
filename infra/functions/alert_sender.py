"""Sends the alerts shoppers asked for (alerts.py), on a schedule.

Every few minutes it looks at the products somebody waits for: what is left of
them, and what they cost. Looking instead of being told means nothing that
changes a price or the stock has to know about alerts, and that a number typed
wrong and put right at once tells nobody anything.

An alert is erased, with its phone number, in the moment it is sent, so a second
run cannot send it again. Only when the message was refused is it put back.
"""

from __future__ import annotations

import os
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

import terms
from alert_rules import awake, cheap_enough, how_many, rules
from alerts import FEATURE, OPEN
from common import logger, shop_name, shop_settings
from message_channels import NotSent, channel
from message_rules import Said, alert_text
from stock import read_levels, read_offers, whole

BATCH = 100
ONE_SIZE = "one-size"


def _said(alert: dict[str, Any], product: dict[str, Any]) -> Said:
    shop, locale = shop_settings(), alert["locale"]

    def word(value: Any) -> str:
        return value if isinstance(value, str) else value.get(locale) or next(iter(value.values()))

    def money(cents: Any) -> str:
        return f"{whole(cents):,}".replace(",", " ") + f" {product.get('currency') or shop['currency']}"

    link = f"{shop['url'].rstrip('/')}/{locale}/products/{quote(product['id'])}/"
    values = {"shop": shop_name(), "product": word(product["name"])}
    if alert["kind"] == "back":
        color, size = alert["variant"].split("|")
        label = next((word(c["label"]) for c in product["colors"] if c["id"] == color), color)
        values |= {"variant": label if size == ONE_SIZE else f"{label}, {size}"}
        link += f"?color={quote(color)}&size={quote(size)}"
    else:
        values |= {"price": money(product["price_cents"]), "was": money(alert["price"])}
    return Said(f"alert_{alert['kind']}", locale, alert_text(alert["kind"], locale), values | {"link": link})


def _tell(table: Any, alert: dict[str, Any], product: dict[str, Any]) -> bool:
    try:
        table.delete_item(Key={"product": alert["product"], "id": alert["id"]}, ConditionExpression=Attr("key").eq(alert["key"]))
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        return False  # Stopped, or sent by another run.
    try:
        channel(alert["channel"]).send(alert["phone"], _said(alert, product))
        return True
    except Exception as exc:
        tries = int(alert["tries"]) + 1
        # A refusal never says the number (message_channels.py); of anything else only the kind is written down.
        logger.warning("Alert about %s, try %d: %s", alert["product"], tries, exc if isinstance(exc, NotSent) else type(exc).__name__)
        if tries < rules()["tries"]:
            table.put_item(Item=alert | {"tries": tries})
        return False


def _close(table: Any, marker: dict[str, Any]) -> None:
    """Nobody waits for this product any more; unless somebody has asked in between."""
    try:
        table.delete_item(Key={"product": OPEN, "id": marker["id"]}, ConditionExpression=Attr("token").eq(marker["token"]))
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def _due(alerts: list[dict[str, Any]], product: dict[str, Any], levels: dict[str, int], waves: dict[str, Any], now: datetime) -> list[dict[str, Any]]:
    """Whom to tell now, those who asked first before the others."""
    variants = {f"{c['id']}|{s}" for c in product["colors"] for s in product["sizes"]}
    if all(levels.get(v, 1) <= 0 for v in variants):
        return []
    found, waiting = [], defaultdict(list)
    for alert in sorted(alerts, key=lambda a: a["at"]):
        if not awake(alert["country"], now):
            continue
        if alert["kind"] == "price":
            if cheap_enough(int(alert["price"]), int(product["price_cents"])):
                found.append(alert)
        elif alert["variant"] in variants:
            waiting[alert["variant"]].append(alert)
    for variant, those in waiting.items():
        found += those[:how_many(levels.get(variant), len(those), int(waves.get(variant, {}).get("told", 0)))]
    return found


def _lately(waves: dict[str, Any], now: datetime) -> dict[str, Any]:
    since = (now - timedelta(hours=rules()["waveHours"])).isoformat()
    return {variant: wave for variant, wave in waves.items() if wave["at"] > since}


def _one(resource: Any, marker: dict[str, Any], levels: dict[str, int], offer: dict[str, Any] | None, most: int, now: datetime) -> int:
    """The alerts about one product; how many messages left."""
    table, product_id = resource.Table(os.environ["ALERTS_TABLE"]), marker["id"]
    alerts: list[dict[str, Any]] = []
    query: dict[str, Any] = {"KeyConditionExpression": Key("product").eq(product_id), "ConsistentRead": True}
    while True:
        page = table.query(**query)
        alerts += page["Items"]
        if "LastEvaluatedKey" not in page:
            break
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    if not alerts:
        _close(table, marker)
        return 0
    if offer is None or offer.get("hidden"):
        return 0  # Off sale: they go on waiting.
    product = resource.Table(os.environ["PRODUCTS_TABLE"]).get_item(Key={"id": product_id}).get("Item")
    if product is None:
        return 0
    waves, sent = _lately(marker.get("waves", {}), now), 0
    for alert in _due(alerts, product, levels, waves, now)[:most]:
        if not _tell(table, alert, product):
            continue
        sent += 1
        if alert["kind"] == "back":
            wave = waves.setdefault(alert["variant"], {"at": now.isoformat(), "told": 0})
            wave["told"] = int(wave["told"]) + 1
    if waves != marker.get("waves", {}):
        table.update_item(
            Key={"product": OPEN, "id": product_id}, UpdateExpression="SET #waves = :waves",
            ExpressionAttributeNames={"#waves": "waves"}, ExpressionAttributeValues={":waves": waves}, ConditionExpression="attribute_exists(product)",
        )
    return sent


def run(resource: Any, now: datetime) -> int:
    if not terms.has(FEATURE) or terms.suspended():
        return 0
    table, sent = resource.Table(os.environ["ALERTS_TABLE"]), 0
    query: dict[str, Any] = {"KeyConditionExpression": Key("product").eq(OPEN), "Limit": BATCH}
    while True:
        page = table.query(**query)
        markers = page["Items"]
        ids = [m["id"] for m in markers]
        levels, offers = (read_levels(resource, ids), read_offers(resource, ids)) if ids else ({}, {})
        for marker in markers:
            if sent >= rules()["perRun"]:
                return sent  # The others follow with the next run.
            try:
                sent += _one(resource, marker, levels.get(marker["id"], {}), offers.get(marker["id"]), rules()["perRun"] - sent, now)
            except Exception:
                logger.exception("Could not look at the alerts about %s", marker["id"])
        if "LastEvaluatedKey" not in page:
            return sent
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def handler(_event: Any, _context: Any) -> dict[str, int]:
    sent = run(boto3.resource("dynamodb"), datetime.now(UTC))
    logger.info("Alerts sent: %d", sent)
    return {"sent": sent}
