"""Bringing shops to a newer version of the platform: which versions there are, and how far each shop is.

A version is an entry of web/src/data/releases.json, newest first, and the code
as it was when that entry reached the main branch. What is merged after it waits
for the next entry. A site says which version it was built from
(web/src/pages/shop-status.json.ts), so a shop has a version once its site says so.

One row for each shop, in the Staff table under all#updates, holds the last
version it was asked to take. scripts/set_up_shop.py does the work and writes
down how far it is.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

from common import shared_rules
from new_shop import ASKED, DONE, FAILED, WORKING

# Under this key of the Staff table. No shop can be called that.
ALL = "all#updates"
# What the platform says when a shop is to be updated (z_shopping/platform_stack.py listens).
ASKED_FOR = "Update asked for"
# It had not begun when another shop's update to the same version stopped, so it was left as it was.
HELD = "held"
ID = re.compile(r"\d{4}-\d{2}-\d{2}(\.[1-9]\d?)?")


def releases() -> list[dict[str, Any]]:
    return shared_rules("releases")["releases"]


def newest() -> str:
    return releases()[0]["id"]


def known(version: str) -> bool:
    return any(r["id"] == version for r in releases())


def rows(table: str) -> dict[str, dict[str, Any]]:
    """The last update of every shop that had one, by its id."""
    asked, found = {"KeyConditionExpression": Key("shop").eq(ALL), "ConsistentRead": True}, []
    while True:
        page = boto3.resource("dynamodb").Table(table).query(**asked)
        found += page["Items"]
        if not (last := page.get("LastEvaluatedKey")):
            return {r["id"]: r for r in found}
        asked["ExclusiveStartKey"] = last


def row(table: str, shop: str) -> dict[str, Any] | None:
    return boto3.resource("dynamodb").Table(table).get_item(Key={"shop": ALL, "id": shop}, ConsistentRead=True).get("Item")


def note(table: str, shop: str, state: str, now: datetime, to: str) -> None:
    """How far it is now. One that was asked for from a computer has no row before this."""
    boto3.resource("dynamodb").Table(table).update_item(
        Key={"shop": ALL, "id": shop},
        UpdateExpression="SET #state = :state, #at = :at, #to = :to, #asked = if_not_exists(#asked, :at)",
        ExpressionAttributeNames={"#state": "state", "#at": "at", "#to": "to", "#asked": "asked"},
        ExpressionAttributeValues={":state": state, ":at": now.isoformat(), ":to": to},
    )


def stopped_since(table: str, mine: dict[str, Any]) -> str:
    """Another shop whose update to the same version stopped after this one was asked for, if there is one."""
    return next((r["id"] for r in rows(table).values() if r["id"] != mine["id"] and r["to"] == mine["to"] and r["state"] == FAILED and r["at"] > mine["asked"]), "")


def told(mine: dict[str, Any] | None, version: str, stuck_minutes: int, now: datetime) -> dict[str, Any]:
    """What the page needs to know of it: an update that is not finished, or the version from before one that is."""
    if mine is None:
        return {}
    order = [r["id"] for r in releases()]
    # Only ever back to an older one.
    back = {"before": mine["from"]} if mine.get("from") in order and mine["to"] in order and order.index(mine["from"]) > order.index(mine["to"]) else {}
    # After an update that stopped, its site may say this all along while its backend is still being put back.
    if version == mine["to"] and mine["state"] == DONE:
        return back
    late = now - datetime.fromisoformat(mine["at"]) > timedelta(minutes=stuck_minutes)
    state = mine["state"]
    if state == FAILED or (late and state in (ASKED, WORKING, DONE)):
        state = "stuck"
    return {"update": {"to": mine["to"], "state": state, "at": mine["at"]}} | back


def under_way(facts: dict[str, Any]) -> bool:
    return facts.get("update", {}).get("state") in (ASKED, WORKING, DONE)
