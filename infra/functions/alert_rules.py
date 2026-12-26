"""When somebody who asked to be told about a product is told.

The numbers are in web/src/data/alerts.json, which the site uses too
(web/src/lib/alerts.ts); web/src/lib/alerts.cases.json holds the examples both
are tested with.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from common import shared_rules
from message_rules import local_clock


def rules() -> dict[str, Any]:
    return shared_rules("alerts")


def cheap_enough(asked: int, now: int) -> bool:
    """Whether a price is far enough below the one they saw, both in cents."""
    return now * 100 <= asked * (100 - rules()["leastDrop"])


def how_many(left: int | None, asked: int, told: int) -> int:
    """How many more people are told that something is back, when `told` were a short while ago. No `left`: it is not counted, so there is enough."""
    return asked if left is None else max(0, min(asked, left * rules()["perPiece"] - told))


def awake(country: str, now: datetime) -> bool:
    start, end = rules()["hours"]
    return start <= now.astimezone(local_clock(country)).hour < end
