"""What a shop sold on each day, and what that left it.

The limits are in web/src/data/summary.json, which the site uses too
(web/src/lib/summary.ts); web/src/lib/summary.cases.json holds the examples
both are tested with. Amounts are in cents of the shop's currency.

An order counts on the day it was placed, by the shop's clock, once it is
confirmed or paid. If it is cancelled later, or pieces come back for their
money, that day is put right: it never says more than the shop kept.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

from common import shared_rules
from message_rules import local_clock
from promo_rules import part


def rules() -> dict[str, Any]:
    return shared_rules("summary")


def day_of(at: str, country: str) -> str:
    return datetime.fromisoformat(at).astimezone(local_clock(country)).date().isoformat()


def cost_at(costs: list[dict[str, Any]], at: str) -> int | None:
    """What a piece cost the shop when it was ordered: the last cost set by then, or the first one ever for orders before it."""
    if not costs:
        return None
    known = sorted(costs, key=lambda c: datetime.fromisoformat(c["from"]))
    then = datetime.fromisoformat(at)
    return int(([c for c in known if datetime.fromisoformat(c["from"]) <= then] or known[:1])[-1]["cents"])


def firm(order: dict[str, Any]) -> bool:
    """Whether the shop ever counted on this order: it was confirmed or paid."""
    return any(h["status"] in ("PAID", "CONFIRMED") for h in order.get("history", []))


def kept_lines(order: dict[str, Any]) -> list[dict[str, Any]]:
    """Each piece of an order that did not come back for its money: how many, and what they brought after discounts."""
    gone: dict[tuple[str, str, str], int] = {}
    for item in (i for r in order.get("returns", []) if r["status"] == "REFUNDED" for i in r["items"]):
        key = (item["productId"], item["color"], item["size"])
        gone[key] = gone.get(key, 0) + int(item["quantity"])
    lines = []
    for line in order["items"]:
        key, bought, off = (line["productId"], line["color"], line["size"]), int(line["quantity"]), int(line.get("offCents", 0))
        back = min(bought, gone.get(key, 0))
        gone[key] = gone.get(key, 0) - back
        if left := bought - back:
            lines.append({"id": line["productId"], "name": line["name"], "pieces": left, "sales": int(line["unitPriceCents"]) * left - (off - part(off, bought, 0, back))})
    return lines


def days_of(orders: list[dict[str, Any]], costs: dict[str, list[dict[str, Any]]], today: str, country: str) -> list[dict[str, Any]]:
    """Each day from the first one with an order until today, as far back as the page looks."""
    first = (date.fromisoformat(today) - timedelta(days=rules()["days"] - 1)).isoformat()
    by_day: dict[str, list[dict[str, Any]]] = {}
    for order in orders:
        if firm(order) and first <= (day := day_of(order["createdAt"], country)) <= today:
            by_day.setdefault(day, []).append(order)
    if not by_day:
        return []
    start = date.fromisoformat(min(by_day))
    every = [(start + timedelta(days=n)).isoformat() for n in range((date.fromisoformat(today) - start).days + 1)]
    return [_day(day, by_day.get(day, []), costs) for day in every]


def _day(day: str, orders: list[dict[str, Any]], costs: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    sums = {"orders": 0, "cancelled": 0, "pieces": 0, "sales": 0, "costed": 0, "cost": 0}
    products: dict[str, dict[str, Any]] = {}
    for order in orders:
        if order["status"] == "CANCELLED":
            sums["cancelled"] += 1
            continue
        sums["orders"] += 1
        for line in kept_lines(order):
            sums["pieces"] += line["pieces"]
            sums["sales"] += line["sales"]
            cost = cost_at(costs.get(line["id"], []), order["createdAt"])
            if cost is not None:
                sums["costed"] += line["sales"]
                sums["cost"] += cost * line["pieces"]
            found = products.setdefault(line["id"], {"id": line["id"], "name": line["name"], "pieces": 0, "sales": 0})
            found["pieces"] += line["pieces"]
            found["sales"] += line["sales"]
    best = sorted(products.values(), key=lambda p: (-p["pieces"], -p["sales"], p["id"]))[: rules()["best"]]
    return {"day": day, **sums, "best": best}


def sold(orders: list[dict[str, Any]]) -> dict[str, int]:
    """How many pieces of each product were sold, to know what to order again first."""
    found: dict[str, int] = {}
    for line in (line for o in orders if firm(o) and o["status"] != "CANCELLED" for line in kept_lines(o)):
        found[line["id"]] = found.get(line["id"], 0) + line["pieces"]
    return found


def uncosted(orders: list[dict[str, Any]], costs: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """The products sold without a known cost, those that brought the most first."""
    found: dict[str, dict[str, Any]] = {}
    for order in orders:
        if not firm(order) or order["status"] == "CANCELLED":
            continue
        for line in kept_lines(order):
            if not costs.get(line["id"]):
                row = found.setdefault(line["id"], {"id": line["id"], "name": line["name"], "sales": 0})
                row["sales"] += line["sales"]
    return sorted(found.values(), key=lambda p: (-p["sales"], p["id"]))[: rules()["uncosted"]]
