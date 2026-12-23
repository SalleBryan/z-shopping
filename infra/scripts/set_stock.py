"""Set or add to what is left of one colour and size, until the shop has its own admin pages.

Usage (from the repo root):
    pnpm stock -- --table <StockTableName output> --product jordan-11-cool-grey --color cool-grey --size 44 --add 5

--add changes the number by that much, whatever is sold meanwhile (a negative
number takes away). --set starts counting it from a number, after a count by
hand, for example. --stop stops counting it, so it is always available.
"""

from __future__ import annotations

import argparse
from typing import Any

import boto3
from botocore.exceptions import ClientError

from scripts.seed_products import DEFAULT_SHOP, SHOPS, read


def change(table: Any, product: str, variant: str, *, set_to: int | None = None, add: int | None = None) -> int | None:
    """Change one variant and give what is left, or None when it is no longer counted."""
    names = {"#left": "left", "#v": variant}
    key = {"Key": {"id": product}, "ExpressionAttributeNames": names, "ReturnValues": "UPDATED_NEW"}
    if add is not None:
        # Never below zero, and only for something already counted.
        extra = {"ConditionExpression": "#left.#v >= :least", "ExpressionAttributeValues": {":n": add, ":least": max(0, -add)}}
        result = table.update_item(**key, UpdateExpression="SET #left.#v = #left.#v + :n", **extra)
        return int(result["Attributes"]["left"][variant])
    if set_to is None:
        table.update_item(**key, UpdateExpression="REMOVE #left.#v")
        return None
    try:
        table.put_item(Item={"id": product, "left": {}}, ConditionExpression="attribute_not_exists(id)")
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    table.update_item(**key, UpdateExpression="SET #left.#v = :n", ExpressionAttributeValues={":n": set_to})
    return set_to


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", required=True, help="Stock table name from the stack outputs")
    parser.add_argument("--shop", default=DEFAULT_SHOP, choices=sorted(p.name for p in SHOPS.iterdir()), help="Folder in web/src/shops")
    parser.add_argument("--product", required=True)
    parser.add_argument("--color", required=True)
    parser.add_argument("--size", required=True)
    how = parser.add_mutually_exclusive_group(required=True)
    how.add_argument("--set", type=int, dest="set_to")
    how.add_argument("--add", type=int)
    how.add_argument("--stop", action="store_true")
    parser.add_argument("--region", help="AWS region, if not set in your AWS profile")
    args = parser.parse_args()

    product = next((p for p in read(args.shop, "products.json") if p["id"] == args.product), None)
    if not product or args.size not in product["sizes"] or args.color not in [c["id"] for c in product["colors"]]:
        parser.error(f"{args.shop} has no {args.product} in {args.color}, size {args.size}")
    if args.set_to is not None and args.set_to < 0:
        parser.error("--set cannot be below zero")
    table = boto3.resource("dynamodb", region_name=args.region).Table(args.table)
    try:
        left = change(table, args.product, f"{args.color}|{args.size}", set_to=args.set_to, add=args.add)
    except ClientError as exc:
        if exc.response["Error"]["Code"] in ("ConditionalCheckFailedException", "ValidationException"):
            parser.error("That is not counted yet (use --set), or fewer are left than you want to take away")
        raise
    print(f"{args.product}, {args.color}, size {args.size}: {'not counted' if left is None else f'{left} left'}")


if __name__ == "__main__":
    main()
