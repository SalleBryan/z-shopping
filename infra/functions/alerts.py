"""Alerts a shopper asks for on a product: POST /alerts.

  {"do": "ask", "kind": "back", "product", "color", "size", "channel", "phone", "country", "locale"}
  {"do": "ask", "kind": "price", "product", "channel", ...}
  {"do": "mine", "alerts": [{"product", "id", "key"}]}   which of them still wait
  {"do": "stop", "alert": {"product", "id", "key"}}

Nobody needs an account. Each alert is one message: alert_sender.py sends it
once the colour and size is back, or the price is low enough, and erases it with
the number at the same moment. The key that comes with an alert is kept by the
browser that asked, and is all that can stop it. A number that already waits for
the same thing keeps its turn, and nobody is given the key again.

One row per alert in the Alerts table, {"product", "id": "<kind>#<variant>#<who>"},
and one for each product somebody waits for, {"product": "#open", "id": <product>},
so the sender only looks at those. `token` is new each time somebody asks, and
`waves` says how many people were told about a variant lately.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

import terms
from alert_rules import rules
from common import BadRequest, error, logger, parse_json_body, response, shop_settings
from pieces import SIZE, SLUG
from stock import read_levels, whole
from updates import check_updates

FEATURE = "alerts"
KINDS = ("back", "price")
OPEN = "#open"
# The numbers of one phone, for the limit on them.
BY_WHO = "who"
COUNTRY = re.compile(r"^[A-Z]{2}$")
SECRET = re.compile(r"^[A-Za-z0-9_-]{22}$")
ID = re.compile(r"^(back|price)#[A-Za-z0-9|-]{0,120}#[A-Za-z0-9_-]{16}$")
MOST_ASKED = 60  # How many a browser may ask about at once.


class Refused(Exception):
    """An alert that makes no sense now. `code` tells the site why."""

    def __init__(self, code: str, message: str, **more: Any) -> None:
        super().__init__(message)
        self.code, self.more = code, more


def _table() -> Any:
    return boto3.resource("dynamodb").Table(os.environ["ALERTS_TABLE"])


def _who(phone: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(phone.encode()).digest()).decode()[:16]


def _shown(row: dict[str, Any]) -> dict[str, Any]:
    """What the browser that asked keeps of it."""
    return {k: row[k] for k in ("product", "id", "key", "kind", "variant", "at") if k in row} | ({"price": whole(row["price"])} if "price" in row else {})


def _variant(product: dict[str, Any], body: dict[str, Any]) -> str:
    color, size = body.get("color"), body.get("size")
    if not isinstance(color, str) or not SLUG.match(color) or not isinstance(size, str) or not SIZE.match(size):
        raise BadRequest("Send the 'color' and the 'size'.")
    if size not in product["sizes"] or color not in {c["id"] for c in product["colors"]}:
        raise BadRequest("The product does not come in that colour and size.")
    return f"{color}|{size}"


def ask(body: dict[str, Any], now: datetime) -> dict[str, Any]:
    if not terms.has(FEATURE):
        raise BadRequest("This shop sends no alerts.")
    terms.need_open()
    kind, product_id, country = body.get("kind"), body.get("product"), body.get("country")
    if kind not in KINDS:
        raise BadRequest(f"Send a 'kind': {' or '.join(KINDS)}.")
    if not isinstance(product_id, str) or not SLUG.match(product_id):
        raise BadRequest("Send the 'product'.")
    if not isinstance(country, str) or not COUNTRY.match(country):
        raise BadRequest("Send the 'country' as a two-letter code.")
    where = check_updates(body, country, FEATURE)
    resource = boto3.resource("dynamodb")
    product = resource.Table(os.environ["PRODUCTS_TABLE"]).get_item(Key={"id": product_id}).get("Item")
    if product is None or product.get("hidden"):
        raise BadRequest("There is no such product.")
    about: dict[str, Any]
    if kind == "back":
        variant, levels = _variant(product, body), read_levels(resource, [product_id])
        if levels.get(product_id, {}).get(variant) != 0:
            raise Refused("back", "It is not sold out.", availability={product_id: levels.get(product_id, {})})
        about = {"variant": variant}
    else:
        about = {"price": int(product["price_cents"])}
    who, table = _who(where["phone"]), _table()
    item = {"product": product_id, "id": f"{kind}#{about.get('variant', '')}#{who}"}
    if table.get_item(Key=item, ProjectionExpression="id").get("Item"):
        return {"already": True}
    if table.query(IndexName=BY_WHO, KeyConditionExpression=Key("who").eq(who), Select="COUNT")["Count"] >= rules()["mostPerPhone"]:
        raise Refused("many", "This number has too many alerts.")
    locales = [locale["id"] for locale in shop_settings()["locales"]]
    item |= about | where | {
        "who": who, "kind": kind, "country": country, "locale": body["locale"] if body.get("locale") in locales else locales[0],
        "key": secrets.token_urlsafe(16), "at": now.isoformat(), "tries": 0, "expires": int((now + timedelta(days=rules()["keptDays"])).timestamp()),
    }
    try:
        table.put_item(Item=item, ConditionExpression="attribute_not_exists(product)")
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        return {"already": True}
    # After the alert, so the sender never closes a product somebody has just asked about.
    table.update_item(
        Key={"product": OPEN, "id": product_id}, UpdateExpression="SET #token = :token",
        ExpressionAttributeNames={"#token": "token"}, ExpressionAttributeValues={":token": secrets.token_hex(6)},
    )
    return {"alert": _shown(item)}


def _own(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise BadRequest("Send alerts as objects.")
    product, alert, key = (raw.get(k) for k in ("product", "id", "key"))
    if not isinstance(product, str) or not SLUG.match(product) or not isinstance(alert, str) or not ID.match(alert) or not isinstance(key, str) or not SECRET.match(key):
        raise BadRequest("Send the 'product', 'id' and 'key' of an alert.")
    return {"product": product, "id": alert, "key": key}


def mine(body: dict[str, Any]) -> dict[str, Any]:
    """Those that still wait, among the ones this browser asked for."""
    asked = body.get("alerts")
    if not isinstance(asked, list) or not 1 <= len(asked) <= MOST_ASKED:
        raise BadRequest(f"Send 1 to {MOST_ASKED} 'alerts'.")
    keys = {(a["product"], a["id"]): a["key"] for a in map(_own, asked)}
    resource, name, found = boto3.resource("dynamodb"), os.environ["ALERTS_TABLE"], []
    request = {name: {"Keys": [{"product": p, "id": i} for p, i in keys], "ConsistentRead": True}}
    while request:
        page = resource.batch_get_item(RequestItems=request)
        found += page["Responses"].get(name, [])
        request = page.get("UnprocessedKeys")
    return {"waiting": [{"product": a["product"], "id": a["id"]} for a in found if hmac.compare_digest(a["key"], keys[a["product"], a["id"]])]}


def stop(body: dict[str, Any]) -> dict[str, Any]:
    """Erases it, with the number. One that is gone already is just as well."""
    alert = _own(body.get("alert"))
    try:
        _table().delete_item(Key={k: alert[k] for k in ("product", "id")}, ConditionExpression=Attr("key").eq(alert["key"]))
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    return {"stopped": True}


def wanted(product: str | None = None) -> dict[str, dict[str, Any]]:
    """For the shop's own pages: how many people wait for each colour and size, and at which prices others asked. Never who."""
    if not os.environ.get("ALERTS_TABLE"):
        return {}
    names = {f"#{k}": k for k in ("product", "kind", "variant", "price")}
    asked: dict[str, Any] = {"ProjectionExpression": ", ".join(names), "ExpressionAttributeNames": names}
    table = _table()
    run = table.scan if product is None else table.query
    if product is not None:
        asked["KeyConditionExpression"] = Key("product").eq(product)
    found: dict[str, dict[str, Any]] = defaultdict(lambda: {"back": defaultdict(int), "price": defaultdict(int)})
    while True:
        page = run(**asked)
        for row in page["Items"]:
            if row.get("kind") == "back":
                found[row["product"]]["back"][row["variant"]] += 1
            elif row.get("kind") == "price":
                found[row["product"]]["price"][str(whole(row["price"]))] += 1
        if "LastEvaluatedKey" not in page:
            return {p: {kind: dict(n) for kind, n in kinds.items() if n} for p, kinds in found.items()}
        asked["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        body = parse_json_body(event)
        what = body.get("do") if isinstance(body, dict) else None
        if what == "ask":
            return response(200, ask(body, datetime.now(UTC)))
        if what == "mine":
            return response(200, mine(body))
        if what == "stop":
            return response(200, stop(body))
        raise BadRequest("Say what to 'do': ask, mine or stop.")
    except BadRequest as exc:
        return error(400, str(exc))
    except terms.Suspended as exc:
        return response(409, {"error": str(exc), "code": exc.code})
    except Refused as exc:
        return response(409, {"error": str(exc), "code": exc.code, **exc.more})
    except Exception:
        logger.exception("Unhandled error in alerts handler")
        return error(500, "Something went wrong.")
