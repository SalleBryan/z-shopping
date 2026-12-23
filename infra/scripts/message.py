"""Write a customer the message their order calls for, to send by hand.

Usage (from the repo root):
    pnpm message -- --table <OrdersTableName output> --order A1B2C3D4 [--event late]

Prints the text and a link that opens WhatsApp with it, already addressed to
the customer. This is how a shop without automatic messages keeps people told.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Any
from urllib.parse import quote

import boto3

from scripts.dispatch import find
from scripts.seed_products import DEFAULT_SHOP, SHOPS

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "functions"))
from message_rules import compose, event_for, events, number  # noqa: E402


def by_hand(order: dict[str, Any], event: str) -> tuple[str, str | None]:
    """The text, and the WhatsApp link when a number is known."""
    return with_link(compose(event, order, by_hand=True), order)


def with_link(text: str, order: dict[str, Any]) -> tuple[str, str | None]:
    phone = (order.get("updates") or {}).get("phone") or order["shipping"]["address"].get("phone")
    return text, f"https://wa.me/{phone.lstrip('+')}?text={quote(text)}" if phone else None


def rules_for(shop: str) -> None:
    os.environ["SHOP_RULES"] = str(SHOPS / shop)
    os.environ["SHARED_RULES"] = str(SHOPS.parent / "data")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", required=True, help="Orders table name from the stack outputs")
    parser.add_argument("--order", required=True, help="Order number, such as A1B2C3D4")
    parser.add_argument("--event", help="Which message (the one for the order's status by default)")
    parser.add_argument("--shop", default=DEFAULT_SHOP, choices=sorted(p.name for p in SHOPS.iterdir()), help="Folder in web/src/shops")
    parser.add_argument("--region", help="AWS region, if not set in your AWS profile")
    args = parser.parse_args()
    rules_for(args.shop)
    sys.stdout.reconfigure(encoding="utf-8")
    orders = find(boto3.resource("dynamodb", region_name=args.region).Table(args.table), args.order)
    if len(orders) != 1:
        parser.error(f"{len(orders)} orders have the number {args.order.upper()}")
    event = args.event or event_for(orders[0]["status"])
    fitting = [name for name, e in events().items() if orders[0]["status"] in e["when"]]
    if event not in fitting:
        parser.error(f"Order {number(orders[0])} is {orders[0]['status']}: {'use --event ' + ' or '.join(fitting) if fitting else 'there is no message for that'}")
    text, link = by_hand(orders[0], event)
    print(text)
    print(link or "This order has no phone number.")


if __name__ == "__main__":
    main()
