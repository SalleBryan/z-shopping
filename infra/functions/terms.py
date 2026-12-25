"""What the platform has settled with a shop: its plan, and whether it may take orders.

Kept in the Staff table under terms#<shop>, apart from the shop's team, so a
shop's functions can read it and nothing else there. Only the platform's own
people write it (console.py). It is read on every request that depends on it,
so a change counts at once. Without a record the shop is as it was set up: on
the plan of its shop.json, and open.
"""

from __future__ import annotations

import os
from typing import Any

import boto3

from common import shared_rules, shop_settings

# How the platform tells a shop's own stack that its terms changed, so it has its site built again (settings.py).
SOURCE, CHANGED = "platform.shops", "Terms changed"


class Suspended(Exception):
    """The platform stopped this shop from taking orders and payments. `code` tells the site why it was refused."""

    code = "suspended"

    def __init__(self) -> None:
        super().__init__("This shop takes no orders for now.")


def key(shop: str) -> dict[str, str]:
    return {"shop": f"terms#{shop}", "id": "terms"}


def read(table: str, shop: str) -> dict[str, Any]:
    return boto3.resource("dynamodb").Table(table).get_item(Key=key(shop), ConsistentRead=True).get("Item") or {}


def _mine() -> dict[str, Any]:
    table = os.environ.get("TERMS_TABLE")
    return read(table, os.environ["SHOP"]) if table else {}


def now() -> dict[str, Any]:
    """This shop's plan and whether it is suspended; never why, which is between the platform and its owner."""
    row = _mine()
    return {"plan": row.get("plan") or shop_settings()["plan"], "suspended": bool(row.get("suspended"))}


def suspended() -> bool:
    return bool(_mine().get("suspended"))


def has(feature: str) -> bool:
    """Whether the shop's plan has a feature, or it was given that one on its own (the same rule as web/src/lib/plan.ts)."""
    if feature in shop_settings().get("extras", []):
        return True
    rules = shared_rules("plans")
    order, plan = rules["plans"], now()["plan"]
    return plan in order and order.index(plan) >= order.index(rules["features"][feature])


def need_open() -> None:
    if suspended():
        raise Suspended
