"""Live stock: how many of each colour and size are left to sell.

GET /availability?ids=a,b   what is left of some products, and their price now

One item per product in the Stock table: {"id", "left": {"<colour>|<size>": n}}.
A product or variant that is not there is not counted, and always available.
A product the staff hid (catalogue.py) has nothing left, whatever is counted: {"*": 0}.
An order takes its pieces in the same transaction that saves it, so the last
pair can only be sold once, and the order keeps a list of what it took (`held`).
That is given back when the order is cancelled for not being paid in time
(holds.py). Returns (returns.py) take what an exchange sets aside in the same
way, and put back what can be sold again.
"""

from __future__ import annotations

import os
import re
from collections import defaultdict
from collections.abc import Callable
from typing import Any

import boto3
from botocore.exceptions import ClientError

from common import error, logger, response

SLUG = re.compile(r"^[a-z0-9-]{1,80}$")
MAX_IDS = 100  # What one BatchGetItem can read.
TRIES = 4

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


def read_levels(resource: Any, ids: list[str]) -> Levels:
    """What is left of the counted products among these, as it is right now."""
    name = os.environ["STOCK_TABLE"]
    levels: Levels = {}
    request = {name: {"Keys": [{"id": i} for i in sorted(set(ids))], "ConsistentRead": True}} if ids else {}
    while request:
        page = resource.batch_get_item(RequestItems=request)
        for item in page["Responses"].get(name, []):
            levels[item["id"]] = {variant: int(n) for variant, n in item["left"].items()}
        request = page.get("UnprocessedKeys")
    return levels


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


def _by_product(lines: list[dict[str, Any]]) -> Levels:
    """Lines added up per product and variant: one item can only be written once per transaction."""
    wanted: Levels = defaultdict(lambda: defaultdict(int))
    for line in lines:
        wanted[line["productId"]][f"{line['color']}|{line['size']}"] += int(line["quantity"])
    return wanted


def _change(product: str, variants: dict[str, int], sign: str) -> dict[str, Any]:
    """The write that takes ("-") or gives back ("+") these pieces of a product."""
    names, values, sets, checks = {"#left": "left"}, {}, [], []
    for i, (variant, quantity) in enumerate(variants.items()):
        names[f"#v{i}"], values[f":q{i}"] = variant, quantity
        sets.append(f"#left.#v{i} = #left.#v{i} {sign} :q{i}")
        checks.append(f"#left.#v{i} >= :q{i}" if sign == "-" else f"attribute_exists(#left.#v{i})")
    return {"Update": {
        "TableName": os.environ["STOCK_TABLE"], "Key": {"id": product},
        "UpdateExpression": "SET " + ", ".join(sets), "ConditionExpression": " AND ".join(checks),
        "ExpressionAttributeNames": names, "ExpressionAttributeValues": values,
    }}


def _refused(exc: ClientError) -> bool:
    """Whether a transaction lost to another one, or to a condition; anything else is a fault."""
    return exc.response["Error"]["Code"] in ("TransactionCanceledException", "TransactionConflictException")


def _lost(exc: ClientError) -> bool:
    """Whether it is the first write, the one that is not about stock, whose condition failed."""
    return (exc.response.get("CancellationReasons") or [{}])[0].get("Code") == "ConditionalCheckFailed"


def reserve(resource: Any, lines: list[dict[str, Any]], write: Callable[[list[dict[str, Any]]], dict[str, Any]]) -> list[dict[str, Any]]:
    """Take these pieces together with a write that keeps the list of them: both happen, or neither."""
    wanted = _by_product(lines)
    for _ in range(TRIES):
        levels = read_levels(resource, list(wanted))
        counted = {p: {v: n for v, n in variants.items() if v in levels.get(p, {})} for p, variants in wanted.items()}
        if any(levels[p][v] < n for p, variants in counted.items() for v, n in variants.items()):
            raise OutOfStock(levels)
        counted = {p: variants for p, variants in counted.items() if variants}
        held = [
            {"productId": p, "color": v.split("|")[0], "size": v.split("|")[1], "quantity": n}
            for p, variants in counted.items() for v, n in variants.items()
        ]
        try:
            resource.meta.client.transact_write_items(TransactItems=[
                write(held), *(_change(p, variants, "-") for p, variants in counted.items()),
            ])
            return held
        except ClientError as exc:
            if not _refused(exc):
                raise
            if _lost(exc):
                raise Changed from exc
            # Another order moved the same pieces in between: look again.
    raise OutOfStock(read_levels(resource, list(wanted)))


def take(resource: Any, order: dict[str, Any], save: dict[str, Any]) -> dict[str, Any]:
    """Save an order (with the `save` write) and take its pieces: both happen, or neither."""
    return order | {"held": reserve(resource, order["items"], lambda held: {"Put": save | {"Item": order | {"held": held}}})}


def give_back(resource: Any, order: dict[str, Any], change: dict[str, Any]) -> bool:
    """Change an order (with the `change` write) and put its pieces back on sale, or do neither."""
    held = _by_product(order.get("held", []))
    for _ in range(TRIES):
        levels = read_levels(resource, list(held))
        # What the shop has stopped counting since has nowhere to go back to.
        back = {p: {v: n for v, n in variants.items() if v in levels.get(p, {})} for p, variants in held.items()}
        try:
            resource.meta.client.transact_write_items(TransactItems=[
                {"Update": change}, *(_change(p, variants, "+") for p, variants in back.items() if variants),
            ])
            return True
        except ClientError as exc:
            if not _refused(exc):
                raise
            if _lost(exc):
                return False  # The order itself moved on: paid at the last moment, most likely.
    return False


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    ids = ((event.get("queryStringParameters") or {}).get("ids") or "").split(",")
    if not 1 <= len(ids) <= MAX_IDS or not all(SLUG.match(i) for i in ids):
        return error(400, f"Send 'ids': 1 to {MAX_IDS} product ids, separated by commas.")
    try:
        resource = boto3.resource("dynamodb")
        offers = read_offers(resource, ids)
        levels = read_levels(resource, ids) | {i: HIDDEN for i, offer in offers.items() if offer.get("hidden")}
        result = response(200, {"availability": levels, "products": offers})
        # Moving between pages need not ask again every time.
        result["headers"]["cache-control"] = "public, max-age=10"
        return result
    except Exception:
        logger.exception("Unhandled error in stock handler")
        return error(500, "Something went wrong.")
