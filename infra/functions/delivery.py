"""Where a shop delivers, how, and for how much.

The rules are the shop's own web/src/shops/<shop>/shipping.json, which the
stack ships to the function as a layer. The site reads the same file
(web/src/lib/delivery-areas.ts), and web/src/lib/delivery-areas.cases.json
holds the examples both are tested with.
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from functools import cache
from typing import Any

from common import BadRequest


@cache
def delivery_rules() -> dict[str, Any]:
    with open(os.environ.get("DELIVERY_RULES", "/opt/shipping.json"), encoding="utf-8") as file:
        return json.load(file)


def _fold(text: str) -> str:
    """Letters and digits only, so "yaounde" and "Yaoundé" are one city."""
    plain = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[\W_]", "", plain.lower())


def _covers(area: dict[str, Any], address: dict[str, str]) -> bool:
    country = address["country"]
    if country in area.get("except", []) or (area["countries"] != "*" and country not in area["countries"]):
        return False
    parts = [area[k] for k in ("regions", "cities", "postcodes") if k in area]
    if not parts:
        return True
    postcode = re.sub(r"\s", "", address.get("postalCode", "")).upper()
    return (
        address.get("region") in area.get("regions", [])
        or _fold(address.get("city", "")) in {_fold(c) for c in area.get("cities", [])}
        or (postcode != "" and postcode.startswith(tuple(area.get("postcodes", []))))
    )


def find_area(address: dict[str, str], areas: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The first area that covers the address; one without methods is a place the shop does not serve."""
    area = next((a for a in areas if _covers(a, address)), None)
    return area if area and area["methods"] else None


def quote(method_id: Any, address: dict[str, str], items_cents: int, rules: dict[str, Any]) -> dict[str, Any]:
    """What delivering this order costs, in hundredths, and the working days it takes."""
    area = find_area(address, rules["areas"])
    if area is None:
        raise BadRequest("We do not deliver to that address yet.")
    terms = area["methods"].get(method_id) if isinstance(method_id, str) else None
    if terms is None:
        raise BadRequest("Choose one of the delivery methods for that address.")
    free_over = terms.get("freeOver")
    free = free_over is not None and items_cents >= free_over * 100
    return {"area": area["id"], "days": terms["days"], "cents": 0 if free else int(round(terms["price"] * 100))}
