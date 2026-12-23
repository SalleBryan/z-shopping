"""Load a shop's products.json (web/src/shops/<shop>/) into its Products table,
and with --stock-table the opening numbers of its availability.json into Stock.

Usage (from the repo root):
    pnpm seed -- --table <ProductsTableName output> [--stock-table <StockTableName output>] [--shop maison-sanaga] [--region eu-west-1]

Prices in the catalogue are whole currency units; the table stores cents.
Names and descriptions keep every language (a map per field); brand is the
id from brands.json. Stock already counted for a product is left alone, so this
can be run again at any time; change it with set_stock.py.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import boto3
from botocore.exceptions import ClientError

SHOPS = Path(__file__).resolve().parents[2] / "web" / "src" / "shops"
DEFAULT_SHOP = "z-shopping"


def read(shop: str, name: str) -> Any:
    return json.loads((SHOPS / shop / name).read_text(encoding="utf-8"))


def to_item(product: dict, currency: str) -> dict:
    return {
        "id": product["id"],
        "name": product["name"],
        "brand": product["brand"],
        "category": product["category"],
        "subcategory": product["subcategory"],
        "description": product["description"],
        "price_cents": int(product["price"]) * 100,
        "currency": currency,
        **({"tag": product["tag"]} if product.get("tag") else {}),
        "colors": product["colors"],
        "sizes": product["sizes"],
    }


def to_stock(entry: dict) -> dict:
    return {"id": entry["id"], "left": {f"{v['color']}|{v['size']}": int(v["quantity"]) for v in entry["variants"]}}


def open_stock(table: Any, entries: list[dict]) -> int:
    """Start counting the products not counted yet, and say how many those were."""
    started = 0
    for entry in entries:
        try:
            table.put_item(Item=to_stock(entry), ConditionExpression="attribute_not_exists(id)")
            started += 1
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return started


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", required=True, help="Products table name from the stack outputs")
    parser.add_argument("--stock-table", help="Stock table name from the stack outputs")
    parser.add_argument("--shop", default=DEFAULT_SHOP, choices=sorted(p.name for p in SHOPS.iterdir()), help="Folder in web/src/shops")
    parser.add_argument("--region", help="AWS region, if not set in your AWS profile")
    args = parser.parse_args()

    products, currency = read(args.shop, "products.json"), read(args.shop, "shop.json")["currency"]
    table = boto3.resource("dynamodb", region_name=args.region).Table(args.table)
    with table.batch_writer(overwrite_by_pkeys=["id"]) as batch:
        for product in products:
            batch.put_item(Item=to_item(product, currency))
    print(f"Wrote {len(products)} products to {args.table}")
    if args.stock_table:
        entries = read(args.shop, "availability.json")
        started = open_stock(boto3.resource("dynamodb", region_name=args.region).Table(args.stock_table), entries)
        print(f"Started counting {started} products in {args.stock_table}; {len(entries) - started} were counted already")


if __name__ == "__main__":
    main()
