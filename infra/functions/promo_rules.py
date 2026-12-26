"""What a promo code takes off an order, and when it can be used.

The limits are in web/src/data/promos.json, which the site uses too
(web/src/lib/promos.ts); web/src/lib/promos.cases.json holds the examples both
are tested with. Amounts are in cents, and what a code takes off is always in
whole units of the shop's currency, since some have no smaller coins.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import datetime
from itertools import accumulate
from typing import Any

from common import shared_rules
from message_rules import local_clock

CODE = re.compile(r"^[A-Z0-9]+$")


def rules() -> dict[str, Any]:
    return shared_rules("promos")


def clean(typed: Any) -> str | None:
    """A code as it is kept, however it was typed: capitals and digits, without accents, spaces or dashes."""
    if not isinstance(typed, str) or len(typed) > 60:
        return None
    plain = "".join(c for c in unicodedata.normalize("NFD", typed) if not unicodedata.combining(c))
    code = re.sub(r"[\s_-]", "", plain).upper()
    return code if CODE.match(code) and rules()["code"]["min"] <= len(code) <= rules()["code"]["max"] else None


def worth(promo: dict[str, Any], items: int, delivery: int) -> int:
    """What it takes off pieces that cost `items` with this delivery."""
    if promo["gives"] == "delivery":
        return delivery
    value = int(promo["value"])
    off = (items * value + 5000) // 10000 * 100 if promo["gives"] == "percent" else value
    return min(off, items * rules()["mostOff"] // 10000 * 100)


def shares(totals: list[int], off: int) -> list[int]:
    """Which part of it belongs to each line of the order, so that each can be given back for what was paid."""
    upto = [off * done // sum(totals) // 100 * 100 for done in accumulate(totals)] if off else [0] * len(totals)
    return [now - before for before, now in zip([0, *upto], upto, strict=False)]


def part(off: int, of: int, gone: int, back: int) -> int:
    """How much of a line's discount goes with `back` of its pieces, when `gone` of them went back before."""
    return off * (gone + back) // of // 100 * 100 - off * gone // of // 100 * 100


def today(country: str, now: datetime) -> str:
    """The day it is where the shop is: codes start and end with its days."""
    return now.astimezone(local_clock(country)).date().isoformat()


def over(promo: dict[str, Any], day: str) -> str | None:
    """Why a code can no longer be used, if so."""
    if promo.get("stopped"):
        return "stopped"
    if promo.get("ends") and promo["ends"] < day:
        return "ended"
    return "used" if promo.get("most") and int(promo.get("used", 0)) >= int(promo["most"]) else None


def state(promo: dict[str, Any], day: str) -> str:
    return "over" if over(promo, day) else "soon" if promo.get("starts") and promo["starts"] > day else "on"
