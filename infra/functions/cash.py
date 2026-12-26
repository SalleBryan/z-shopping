"""Cash that couriers and carriers collected and still have to bring to the shop.

A row for each such order, in the Orders table under `cash`: made in the same
write that marks an order paid at the door as delivered (handover.py, admin.py),
and gone once someone of the shop says the money arrived. It is apart from the
order because a customer gets their order as it is stored, and who carries the
shop's money is not for them. Only for a shop whose plan has the summary, so
one that moves to that plan starts with nothing owed.
"""

from __future__ import annotations

from typing import Any

import terms

FEATURE, SHELF = "summary", "cash"


def on() -> bool:
    return terms.has(FEATURE)


def key(order_id: str) -> dict[str, str]:
    # No customer has this id: theirs come from the user pool, or start with guest#.
    return {"userId": SHELF, "orderId": order_id}


def collected(table: str, order: dict[str, Any], who: str | None, carrier: bool, now: str) -> list[dict[str, Any]]:
    """The write that says who has the cash of this order, if it was paid at the door."""
    payment = order.get("payment")
    if not payment or "provider" in payment or not on():
        return []
    row = {"customer": order["userId"], "amount": payment["amount"], "currency": payment["currency"], "since": now, "carrier": carrier, **({"who": who} if who else {})}
    # An update, which makes the row, so that the courier's page needs no more access than it has.
    return [{"Update": {
        "TableName": table, "Key": key(order["orderId"]),
        "UpdateExpression": "SET " + ", ".join(f"#{k} = :{k}" for k in row),
        "ExpressionAttributeNames": {f"#{k}": k for k in row}, "ExpressionAttributeValues": {f":{k}": v for k, v in row.items()},
    }}]


def told(row: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in row.items() if k != "userId"}
