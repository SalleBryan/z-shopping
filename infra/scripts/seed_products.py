"""Load web/src/data/products.json into the Products table.

Usage (from the repo root):
    pnpm seed -- --table <ProductsTableName output> [--region eu-west-1]

Prices in the catalogue are whole currency units; the table stores cents.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import boto3

CATALOGUE = Path(__file__).resolve().parents[2] / "web" / "src" / "data" / "products.json"
CURRENCY = "EUR"  # Keep in step with SITE.currency in web/src/config.ts.


def to_item(product: dict) -> dict:
    return {
        "id": product["id"],
        "name": product["name"],
        "brand": product["brand"],
        "category": product["category"],
        "subcategory": product["subcategory"],
        "description": product["description"],
        "price_cents": int(product["price"]) * 100,
        "currency": CURRENCY,
        "colors": product["colors"],
        "sizes": product["sizes"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", required=True, help="Products table name from the stack outputs")
    parser.add_argument("--region", help="AWS region, if not set in your AWS profile")
    args = parser.parse_args()

    products = json.loads(CATALOGUE.read_text(encoding="utf-8"))
    table = boto3.resource("dynamodb", region_name=args.region).Table(args.table)
    with table.batch_writer(overwrite_by_pkeys=["id"]) as batch:
        for product in products:
            batch.put_item(Item=to_item(product))
    print(f"Wrote {len(products)} products to {args.table}")


if __name__ == "__main__":
    main()
