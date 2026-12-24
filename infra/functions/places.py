"""Where a shop's pieces are: the shop itself, and any warehouse beside it.

The list is one row of the Stock table, `#places`, in the order the shop wants
its orders sent from: [{"id", "name", "kind", "sends"}]. A shop that never
wrote it has one place, `main`, which sends everything.

What `main` has of a product stays in `left`, as before there were places, and
the others have theirs beside it: {"left": {variant: n}, "at": {place: {variant: n}}}.
So nothing has to be rewritten when a shop opens its first warehouse.

Customers can buy what is in the places that send. An order leaves from one
place when one has all of it. web/src/lib/places.cases.json has the examples
that this and the site's src/lib/places.ts are tested with.
"""

from __future__ import annotations

import os
from typing import Any

ROW = "#places"
MAIN = "main"

Need = dict[tuple[str, str], int]  # (product, variant) -> pieces


def listed(row: dict[str, Any] | None) -> list[dict[str, Any]]:
    return (row or {}).get("places") or [{"id": MAIN, "name": "", "kind": "shop", "sends": True}]


def read(resource: Any) -> list[dict[str, Any]]:
    name = os.environ["STOCK_TABLE"]
    found = resource.batch_get_item(RequestItems={name: {"Keys": [{"id": ROW}], "ConsistentRead": True}})
    return listed(next(iter(found["Responses"].get(name, [])), None))


def kept(row: dict[str, Any], place: str) -> dict[str, int]:
    """What a place has of a product. A colour and size that is missing is not counted there."""
    found = row.get("left", {}) if place == MAIN else row.get("at", {}).get(place, {})
    return {variant: int(n) for variant, n in found.items()}


def sellable(row: dict[str, Any], places: list[dict[str, Any]]) -> dict[str, int]:
    """What customers can buy of a product: all that is in the places that send."""
    total: dict[str, int] = {}
    for place in places:
        for variant, n in kept(row, place["id"]).items() if place["sends"] else ():
            total[variant] = total.get(variant, 0) + n
    return total


def share(need: Need, rows: dict[str, dict[str, Any]], places: list[dict[str, Any]]) -> list[tuple[str, str, str, int]]:
    """Which place gives which pieces: (place, product, variant, pieces).

    The first place that has everything. When none has, the one with the most of
    it and then the next, so that as few parcels as possible are needed.
    """
    rest, given = dict(need), []
    left = [p["id"] for p in places if p["sends"]]
    has = {place: {(p, v): kept(rows.get(p, {}), place).get(v, 0) for p, v in need} for place in left}
    while rest and left:
        best = max(left, key=lambda place: sum(min(n, has[place][k]) for k, n in rest.items()))
        left.remove(best)
        for key, n in list(rest.items()):
            if took := min(n, has[best][key]):
                given.append((best, *key, took))
                rest[key] -= took
                if not rest[key]:
                    del rest[key]
    return given


def used(held: list[dict[str, Any]], places: list[dict[str, Any]]) -> list[str]:
    """The places an order leaves from, the main one of them first."""
    return list(dict.fromkeys(line.get("place", MAIN) for line in held)) or [next(p["id"] for p in places if p["sends"])]


def at(place: str) -> dict[str, str]:
    """How a line says where it is; one that says nothing is in the shop itself."""
    return {} if place == MAIN else {"place": place}
