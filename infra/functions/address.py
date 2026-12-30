"""Delivery addresses, checked by the rules of the country they are in.

The rules are the storefront's own (web/src/data/address/formats.json, shipped
to Lambda as a layer), and this follows web/src/lib/address.ts step by step:
both are tested with the examples in web/src/lib/address.cases.json.
"""

from __future__ import annotations

import json
import os
import re
from functools import cache
from typing import Any

from common import BadRequest

COUNTRY = re.compile(r"^[A-Z]{2}$")
PHONE = re.compile(r"^\+?[\d\s().\-/\u2010-\u2015]+$", re.ASCII)
MAX_FIELD = 200
# For a country with no rules of its own.
ANYWHERE = {"fields": ["line1", "line2?", "city", "postalCode?", "phone"]}


@cache
def _formats() -> dict[str, Any]:
    with open(os.environ.get("ADDRESS_FORMATS", "/opt/formats.json"), encoding="utf-8") as file:
        return json.load(file)["countries"]


@cache
def _phones_by_code() -> dict[str, list[dict[str, Any]]]:
    phones: dict[str, list[dict[str, Any]]] = {}
    for rules in _formats().values():
        if "phone" in rules:
            phones.setdefault(rules["phone"]["code"], []).append(rules["phone"])
    return phones


def _unclear(key: str, value: str) -> bool:
    """A name or a city without a letter, or a street of a single character: nobody could deliver to it."""
    return not any(map(str.isalpha, value)) if key in ("name", "city") else key == "line1" and sum(map(str.isalnum, value)) < 2


def parse_postcode(value: str, country: str) -> str | None:
    """A postcode in capitals, or None when it is not one the country uses. None is all zeros."""
    code = value.upper()
    if not code.strip("0 -"):
        return None
    pattern = _formats().get(country, ANYWHERE).get("postcode", {}).get("pattern")
    return code if not pattern or re.fullmatch(pattern, code, re.ASCII) else None


def _national(digits: str, rule: dict[str, Any]) -> str | None:
    trunk, lengths = rule.get("trunk"), rule["lengths"]
    if trunk and digits.startswith(trunk) and len(digits) - len(trunk) in lengths:
        return digits[len(trunk):]
    return digits if len(digits) in lengths else None


def _from_local(digits: str, rule: dict[str, Any]) -> str:
    """A number as dialled inside the country, without what is only dialled there."""
    local = rule.get("local")
    found = re.match(local["pattern"], digits, re.ASCII) if local else None
    if not found:
        return digits
    kept = re.search(r"\$(\d)", local["to"])
    start = "" if kept and found[int(kept[1])] is None else re.sub(r"\$(\d)", lambda m: found[int(m[1])] or "", local["to"])
    national = start + digits[found.end():]
    return national if len(national) in rule["lengths"] else digits


def _with_code(digits: str) -> str | None:
    for n in (1, 2, 3):
        rules = _phones_by_code().get(digits[:n])
        if rules:
            for rule in rules:
                national = _national(digits[n:], rule)
                if national:
                    return f"+{rule['code']}{national}"
            return None
    return None


def parse_phone(value: str, country: str) -> str | None:
    """A phone number in international form, or None when it cannot be one."""
    if not PHONE.match(value):
        return None
    digits = re.sub(r"\D", "", value, flags=re.ASCII)
    if value.startswith("+"):
        return _with_code(digits)
    if digits.startswith("00"):
        return _with_code(digits[2:])
    rule = _formats().get(country, ANYWHERE).get("phone")
    if not rule:
        return None
    national = _national(_from_local(digits, rule), rule)
    if national:
        return f"+{rule['code']}{national}"
    return _with_code(digits) if digits.startswith(rule["code"]) else None


def check_address(raw: Any) -> dict[str, str]:
    """The address as it is kept: complete, tidied, and with only what its country uses."""
    if not isinstance(raw, dict):
        raise BadRequest("Send a delivery address.")

    def read(key: str, required: bool) -> str:
        value = raw.get(key)
        if value is not None and (not isinstance(value, str) or len(value) > MAX_FIELD):
            raise BadRequest(f"Address field '{key}' is not valid.")
        tidy = " ".join((value or "").split())
        if required and not tidy:
            raise BadRequest(f"The delivery address needs '{key}'.")
        if tidy and _unclear(key, tidy):
            raise BadRequest(f"Address field '{key}' is not valid.")
        return tidy

    country = read("country", True)
    if not COUNTRY.match(country):
        raise BadRequest("The country must be a two-letter code.")
    address = {"name": read("name", True), "country": country}
    for field in _formats().get(country, ANYWHERE)["fields"]:
        key = field.removesuffix("?")
        value: str | None = read(key, required=key == field)
        if not value:
            continue
        if key == "postalCode":
            value = parse_postcode(value, country)
        elif key == "phone":
            value = parse_phone(value, country)
        if value is None:
            raise BadRequest(f"Address field '{key}' is not valid.")
        address[key] = value
    return address
