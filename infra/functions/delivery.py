"""Where a shop delivers, how, and for how much.

The rules are the shop's own web/src/shops/<shop>/shipping.json, with what it
changed since (settings.py). The site applies the same ones
(web/src/lib/delivery-areas.ts), and web/src/lib/delivery-areas.cases.json
holds the examples both are tested with.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from common import BadRequest


def fold(text: str) -> str:
    """Letters and digits only, so "yaounde" and "Yaoundé" are one city."""
    plain = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[\W_]", "", plain.lower())


def in_country(area: dict[str, Any], country: str) -> bool:
    return country not in area.get("except", []) and (area["countries"] == "*" or country in area["countries"])


def is_whole_country(area: dict[str, Any]) -> bool:
    return not any(k in area for k in ("regions", "cities", "postcodes"))


def _covers(area: dict[str, Any], address: dict[str, str]) -> bool:
    if not in_country(area, address["country"]):
        return False
    if is_whole_country(area):
        return True
    postcode = re.sub(r"\s", "", address.get("postalCode", "")).upper()
    return (
        address.get("region") in area.get("regions", [])
        or fold(address.get("city", "")) in {fold(c) for c in area.get("cities", [])}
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


def kindest_quote(method_id: Any, address: dict[str, str], items_cents: int, terms: list[dict[str, Any]]) -> dict[str, Any]:
    """The best of what the shop asks now and what it asked until just before (settings.selling), with the method's name of that day."""
    quotes, refused = [], None
    for rules in terms:
        try:
            found = quote(method_id, address, items_cents, rules)
        except BadRequest as exc:
            refused = refused or exc
            continue
        label = next((m["label"] for m in rules.get("methods", []) if m["id"] == method_id), None)
        quotes.append(found | ({"label": label} if label else {}))
    if not quotes:
        raise refused or BadRequest("We do not deliver to that address yet.")
    return min(quotes, key=lambda q: (q["cents"], q["days"][1]))


def area_problems(areas: list[dict[str, Any]], methods: list[dict[str, Any]], *, home: str, countries: list[str], regions: dict[str, list[str]]) -> list[str]:
    """What makes the areas unusable, as areaProblems in web/src/lib/delivery-areas.ts."""
    problems, known = [], {m["id"] for m in methods}
    for i, area in enumerate(areas):
        if any(m not in known for m in area["methods"]):
            problems.append(f"{area['id']}: an unknown method")
        # The first match wins, so an area below one that takes the whole of its countries is never used.
        reached = [c for c in countries if in_country(area, c) and not any(in_country(a, c) and is_whole_country(a) for a in areas[:i])]
        if not reached:
            problems.append(f"{area['id']}: never reached")
        if any(not any(code in regions.get(c, []) for c in reached) for code in area.get("regions", [])):
            problems.append(f"{area['id']}: an unknown region")
    here = [a for a in areas if in_country(a, home)]
    whole = next((i for i, a in enumerate(here) if is_whole_country(a)), len(here))
    if not any(a["methods"] for a in here[:whole + 1]):
        problems.append(f"nothing delivers in {home}, the shop's own country")
    return problems
