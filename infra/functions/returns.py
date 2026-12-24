"""Returns: POST /orders/{orderId}/returns, and the steps the shop then takes.

A customer asks for the money back or for another size or colour, for some or
all pieces of an order that arrived, while the terms allow it (return_rules.py).
What an exchange needs is set aside at once, in the same transaction, so it
cannot be sold meanwhile. The customer can call a return off until the shop has
the pieces.

Returns are kept on the order, oldest first. The shop moves them on from its
admin pages (admin.py), or with `pnpm returns` (scripts/returns.py). Nothing
here moves money: the shop gives it back, then records that it did.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime
from typing import Any

import boto3

from common import BadRequest, error, logger, parse_json_body, response, user_id
from places import MAIN, at, used
from return_rules import country_of, is_open, is_ours, key_of, left_to_return, note_length, own_terms, reasons, refund_of, steps, terms
from stock import Changed, OutOfStock, give_back, reserve


# The sparse index only holds orders with a return still under way.
INDEX = "returns"
OPEN = "open"


class NotAllowed(Exception):
    """The return, or the order, is not at a point where this can happen."""


def _lookup(resource: Any, product_ids: list[str]) -> dict[str, dict[str, Any]]:
    name = os.environ["PRODUCTS_TABLE"]
    result = resource.batch_get_item(RequestItems={name: {"Keys": [{"id": i} for i in product_ids]}})
    return {item["id"]: item for item in result["Responses"].get(name, [])}


def _note(raw: Any) -> str:
    if raw is None:
        return ""
    if not isinstance(raw, str) or len(raw) > note_length():
        raise BadRequest(f"A note is text of at most {note_length()} characters.")
    return " ".join(raw.split())


def _instead(item: dict[str, Any], wanted: Any, products: dict[str, dict[str, Any]]) -> dict[str, str]:
    """The size and colour asked for in exchange: another one, or the same when the shop is at fault."""
    product = products.get(item["productId"])
    if product is None:
        raise BadRequest(f"{item['productId']} is no longer sold, so it cannot be exchanged.")
    color, size = (wanted.get(k) if isinstance(wanted, dict) else None for k in ("color", "size"))
    if not (isinstance(color, str) and isinstance(size, str)) or size not in product.get("sizes", []) or color not in {c.get("id") or c.get("name") for c in product.get("colors", [])}:
        raise BadRequest(f"Choose a size and a colour of {item['productId']}.")
    if (color, size) == (item["color"], item["size"]) and not is_ours(item):
        raise BadRequest("Choose another size or colour.")
    return {"color": color, "size": size}


def check_return(order: dict[str, Any], body: dict[str, Any], lookup: Any, now: datetime) -> dict[str, Any]:
    """The return as it is kept, checked against the order and the terms."""
    outcome, raw_items, own = body.get("outcome"), body.get("items"), own_terms(order)
    if outcome not in own["outcomes"]:
        raise BadRequest(f"Send an 'outcome': {' or '.join(own['outcomes'])}.")
    if not isinstance(raw_items, list) or not 1 <= len(raw_items) <= len(order["items"]):
        raise BadRequest("Send the 'items' that come back.")
    left, items, wanted = left_to_return(order), [], []
    for raw in raw_items:
        key = tuple(raw.get(k) for k in ("productId", "color", "size")) if isinstance(raw, dict) else None
        if key is None or not all(isinstance(k, str) for k in key) or key not in left or key in map(key_of, items):
            raise BadRequest("Each item must be a different one of the order's.")
        quantity, reason = raw.get("quantity"), raw.get("reason")
        if isinstance(quantity, bool) or not isinstance(quantity, int) or quantity < 1:
            raise BadRequest("Each item needs a quantity.")
        if quantity > left[key]:
            raise NotAllowed("Not that many are left to return.")
        if not isinstance(reason, str) or reason not in reasons():
            raise BadRequest("Each item needs one of the reasons.")
        items.append(dict(zip(("productId", "color", "size"), key, strict=True)) | {"quantity": quantity, "reason": reason})
        wanted.append(raw.get("to"))
    if outcome == "exchange":
        products = lookup(sorted({i["productId"] for i in items}))
        for item, to in zip(items, wanted, strict=True):
            item["to"] = _instead(item, to, products)
    note = _note(body.get("note"))
    ours = any(map(is_ours, items)) or terms(country_of(order), now, own)["sendBack"] == "shop"
    return {
        "id": str(len(order.get("returns", [])) + 1),
        "status": "REQUESTED",
        "outcome": outcome,
        "items": items,
        **({"note": note} if note else {}),
        "sendBack": "shop" if ours else "customer",
        **({"refund": refund_of(order, items, now)} if outcome == "refund" else {}),
        "history": [{"status": "REQUESTED", "at": now.isoformat()}],
    }


def _write(order: dict[str, Any], returns: list[dict[str, Any]], where: list[str] | None = None) -> dict[str, Any]:
    """The change that saves an order's returns, unless anything about them moved since it was read.

    `where`: the places it has pieces in from now on.
    """
    before = order.get("returns")
    waiting = [r["history"][-1]["at"] for r in returns if steps()[r["status"]]["next"]]
    return {
        "TableName": os.environ["ORDERS_TABLE"],
        "Key": {"userId": order["userId"], "orderId": order["orderId"]},
        "UpdateExpression": "SET #returns = :returns" + (", #places = :places" if where else "") + (", #open = :open, #since = :since" if waiting else " REMOVE #open, #since"),
        "ConditionExpression": "#status = :delivered AND " + ("attribute_not_exists(#returns)" if before is None else "#returns = :before"),
        "ExpressionAttributeNames": {"#returns": "returns", "#status": "status", "#open": "returnsOpen", "#since": "returnsSince"} | ({"#places": "places"} if where else {}),
        "ExpressionAttributeValues": {":returns": returns, ":delivered": "DELIVERED"} | ({":places": where} if where else {})
        | ({} if before is None else {":before": before}) | ({":open": OPEN, ":since": min(waiting)} if waiting else {}),
    }


def ask(resource: Any, order: dict[str, Any], body: dict[str, Any], now: datetime) -> dict[str, Any]:
    """Save a new return, with what it is to be exchanged for set aside."""
    if not is_open(order, now):
        raise NotAllowed("This order can no longer be returned." if order["status"] == "DELIVERED" else "This order has not arrived yet.")
    ret = check_return(order, body, lambda ids: _lookup(resource, ids), now)
    earlier = order.get("returns", [])
    swaps = [{"productId": i["productId"], "quantity": i["quantity"], **i["to"]} for i in ret["items"] if "to" in i]

    def write(held: list[dict[str, Any]], where: list[dict[str, Any]]) -> dict[str, Any]:
        # Whoever packs in a place has to see the exchanges that leave from it.
        seen_in = [*dict.fromkeys([*order.get("places", [MAIN]), *used(held, where)])] if held and len(where) > 1 else None
        return {"Update": _write(order, [*earlier, ret | ({"held": held} if held else {})], seen_in)}

    held = reserve(resource, swaps, write)
    return order | {"returns": [*earlier, ret | ({"held": held} if held else {})]}


def move(resource: Any, order: dict[str, Any], return_id: str, status: str, now: datetime, *, note: str = "", resell: bool = True, place: str | None = None) -> dict[str, Any]:
    """Take a return to its next step, with what that means for stock.

    What can be sold again is put away in `place`, or where the order left from.
    """
    ret = next((r for r in order.get("returns", []) if r["id"] == return_id), None)
    if ret is None:
        raise NotAllowed("There is no such return.")
    if status not in steps()[ret["status"]]["next"] or status == ("EXCHANGED" if ret["outcome"] == "refund" else "REFUNDED"):
        raise NotAllowed(f"This return is {ret['status']}, so it cannot be {status}.")
    back: list[dict[str, Any]] = []
    if steps()[status]["step"] < 0:
        back = ret.get("held", [])  # Nothing will be sent in exchange.
    elif not steps()[status]["next"] and resell:
        back = [i | at(place or order.get("places", [MAIN])[0]) for i in ret["items"] if reasons()[i["reason"]].get("resell", True)]
    moved = {k: v for k, v in ret.items() if k != "held" or steps()[status]["step"] >= 0} | {
        "status": status,
        "history": [*ret["history"], {"status": status, "at": now.isoformat(), **({"note": _note(note)} if note else {})}],
    }
    returns = [moved if r["id"] == return_id else r for r in order["returns"]]
    if not give_back(resource, {"held": back}, _write(order, returns)):
        raise Changed
    return order | {"returns": returns}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    from orders import ORDER_ID  # orders.py also reads the stock module.

    customer = user_id(event)
    if customer is None:  # API Gateway should already have rejected this.
        return error(401, "Sign in first.")
    order_id = (event.get("pathParameters") or {}).get("orderId", "")
    resource, now = boto3.resource("dynamodb"), datetime.now(UTC)
    try:
        body = parse_json_body(event)
        if not isinstance(body, dict):
            raise BadRequest("Send an object with 'items' and an 'outcome', or 'cancel' with a return's id.")
        table = resource.Table(os.environ["ORDERS_TABLE"])
        order = table.get_item(Key={"userId": customer, "orderId": order_id}, ConsistentRead=True).get("Item") if ORDER_ID.match(order_id) else None
        if order is None:
            return error(404, "Order not found.")
        if "cancel" in body:
            return response(200, {"order": move(resource, order, body["cancel"], "CANCELLED", now)})
        return response(201, {"order": ask(resource, order, body, now)})
    except BadRequest as exc:
        return error(400, str(exc))
    except NotAllowed as exc:
        return response(409, {"error": str(exc), "code": "return"})
    except Changed:
        return response(409, {"error": "This order has just changed. Look at it again.", "code": "return"})
    except OutOfStock as exc:
        return response(409, {"error": str(exc), "code": "stock", "availability": exc.levels})
    except Exception:
        logger.exception("Unhandled error in returns handler")
        return error(500, "Something went wrong.")
