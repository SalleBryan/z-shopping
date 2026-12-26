"""Live stock: how many of each colour and size are left to sell.

GET /availability?ids=a,b   what is left of some products, and their price now

One item per product in the Stock table: {"id", "left": {"<colour>|<size>": n}},
and what is in the shop's other places beside it (places.py). A product or variant that is not there is not counted, and always available.
A product the staff hid (catalogue.py) has nothing left, whatever is counted: {"*": 0}.
An order takes its pieces in the same transaction that saves it, so the last
pair can only be sold once, and the order keeps a list of what it took (`held`).
That is given back when the order is cancelled for not being paid in time
(holds.py). Returns (returns.py) take what an exchange sets aside in the same
way, and put back what can be sold again.
"""

from __future__ import annotations

import os
import random
import re
import time
from collections import defaultdict
from collections.abc import Callable
from typing import Any

import boto3
from botocore.exceptions import ClientError

import places
import terms
from common import error, logger, response

SLUG = re.compile(r"^[a-z0-9-]{1,80}$")
MAX_IDS = 100  # What one BatchGetItem can read.
TRIES = 6
PAUSE = 0.06  # Seconds, at most, before another try.

Levels = dict[str, dict[str, int]]
# What is left of a product that is not on sale: nothing, in any colour and size.
HIDDEN = {"*": 0}


class OutOfStock(Exception):
    """Someone else got there first. Carries what is left of the products asked for."""

    def __init__(self, levels: Levels) -> None:
        super().__init__("Some pieces are no longer available in that quantity.")
        self.levels = levels


class Changed(Exception):
    """What was to be saved with the pieces has moved on since it was read."""


class Unmet(Exception):
    """One of the other writes that belong to the order no longer holds, such as the last use of a promo code."""


def read_rows(resource: Any, ids: list[str]) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    """These products in the Stock table as they are right now, and the shop's places."""
    name, keys = os.environ["STOCK_TABLE"], [places.ROW, *sorted(set(ids))]
    rows: dict[str, dict[str, Any]] = {}
    for start in range(0, len(keys), 100):
        request = {name: {"Keys": [{"id": i} for i in keys[start:start + 100]], "ConsistentRead": True}}
        while request:
            page = resource.batch_get_item(RequestItems=request)
            rows |= {item["id"]: item for item in page["Responses"].get(name, [])}
            request = page.get("UnprocessedKeys")
    return rows, places.listed(rows.pop(places.ROW, None))


def read_levels(resource: Any, ids: list[str]) -> Levels:
    """What customers can buy of the counted products among these, as it is right now."""
    if not ids:
        return {}
    rows, where = read_rows(resource, ids)
    return {i: places.sellable(row, where) for i, row in rows.items()}


def whole(cents: Any) -> int | float:
    """An amount kept in cents, in units of the shop's currency."""
    return int(cents) // 100 if int(cents) % 100 == 0 else int(cents) / 100


def read_offers(resource: Any, ids: list[str]) -> dict[str, dict[str, Any]]:
    """The price of these products right now, and which of them the staff hid."""
    name = os.environ["PRODUCTS_TABLE"]
    offers: dict[str, dict[str, Any]] = {}
    request = {name: {"Keys": [{"id": i} for i in sorted(set(ids))], "ProjectionExpression": "id, price_cents, #hidden", "ExpressionAttributeNames": {"#hidden": "hidden"}}}
    while request:
        page = resource.batch_get_item(RequestItems=request)
        for item in page["Responses"].get(name, []):
            offers[item["id"]] = {"price": whole(item["price_cents"]), **({"hidden": True} if item.get("hidden") else {})}
        request = page.get("UnprocessedKeys")
    return offers


def _changes(moves: list[tuple[str, str, str, int]]) -> list[dict[str, Any]]:
    """The writes that take (below nothing) or give back these pieces: (place, product, variant, pieces).

    One item can only be written once per transaction, so they are added up per product.
    """
    by_product: dict[str, dict[tuple[str, str], int]] = defaultdict(lambda: defaultdict(int))
    for place, product, variant, n in moves:
        by_product[product][place, variant] += n
    return [_change(product, {k: n for k, n in lines.items() if n}) for product, lines in by_product.items() if any(lines.values())]


def _change(product: str, lines: dict[tuple[str, str], int]) -> dict[str, Any]:
    names, values, sets, checks = {}, {}, [], []
    for i, ((place, variant), n) in enumerate(lines.items()):
        names |= {f"#v{i}": variant} | ({"#left": "left"} if place == places.MAIN else {"#at": "at", f"#p{i}": place})
        path = f"#left.#v{i}" if place == places.MAIN else f"#at.#p{i}.#v{i}"
        values[f":q{i}"] = abs(n)
        sets.append(f"{path} = {path} {'-' if n < 0 else '+'} :q{i}")
        checks.append(f"{path} >= :q{i}" if n < 0 else f"attribute_exists({path})")
    return {"Update": {
        "TableName": os.environ["STOCK_TABLE"], "Key": {"id": product},
        "UpdateExpression": "SET " + ", ".join(sets), "ConditionExpression": " AND ".join(checks),
        "ExpressionAttributeNames": names, "ExpressionAttributeValues": values,
    }}


def _variant(line: dict[str, Any]) -> tuple[str, str]:
    return line["productId"], f"{line['color']}|{line['size']}"


def _line(place: str, product: str, variant: str, n: int) -> dict[str, Any]:
    color, size = variant.split("|")
    return {"productId": product, "color": color, "size": size, "quantity": n, **places.at(place)}


def _refused(exc: ClientError) -> bool:
    """Whether a transaction lost to another one, or to a condition; anything else is a fault."""
    return exc.response["Error"]["Code"] in ("TransactionCanceledException", "TransactionConflictException")


def _lost(exc: ClientError) -> bool:
    """Whether it is the first write, the one that is not about stock, whose condition failed."""
    return (exc.response.get("CancellationReasons") or [{}])[0].get("Code") == "ConditionalCheckFailed"


def reserve(
    resource: Any, lines: list[dict[str, Any]], write: Callable[[list[dict[str, Any]], list[dict[str, Any]]], dict[str, Any]], also: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Take these pieces together with a write that keeps the list of them: both happen, or neither.

    `write` gets that list, which says where each piece is, and the shop's places. `also` are other writes that go with it.
    """
    also = also or []
    wanted: places.Need = defaultdict(int)
    for line in lines:
        wanted[_variant(line)] += int(line["quantity"])
    ids = [p for p, _ in wanted]
    for _ in range(TRIES):
        rows, where = read_rows(resource, ids)
        levels = {i: places.sellable(row, where) for i, row in rows.items()}
        counted = {(p, v): n for (p, v), n in wanted.items() if v in levels.get(p, {})}
        if any(levels[p][v] < n for (p, v), n in counted.items()):
            raise OutOfStock(levels)
        given = places.share(counted, rows, where)
        held = [_line(*g) for g in given]
        try:
            resource.meta.client.transact_write_items(TransactItems=[write(held, where), *also, *_changes([(*g[:3], -g[3]) for g in given])])
            return held
        except ClientError as exc:
            if not _refused(exc):
                raise
            if _lost(exc):
                raise Changed from exc
            if any(reason.get("Code") == "ConditionalCheckFailed" for reason in (exc.response.get("CancellationReasons") or [])[1:1 + len(also)]):
                raise Unmet from exc
            # Another order moved the same pieces in between, or used the same promo code: look again, not all at once.
            time.sleep(random.uniform(0, PAUSE))  # noqa: S311
    raise OutOfStock(read_levels(resource, ids))


def take(resource: Any, order: dict[str, Any], save: dict[str, Any], also: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Save an order (with the `save` write, and `also` these) and take its pieces: all of it happens, or nothing."""
    saved: dict[str, Any] = {}

    def write(held: list[dict[str, Any]], where: list[dict[str, Any]]) -> dict[str, Any]:
        # A shop with one place has nothing to say about where.
        saved.update(order | {"held": held} | ({"places": places.used(held, where)} if len(where) > 1 else {}))
        return {"Put": save | {"Item": saved}}

    reserve(resource, order["items"], write, also)
    return saved


def give_back(resource: Any, order: dict[str, Any], change: dict[str, Any]) -> bool:
    """Change an order (with the `change` write), put its pieces back on sale and give back the use of its promo code, or do nothing."""
    import promos  # It uses this module too.

    held, uses = order.get("held", []), promos.back(order)
    for _ in range(TRIES):
        rows, where = read_rows(resource, [line["productId"] for line in held])
        back = []
        for line in held:
            product, variant = _variant(line)
            # Where it was; or, when that place closed or no longer counts it, where it is counted now.
            home = next((p for p in (line.get("place", places.MAIN), *(w["id"] for w in where)) if any(p == w["id"] for w in where) and variant in places.kept(rows.get(product, {}), p)), None)
            # What the shop has stopped counting since has nowhere to go back to.
            if home:
                back.append((home, product, variant, int(line["quantity"])))
        try:
            resource.meta.client.transact_write_items(TransactItems=[{"Update": change}, *uses, *_changes(back)])
            return True
        except ClientError as exc:
            if not _refused(exc):
                raise
            if _lost(exc):
                return False  # The order itself moved on: paid at the last moment, most likely.
    return False


def gather(resource: Any, held: list[dict[str, Any]], to: str, write: Callable[[list[dict[str, Any]]], dict[str, Any]]) -> None:
    """Have all these held pieces in one place, together with the write that keeps the new list.

    What that place has itself is taken from there, and goes back on sale where
    it was. The rest is brought over: such a line says where it comes `from`.
    """
    for _ in range(TRIES):
        rows, _where = read_rows(resource, [line["productId"] for line in held])
        spare = {_variant(line): places.kept(rows.get(line["productId"], {}), to).get(_variant(line)[1], 0) for line in held}
        after, moves = [], []
        for line in held:
            place, key, n = line.get("place", places.MAIN), _variant(line), int(line["quantity"])
            if place == to:
                after.append(line)
                continue
            if line.get("from") == to:  # It turns back before it was used.
                after.append(_line(to, *key, n))
                continue
            swap = spare[key] >= n and key[1] in places.kept(rows.get(key[0], {}), place) and "from" not in line
            if swap:
                spare[key] -= n
                moves += [(to, *key, -n), (place, *key, n)]
            after.append(_line(to, *key, n) | ({} if swap else {"from": line.get("from", place)}))
        try:
            resource.meta.client.transact_write_items(TransactItems=[write(after), *_changes(moves)])
            return
        except ClientError as exc:
            if not _refused(exc):
                raise
            if _lost(exc):
                raise Changed from exc
    raise Changed


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    ids = ((event.get("queryStringParameters") or {}).get("ids") or "").split(",")
    if not 1 <= len(ids) <= MAX_IDS or not all(SLUG.match(i) for i in ids):
        return error(400, f"Send 'ids': 1 to {MAX_IDS} product ids, separated by commas.")
    try:
        resource = boto3.resource("dynamodb")
        offers = read_offers(resource, ids)
        levels = read_levels(resource, ids) | {i: HIDDEN for i, offer in offers.items() if offer.get("hidden")}
        # Nothing can be ordered while the shop is suspended, so the pages offer nothing.
        closed = {"closed": True} if terms.suspended() else {}
        result = response(200, {"availability": levels, "products": offers} | closed)
        # Moving between pages need not ask again every time.
        result["headers"]["cache-control"] = "public, max-age=10"
        return result
    except Exception:
        logger.exception("Unhandled error in stock handler")
        return error(500, "Something went wrong.")
