"""Sending pieces of an order back: until when, who pays, and how much comes back.

The shop's terms are its web/src/shops/<shop>/returns.json, or what it changed
them to since (settings.py); an order keeps those it was placed under. The law where the
shop is and where the order went (web/src/data/return-rights.json) can only
make them kinder. The site applies the same rules (web/src/lib/returns.ts);
web/src/lib/returns.cases.json holds the examples both are tested with.
"""

from __future__ import annotations

import json
import os
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from functools import cache
from pathlib import Path
from typing import Any

from common import shop_settings
from message_rules import last_day, local_clock
from payment_rules import cash_for, plain, wallet_for
from promo_rules import part


@cache
def _file(name: str, folder_env: str) -> dict[str, Any]:
    return json.loads((Path(os.environ.get(folder_env, "/opt")) / name).read_text(encoding="utf-8"))


def shop_terms() -> dict[str, Any]:
    return _file("returns.json", "SHOP_RULES")


def own_terms(order: dict[str, Any]) -> dict[str, Any]:
    """The shop's terms an order was placed under; orders from before they were kept have those of the shop's file."""
    kept = order.get("returnTerms")
    return kept | {"days": int(kept["days"]), "refundDays": int(kept["refundDays"])} if kept else shop_terms()


def note_length() -> int:
    return _file("return-steps.json", "SHARED_RULES")["noteLength"]


def reasons() -> dict[str, dict[str, Any]]:
    return {r["id"]: r for r in _file("return-steps.json", "SHARED_RULES")["reasons"]}


def steps() -> dict[str, dict[str, Any]]:
    return {s["id"]: s for s in _file("return-steps.json", "SHARED_RULES")["steps"]}


def _right(country: str) -> dict[str, Any] | None:
    rights = _file("return-rights.json", "SHARED_RULES")
    return rights["rules"].get(rights["countries"].get(country, ""))


def period_end(start: datetime, period: dict[str, Any], country: str) -> date:
    """The last day of a period that starts the day after `start`, by the clock of a country."""
    local = start.astimezone(local_clock(country))
    if period.get("working"):
        return last_day(local, period["days"], country).date()
    return local.date() + timedelta(days=period["days"])


def terms(country: str, start: datetime, own: dict[str, Any] | None = None, home: str | None = None) -> dict[str, Any]:
    """The terms for an order that goes to a country, counted from a moment."""
    own, home = own or shop_terms(), home or shop_settings()["country"]
    laws = [law for law in map(_right, dict.fromkeys((home, country))) if law]

    def end(period: dict[str, Any]) -> date:
        return period_end(start, period, country)

    return {
        "within": max([{"days": own["days"]}, *laws], key=end),
        "refund": min([{"days": own["refundDays"]}, *(law["refund"] for law in laws if "refund" in law)], key=end),
        "sendBack": "shop" if own["sendBack"] == "shop" or any(law["sendBack"] == "shop" for law in laws) else "customer",
        "delivery": any(law.get("delivery") for law in laws),
    }


def _when(history: list[dict[str, Any]], status: str) -> datetime | None:
    return next((datetime.fromisoformat(h["at"]) for h in reversed(history) if h["status"] == status), None)


def country_of(order: dict[str, Any]) -> str:
    return order["shipping"]["address"]["country"]


def ask_by(order: dict[str, Any]) -> date | None:
    """The last day to ask for a return; None while the order has not arrived."""
    delivered = _when(order.get("history", []), "DELIVERED") if order["status"] == "DELIVERED" else None
    if delivered is None:
        return None
    return period_end(delivered, terms(country_of(order), delivered, own_terms(order))["within"], country_of(order))


def is_open(order: dict[str, Any], now: datetime) -> bool:
    until = ask_by(order)
    return until is not None and now.astimezone(local_clock(country_of(order))).date() <= until


def refund_by(order: dict[str, Any], ret: dict[str, Any]) -> date | None:
    """The last day for the money to be given back, once the shop has the pieces."""
    received = _when(ret["history"], "RECEIVED") if ret["outcome"] == "refund" else None
    if received is None:
        return None
    return period_end(received, terms(country_of(order), received, own_terms(order))["refund"], country_of(order))


def standing(order: dict[str, Any]) -> list[dict[str, Any]]:
    """Returns that went through or still may; the pieces of the others can be asked for again."""
    return [r for r in order.get("returns", []) if steps()[r["status"]]["step"] >= 0]


def key_of(item: dict[str, Any]) -> tuple[str, str, str]:
    return item["productId"], item["color"], item["size"]


def left_to_return(order: dict[str, Any]) -> dict[tuple[str, str, str], int]:
    left: dict[tuple[str, str, str], int] = {}
    for line in order["items"]:
        left[key_of(line)] = left.get(key_of(line), 0) + int(line["quantity"])
    for item in (i for r in standing(order) for i in r["items"]):
        left[key_of(item)] -= int(item["quantity"])
    return left


def is_ours(item: dict[str, Any]) -> bool:
    return bool(reasons()[item["reason"]].get("ours"))


def _paid_for(order: dict[str, Any], refunds: list[dict[str, Any]], items: list[dict[str, Any]]) -> int:
    """What was paid for these pieces: their price, less their part of what a promo code took off."""
    bought: dict[tuple[str, str, str], list[int]] = {}
    for line in order["items"]:
        kept = bought.setdefault(key_of(line), [0, 0, 0])
        kept[0], kept[1], kept[2] = int(line["unitPriceCents"]), kept[1] + int(line["quantity"]), kept[2] + int(line.get("offCents", 0))
    gone: dict[tuple[str, str, str], int] = {}
    for item in (i for r in refunds for i in r["items"]):
        gone[key_of(item)] = gone.get(key_of(item), 0) + int(item["quantity"])
    cents = 0
    for item in items:
        key, n = key_of(item), int(item["quantity"])
        price, count, off = bought[key]
        cents += price * n - part(off, count, gone.get(key, 0), n)
        gone[key] = gone.get(key, 0) + n
    return cents


def refund_of(order: dict[str, Any], items: list[dict[str, Any]], now: datetime | None = None) -> dict[str, Any]:
    """What comes back for these pieces: in the shop's currency, and in the money the order was paid in.

    What a promo code took off is not given back: each piece comes back for what was paid for it.
    What delivery cost comes back too, once everything in the order has come
    back for its money, where the law says so or the shop is at fault for all of it.
    """
    refunds = [r for r in standing(order) if r["outcome"] == "refund"]
    back = [*(i for r in refunds for i in r["items"]), *items]
    everything = sum(int(i["quantity"]) for i in back) == sum(int(line["quantity"]) for line in order["items"])
    whole = everything and (terms(country_of(order), now or datetime.now(UTC))["delivery"] or all(map(is_ours, back)))
    cents = _paid_for(order, refunds, items) + (int(order.get("shippingCents", 0)) if whole else 0)
    return {"cents": cents} | _in_money_paid(order, cents, refunds)


def _in_money_paid(order: dict[str, Any], cents: int, refunds: list[dict[str, Any]]) -> dict[str, str]:
    """The same sum in the money the order was paid in: never more than was paid, and all that is left of it with the last pieces."""
    payment = order.get("payment")
    same = {"amount": plain(cents), "currency": order["currency"]}
    if not payment:
        return same
    way = None
    if payment["method"] == "mobile_money":
        way = wallet_for([payment["country"]], cents, order["currency"])
    elif payment["method"] == "cash":
        way = cash_for(country_of(order), cents, order["currency"])
    if way is None or way["currency"] != payment["currency"]:
        way = same
    paid = Decimal(payment["amount"])
    if "first" in payment:
        # Some was paid before; all of it comes back in the money of the place.
        first, whole = payment["first"], cash_for(country_of(order), int(order["totalCents"]), order["currency"])
        paid = paid + Decimal(first["amount"]) if first["currency"] == payment["currency"] or whole is None else Decimal(whole["amount"])
    left = paid - sum(Decimal(r["refund"]["amount"]) for r in refunds)
    last = int(order["totalCents"]) - sum(int(r["refund"]["cents"]) for r in refunds) <= cents
    places = max(-Decimal(a).as_tuple().exponent for a in (payment["amount"], way["amount"]))
    return {"amount": str(left.quantize(Decimal(1).scaleb(-places))) if last or Decimal(way["amount"]) > left else way["amount"], "currency": way["currency"]}
