"""Send an order out with a courier, as the shop's own pages do (functions/admin.py).

Usage (from the repo root):
    pnpm dispatch -- --table <OrdersTableName output> --order A1B2C3D4

Prints the link to give the courier who carries it. The customer sees their
handover code on the order's page from then on. Run it again for the same order
to change courier: the first link and code then stop working.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr

from scripts.seed_products import DEFAULT_SHOP, SHOPS, read

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "functions"))
from handover import CannotLeave, send_out  # noqa: E402


def find(table: Any, number: str) -> list[dict[str, Any]]:
    """The orders with this number, as shoppers see it (the start of the id's random part)."""
    query: dict[str, Any] = {"FilterExpression": Attr("orderId").contains(f"-{number.lower()}") & Attr("status").exists()}
    found: list[dict[str, Any]] = []
    while True:
        page = table.scan(**query)
        found += page["Items"]
        if "LastEvaluatedKey" not in page:
            return found
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", required=True, help="Orders table name from the stack outputs")
    parser.add_argument("--order", required=True, help="Order number, such as A1B2C3D4")
    parser.add_argument("--shop", default=DEFAULT_SHOP, choices=sorted(p.name for p in SHOPS.iterdir()), help="Folder in web/src/shops")
    parser.add_argument("--locale", help="Language of the courier's page (the shop's first one by default)")
    parser.add_argument("--region", help="AWS region, if not set in your AWS profile")
    args = parser.parse_args()

    settings = read(args.shop, "shop.json")
    locales = [locale["id"] for locale in settings["locales"]]
    if args.locale and args.locale not in locales:
        parser.error(f"--locale is one of {', '.join(locales)}")
    if not re.fullmatch(r"[0-9A-Fa-f]{8}", args.order):
        parser.error("--order is the 8 characters shown as the order's number")
    os.environ["SHOP_RULES"] = str(SHOPS / args.shop)

    table = boto3.resource("dynamodb", region_name=args.region).Table(args.table)
    orders = find(table, args.order)
    if len(orders) != 1:
        parser.error(f"{len(orders)} orders have the number {args.order.upper()}")
    try:
        token = send_out(table, orders[0])
    except CannotLeave as why:
        parser.error(f"Order {args.order.upper()} cannot be sent out ({why})")
    print(f"Order {args.order.upper()} is on its way. To tell the customer yourself, run pnpm message with the same --table and --order.")
    print("Give this link to the courier only:")
    # After a #, the secret stays in the browser: it is never sent as part of an address.
    print(f"{settings['url'].rstrip('/')}/{args.locale or locales[0]}/courier/#{token}")


if __name__ == "__main__":
    main()
