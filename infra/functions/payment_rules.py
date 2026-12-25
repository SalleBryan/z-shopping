"""How an order can be paid: which ways, by country and delivery area, and what each one charges.

The shop's ways to pay are its web/src/shops/<shop>/payments.json, with what it
changed since (settings.py). Mobile
money countries and the official currency parities are shared by every shop
(web/src/data/wallets.json and markets.json). The stack ships all of them as
layers, and the site applies the same rules (web/src/lib/payments.ts);
web/src/lib/payments.cases.json holds the examples both are tested with.
"""

from __future__ import annotations

import json
import os
from decimal import ROUND_HALF_UP, Decimal
from functools import cache
from pathlib import Path
from typing import Any

from common import BadRequest


@cache
def _file(name: str, folder_env: str) -> dict[str, Any]:
    return json.loads((Path(os.environ.get(folder_env, "/opt")) / name).read_text(encoding="utf-8"))


def wallets() -> dict[str, dict[str, Any]]:
    return _file("wallets.json", "SHARED_RULES")["countries"]


def countries() -> list[str]:
    """Every country there is, by its code."""
    return list(_file("wallets.json", "SHARED_RULES")["currencies"])


def _parities() -> dict[str, float]:
    return _file("markets.json", "SHARED_RULES")["fixed"]


def convert(cents: int, shop_currency: str, currency: str, places: int) -> str | None:
    """The amount to ask for in another currency, or None where the rate moves.

    Only the shop's own currency or one at an official parity with it, so what
    the shopper pays is always worth what the shop is owed.
    """
    amount = Decimal(cents) / 100
    if currency != shop_currency:
        fixed = _parities()
        if currency not in fixed or shop_currency not in fixed:
            return None
        amount = amount * Decimal(str(fixed[currency])) / Decimal(str(fixed[shop_currency]))
    return str(amount.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP))


def plain(cents: int) -> str:
    return str(cents // 100) if cents % 100 == 0 else f"{cents // 100}.{cents % 100:02d}"


def cash_for(country: str, cents: int, shop_currency: str) -> dict[str, Any] | None:
    """What a courier collects: the money of the place, in amounts there are coins for."""
    currency = _file("wallets.json", "SHARED_RULES")["currencies"].get(country, "")
    exact = convert(cents, shop_currency, currency, 6)
    if exact is None:
        return None
    step = Decimal(str(_file("markets.json", "SHARED_RULES")["cash"].get(currency, "0.01")))
    amount = (Decimal(exact) / step).quantize(Decimal(1), rounding=ROUND_HALF_UP) * step
    return {"currency": currency, "amount": plain(int(amount * 100))}


def wallet_for(countries: list[str], cents: int, shop_currency: str) -> dict[str, Any] | None:
    """The first of these countries whose mobile money can pay the shop, and the amount there."""
    for country in countries:
        for currency, places in wallets().get(country, {}).get("currencies", {}).items():
            amount = convert(cents, shop_currency, currency, places)
            if amount is not None:
                return {"country": country, "currency": currency, "amount": amount}
    return None


def ways_to_pay(methods: list[dict[str, Any]], *, payer: str, receiver: str, area: str, cents: int, currency: str) -> list[dict[str, Any]]:
    """Every way to pay for an order, in the shop's order."""
    ways = []
    for method in methods:
        if "areas" in method and area not in method["areas"]:
            continue
        if "upTo" in method and cents > round(method["upTo"] * 100):
            continue
        way = {"method": method["id"], **({"provider": method["provider"]} if "provider" in method else {})}
        if method["id"] == "mobile_money":
            wallet = wallet_for([payer, receiver], cents, currency)
            if wallet is None:
                continue
            ways.append(way | wallet)
        elif method["id"] == "cash":
            due = cash_for(receiver, cents, currency)
            if due is not None:
                ways.append(way | due)
        else:
            ways.append(way | {"currency": currency, "amount": plain(cents)})
    return ways


def for_guests(methods: list[dict[str, Any]], guests: str | None) -> list[dict[str, Any]] | None:
    """The ways to pay for people without an account, by the shop's rule: None when it wants one."""
    if guests == "account":
        return None
    if guests == "online":
        return [m for m in methods if "provider" in m] or None
    return methods


def choose_from(choice: Any, offers: list[list[dict[str, Any]]], **order: Any) -> dict[str, Any]:
    """The same, from what the shop accepts now or else what it accepted until just before (settings.selling)."""
    refused = None
    for methods in offers:
        try:
            return choose(choice, methods, **order)
        except BadRequest as exc:
            refused = refused or exc
    raise refused or BadRequest("Choose one of the ways to pay for that order.")


def choose(choice: Any, methods: list[dict[str, Any]], *, receiver: str, area: str, cents: int, currency: str) -> dict[str, Any]:
    """The payment to keep on an order for what the shopper picked: {"method", "country"}."""
    if not isinstance(choice, dict):
        raise BadRequest("Send a payment with a method.")
    payer = choice.get("country", receiver)
    if not isinstance(payer, str):
        raise BadRequest("The payment country must be a two-letter code.")
    ways = ways_to_pay(methods, payer=payer, receiver=receiver, area=area, cents=cents, currency=currency)
    way = next((w for w in ways if w["method"] == choice.get("method")), None)
    if way is None:
        raise BadRequest("Choose one of the ways to pay for that order.")
    return way
