"""What each message about an order says, when it applies, and when an order is late.

The texts are in web/src/data/messages.json, the hours of each country in
utc-offsets.json and its days off in weekends.json, which the site uses too (web/src/lib/delivery.ts);
web/src/lib/delivery.cases.json holds the examples both are tested with.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import quote

from common import shop_name, shop_settings

LATE = "late"


@dataclass(frozen=True)
class Said:
    """One message, before it is filled in: a phone gets the whole text, WhatsApp the name of its template and the values."""

    name: str
    locale: str
    template: str
    values: dict[str, str]

    def text(self) -> str:
        return self.template.format(**self.values)


@cache
def _file(name: str) -> dict[str, Any]:
    return json.loads((Path(os.environ.get("SHARED_RULES", "/opt")) / name).read_text(encoding="utf-8"))


def events() -> dict[str, dict[str, Any]]:
    return _file("messages.json")["events"]


def event_for(status: str) -> str | None:
    """The message a new status brings; being late is about time, not status."""
    return next((name for name, event in events().items() if name != LATE and status in event["when"]), None)


def number(order: dict[str, Any]) -> str:
    """The order's number as shoppers see it (web/src/components/islands/orders-ui.tsx)."""
    return order["orderId"].split("-")[-1][:8].upper()


def locale_of(order: dict[str, Any]) -> str:
    offered = [locale["id"] for locale in shop_settings()["locales"]]
    return order["locale"] if order.get("locale") in offered else offered[0]


def values(order: dict[str, Any], *, by_hand: bool = False) -> dict[str, str]:
    """What a text is filled in with. Only a message sent by itself carries the key of an order without an account (guest.py)."""
    shop = shop_settings()
    link = f"{shop['url'].rstrip('/')}/{locale_of(order)}/account/order/?id={quote(order['orderId'])}"
    if "guest" in order:
        link += "&guest=1" if by_hand else f"#k={order['guest']['key']}"
    return {"shop": shop_name(), "order": number(order), "link": link}


def template(event: str, locale: str) -> str:
    """The text before it is filled in, with how to stop: what is sent by itself, and WhatsApp's template."""
    return f"{events()[event]['text'][locale]} {_file('messages.json')['stop'][locale]}"


def about_order(event: str, order: dict[str, Any]) -> Said:
    locale = locale_of(order)
    return Said(f"order_{event}", locale, template(event, locale), values(order))


def alert_kinds() -> list[str]:
    return list(_file("messages.json")["alerts"])


def alert_text(kind: str, locale: str) -> str:
    """What an alert somebody asked for says (alert_sender.py), before it is filled in."""
    return _file("messages.json")["alerts"][kind]["text"][locale]


def compose(event: str, order: dict[str, Any], *, by_hand: bool = False) -> str:
    locale = locale_of(order)
    return (events()[event]["text"][locale] if by_hand else template(event, locale)).format(**values(order, by_hand=by_hand))


def last_day(since: datetime, days: int, country: str) -> datetime:
    """The date that many working days later, by the days off of the country it goes to."""
    off, day = _file("weekends.json")["countries"].get(country, [6, 0]), since
    while days > 0:
        day += timedelta(days=1)
        if day.isoweekday() % 7 not in off:
            days -= 1
    return day


def compose_return(status: str, order: dict[str, Any]) -> str:
    """What to tell a customer whose return took this step, to send by hand."""
    return _file("messages.json")["returns"][status][locale_of(order)].format(**values(order, by_hand=True))


def local_clock(country: str) -> timezone:
    return timezone(timedelta(hours=_file("utc-offsets.json")["countries"].get(country, 0)))


def late_from(order: dict[str, Any]) -> datetime | None:
    """When an order still under way is late: the day after the last one promised, by the clock where it goes."""
    promised = (order.get("shipping") or {}).get("days")
    since = next((h["at"] for h in order.get("history", []) if h["status"] in events()["confirmed"]["when"]), None)
    if not promised or since is None:
        return None
    country = order["shipping"]["address"]["country"]
    local = local_clock(country)
    last = last_day(datetime.fromisoformat(since).astimezone(local), int(promised[1]), country)
    return datetime.combine(last.date() + timedelta(days=1), time(_file("messages.json")["lateHour"]), local)
