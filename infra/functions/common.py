"""Helpers shared by the Lambda handlers."""

from __future__ import annotations

import json
import logging
import os
import re
from decimal import Decimal
from functools import cache
from pathlib import Path
from typing import Any

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

MAX_BODY_BYTES = 10_000


class BadRequest(Exception):
    """A client error whose message is safe to return to the caller."""


@cache
def shop_file(name: str) -> Any:
    """One of the shop's own files, from its rules layer."""
    return json.loads((Path(os.environ.get("SHOP_RULES", "/opt")) / f"{name}.json").read_text(encoding="utf-8"))


@cache
def shared_rules(name: str) -> Any:
    """One of the files every shop shares (web/src/data/), from its rules layer."""
    return json.loads((Path(os.environ.get("SHARED_RULES", "/opt")) / f"{name}.json").read_text(encoding="utf-8"))


def shop_settings() -> dict[str, Any]:
    return shop_file("shop")


def shop_name() -> str:
    """What the shop is called now: the name it published (settings.py), or the one it was set up with."""
    if table := os.environ.get("SETTINGS_TABLE"):
        live = boto3.resource("dynamodb").Table(table).get_item(Key={"doc": "settings", "id": "live"}).get("Item", {})
        if name := live.get("values", {}).get("shop.name"):
            return name
    return shop_settings()["name"]


def _default(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    raise TypeError(f"Cannot serialise {type(value).__name__}")


def response(status: int, body: Any) -> dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {
            "content-type": "application/json",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
        },
        "body": json.dumps(body, default=_default),
    }


def error(status: int, message: str) -> dict[str, Any]:
    return response(status, {"error": message})


def parse_json_body(event: dict[str, Any], limit: int = MAX_BODY_BYTES) -> Any:
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raise BadRequest("Send the body as plain JSON.")
    if len(raw.encode()) > limit:
        raise BadRequest("Request body is too large.")
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise BadRequest("Request body is not valid JSON.") from exc


# Sortable by time, unique by the random suffix.
ORDER_ID = re.compile(r"^[0-9]{8}T[0-9]{6}-[0-9a-f]{12}$")


def user_id(event: dict[str, Any]) -> str | None:
    """The Cognito user id (`sub`) that API Gateway's JWT authorizer verified."""
    claims = event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims", {})
    sub = claims.get("sub")
    return sub if isinstance(sub, str) and sub else None
