"""See what customers send back, and take each return to its next step, until the shop has its own admin pages.

Usage (from the repo root):
    pnpm returns -- --table <OrdersTableName output>                           every return still open
    pnpm returns -- --table ... --order A1B2C3D4                               one order's returns
    pnpm returns -- --table ... --order A1B2C3D4 --accept "How to send it back"
    pnpm returns -- --table ... --stock <StockTableName output> --order A1B2C3D4 --received
    ... --refunded, --exchanged or --refuse "Why"

The customer sees the new step, and what you wrote, on the order's page. No
money moves here: give it back first, on the provider's site or in cash, then
use --refunded. Pieces go back on sale with --refunded or --exchanged, except
damaged ones; add --not-for-sale to keep all of them out.
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr

from scripts.dispatch import find
from scripts.message import rules_for, with_link
from scripts.seed_products import DEFAULT_SHOP, SHOPS

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "functions"))
from common import BadRequest  # noqa: E402
from message_rules import compose_return, number  # noqa: E402
from return_rules import refund_by, steps  # noqa: E402
from returns import NotAllowed, move  # noqa: E402
from stock import Changed  # noqa: E402

STEPS = {"accept": "ACCEPTED", "received": "RECEIVED", "refunded": "REFUNDED", "exchanged": "EXCHANGED", "refuse": "REFUSED"}


def is_open(ret: dict[str, Any]) -> bool:
    return bool(steps()[ret["status"]]["next"])


def with_open_returns(table: Any) -> list[dict[str, Any]]:
    """Orders with a return that waits for something, the longest wait first."""
    query: dict[str, Any] = {"FilterExpression": Attr("returns").exists()}
    found: list[dict[str, Any]] = []
    while True:
        page = table.scan(**query)
        found += [o for o in page["Items"] if any(map(is_open, o["returns"]))]
        if "LastEvaluatedKey" not in page:
            return sorted(found, key=lambda o: min(r["history"][-1]["at"] for r in o["returns"] if is_open(r)))
        query["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def describe(order: dict[str, Any], ret: dict[str, Any]) -> str:
    """A return in a few lines: what comes back and why, what is owed and by when."""
    lines = [f"Order {number(order)}, return {ret['id']}: {ret['status']} since {ret['history'][-1]['at'][:10]}. The {ret['sendBack']} pays for the way back."]
    for item in ret["items"]:
        to = f", for {item['to']['color']} {item['to']['size']}" if "to" in item else ""
        lines.append(f"  {item['quantity']} x {item['productId']} {item['color']} {item['size']}: {item['reason']}{to}")
    if "note" in ret:
        lines.append(f"  The customer says: {ret['note']}")
    if "refund" in ret:
        by = refund_by(order, ret) if is_open(ret) else None
        way = (order.get("payment") or {}).get("method", "no payment recorded")
        lines.append(f"  Money back: {ret['refund']['amount']} {ret['refund']['currency']} ({way})" + (f", by {by.isoformat()}" if by else ""))
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", required=True, help="Orders table name from the stack outputs")
    parser.add_argument("--stock", help="Stock table name from the stack outputs, needed to change a return")
    parser.add_argument("--order", help="Order number, such as A1B2C3D4")
    parser.add_argument("--return", dest="id", help="Which return of that order (the only open one by default)")
    parser.add_argument("--shop", default=DEFAULT_SHOP, choices=sorted(p.name for p in SHOPS.iterdir()), help="Folder in web/src/shops")
    parser.add_argument("--region", help="AWS region, if not set in your AWS profile")
    parser.add_argument("--not-for-sale", action="store_true", help="Keep the pieces out of the stock")
    step = parser.add_mutually_exclusive_group()
    step.add_argument("--accept", metavar="HOW", help="Tell the customer how to send it back")
    step.add_argument("--received", action="store_true", help="The pieces are at the shop")
    step.add_argument("--refunded", action="store_true", help="The money was given back")
    step.add_argument("--exchanged", action="store_true", help="The new pieces were sent")
    step.add_argument("--refuse", metavar="WHY", help="Say why it cannot be taken back")
    args = parser.parse_args()
    rules_for(args.shop)
    sys.stdout.reconfigure(encoding="utf-8")

    chosen = next((name for name in STEPS if getattr(args, name)), None)
    if chosen and not (args.order and args.stock):
        parser.error(f"--{chosen} also needs --order and --stock")
    resource = boto3.resource("dynamodb", region_name=args.region)
    table = resource.Table(args.table)
    orders = find(table, args.order) if args.order else with_open_returns(table)
    if args.order and len(orders) != 1:
        parser.error(f"{len(orders)} orders have the number {args.order.upper()}")
    if not chosen:
        shown = [describe(o, r) for o in orders for r in o.get("returns", []) if args.order or is_open(r)]
        print("\n".join(shown) or "No returns.")
        return

    order, waiting = orders[0], [r["id"] for r in orders[0].get("returns", []) if is_open(r)]
    if args.id is None and len(waiting) != 1:
        parser.error(f"This order has {len(waiting)} open returns" + (f": use --return {' or '.join(waiting)}" if waiting else ""))
    os.environ |= {"ORDERS_TABLE": args.table, "STOCK_TABLE": args.stock}
    said = getattr(args, chosen)
    try:
        order = move(
            resource, order, args.id or waiting[0], STEPS[chosen], datetime.now(UTC),
            note=said if isinstance(said, str) else "", resell=not args.not_for_sale,
        )
    except (NotAllowed, BadRequest) as why:
        parser.error(str(why))
    except Changed:
        parser.error("The order has just changed. Run this again.")
    print(describe(order, next(r for r in order["returns"] if r["id"] == (args.id or waiting[0]))))
    text, link = with_link(compose_return(STEPS[chosen], order), order)
    print(f"\nTo tell the customer:\n{text}")
    print(link or "This order has no phone number.")


if __name__ == "__main__":
    main()
