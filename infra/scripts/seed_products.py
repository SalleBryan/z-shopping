"""Load a shop's products.json (web/src/shops/<shop>/) into its Products table,
and with --stock-table the opening numbers of its availability.json into Stock.

Usage (from the repo root):
    pnpm seed -- --table <ProductsTableName output> [--stock-table <StockTableName output>] [--shop maison-sanaga] [--region eu-west-1]

Prices in the catalogue are whole currency units; the table stores cents.
Names and descriptions keep every language (a map per field); brand is the
id from brands.json. Stock already counted for a product is left alone, and so is
whatever staff changed on the Products page, so this can be run again at any time.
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
        # Where they are in the site's own files.
        "images": product["images"],
        **({"measures": product["measures"]} if product.get("measures") else {}),
    }


def load(table: Any, products: list[dict], currency: str) -> int:
    """Write the products, and say how many kept what staff changed about them."""
    kept = 0
    for product in products:
        item = to_item(product, currency)
        try:
            table.put_item(Item=item, ConditionExpression="attribute_not_exists(rev)")
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
            sets = {k: v for k, v in item.items() if k not in ("id", "price_cents")}
            gone = [k for k in ("tag", "measures") if k not in sets]
            try:
                table.update_item(
                    Key={"id": item["id"]}, UpdateExpression="SET " + ", ".join(f"#{k} = :{k}" for k in sets) + (" REMOVE " + ", ".join(f"#{k}" for k in gone) if gone else ""),
                    ConditionExpression="attribute_not_exists(edition)",
                    ExpressionAttributeNames={f"#{k}": k for k in (*sets, *gone)}, ExpressionAttributeValues={f":{k}": v for k, v in sets.items()},
                )
            except ClientError as again:  # Its texts and photos were edited too, so all of it stays.
                if again.response["Error"]["Code"] != "ConditionalCheckFailedException":
                    raise
            kept += 1
    return kept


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
    kept = load(boto3.resource("dynamodb", region_name=args.region).Table(args.table), products, currency)
    print(f"Wrote {len(products)} products to {args.table}; {kept} kept what staff changed")
    if args.stock_table:
        entries = read(args.shop, "availability.json")
        started = open_stock(boto3.resource("dynamodb", region_name=args.region).Table(args.stock_table), entries)
        print(f"Started counting {started} products in {args.stock_table}; {len(entries) - started} were counted already")


if __name__ == "__main__":
    main()
