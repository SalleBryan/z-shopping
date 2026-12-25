"""Shops made from the console: what someone answered about a new one, and how far setting it up is.

A shop set up by hand has a folder in web/src/shops/. One made here is only its
answers, in the Staff table under all#shops, so making it needs no change to
the code and nothing about it is published with the code. Its files are drawn
from the answers whenever its site or its backend is built
(web/scripts/shop-made.mjs), and scripts/set_up_shop.py builds both.

Answers are the text the command `pnpm shop:new` takes, and are checked by the
same rules as in web/new-shop.mjs; web/src/lib/new-shop.cases.json holds the
examples both are tested with.
"""

from __future__ import annotations

import os
import re
import unicodedata
from datetime import datetime
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

from common import BadRequest, shared_rules

# Under this key of the Staff table, one row for each shop. No shop can be called that.
ALL = "all#shops"
ANSWERS = ("id", "name", "country", "currency", "languages", "plan", "colour", "letters", "delivery", "days")

# What the platform says when one is to be set up (z_shopping/platform_stack.py listens).
ASKED_FOR = "Shop asked for"

# Setting up: asked for; at work on its backend; done, and its site is being built; or it stopped.
ASKED, WORKING, DONE, FAILED = "asked", "working", "done", "failed"


def _letters(text: str, more: str = "") -> bool:
    return all(c in more or unicodedata.category(c)[0] == "L" or unicodedata.category(c) == "Nd" for c in text)


def wrong_in(given: dict[str, Any]) -> list[str]:
    """Which of the answers cannot be right, by their names."""
    settings, starts = shared_rules("settings")["fields"], shared_rules("new-shop")
    limits, a = starts["limits"], {k: given.get(k) if isinstance(given.get(k), str) else "" for k in ANSWERS}
    known = [x["id"] for x in shared_rules("locales")]
    languages, days = a["languages"].split(","), re.fullmatch(r"(\d{1,3})-(\d{1,3})", a["days"], re.ASCII)
    areas, letters = settings["shipping.areas"], settings["shop.emblem"]["letters"]
    wrong = {
        "id": not re.fullmatch(r"[a-z][a-z0-9]*(-[a-z0-9]+)*", a["id"]) or len(a["id"]) > limits["id"],
        "name": not 1 <= len(a["name"].strip()) <= settings["shop.name"]["max"] or any(unicodedata.category(c)[0] == "C" for c in a["name"]),
        "country": a["country"] not in shared_rules("utc-offsets")["countries"],
        "currency": a["currency"] not in shared_rules("rates")["rates"],
        "languages": any(x not in known for x in languages) or len(set(languages)) != len(languages),
        "plan": a["plan"] not in shared_rules("plans")["plans"],
        "colour": not re.fullmatch(r"#[0-9a-fA-F]{6}", a["colour"]),
        "letters": not 1 <= len(a["letters"]) <= letters or not _letters(a["letters"], "&"),
        "delivery": not re.fullmatch(r"\d{1,9}", a["delivery"], re.ASCII) or int(a["delivery"]) > areas["amount"],
        "days": not days or not int(days[1]) <= int(days[2]) <= areas["days"],
    }
    return [k for k in ANSWERS if wrong[k]]


def checked(given: Any) -> dict[str, str]:
    """The answers and nothing else, once they are all right."""
    if not isinstance(given, dict) or (wrong := wrong_in(given)):
        raise BadRequest(f"Look again at: {', '.join(wrong) if isinstance(given, dict) else 'everything'}.")
    return {k: given[k].strip() for k in ANSWERS}


def rows(table: str) -> dict[str, dict[str, Any]]:
    """Every shop made from the console, by its id."""
    asked, found = {"KeyConditionExpression": Key("shop").eq(ALL), "ConsistentRead": True}, []
    while True:
        page = boto3.resource("dynamodb").Table(table).query(**asked)
        found += page["Items"]
        if not (last := page.get("LastEvaluatedKey")):
            return {r["id"]: r for r in found}
        asked["ExclusiveStartKey"] = last


def row(table: str, shop: str) -> dict[str, Any] | None:
    return boto3.resource("dynamodb").Table(table).get_item(Key={"shop": ALL, "id": shop}, ConsistentRead=True).get("Item")


def as_settings(r: dict[str, Any]) -> dict[str, Any]:
    """What its shop.json says, as far as the console asks for it."""
    return {
        "id": r["id"], "name": r["name"], "country": r["country"], "currency": r["currency"], "plan": r["plan"], "themeSeed": r["colour"].upper(),
        "locales": [{"id": x} for x in r["languages"].split(",")],
        # Known once its site has a place on the internet.
        "url": r.get("url", ""),
    }


def note(table: str, shop: str, state: str, now: datetime, url: str = "") -> None:
    """How far setting it up is now."""
    boto3.resource("dynamodb").Table(table).update_item(
        Key={"shop": ALL, "id": shop}, ConditionExpression="attribute_exists(id)",
        UpdateExpression="SET #state = :state, #at = :at" + (", #url = :url" if url else ""),
        ExpressionAttributeNames={"#state": "state", "#at": "at", **({"#url": "url"} if url else {})},
        ExpressionAttributeValues={":state": state, ":at": now.isoformat(), **({":url": url} if url else {})},
    )


def by_itself() -> bool:
    """Whether setting up starts without anyone, or waits for whoever runs `pnpm shop:setup`."""
    return os.environ.get("SHOP_SETUP") == "on"
