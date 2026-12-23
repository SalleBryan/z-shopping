"""What a shop changes by itself: GET /settings, and GET and POST /admin/settings.

web/src/data/settings.json says which settings those are and within what
limits. The shop's own files (web/src/shops/<shop>/) hold what it starts with;
the Settings table holds what it changed since. A change is first a draft that
only the shop sees. Publishing makes it the shop's, in a new version, and has
the site built again with it: the build asks for GET /settings, which is open
because all of it can be read on the site anyway.

Rows of the table, under doc "settings":
  live         the version in force, with every setting that was ever changed
  draft        what is changed but not published; `rev` is new at each change
  v#<number>   each version, as it was
"""

from __future__ import annotations

import json
import os
import re
import secrets
from datetime import UTC, datetime, timedelta
from functools import cache
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import BotoCoreError, ClientError

import staff
from common import BadRequest, error, logger, parse_json_body, response, shop_settings

DOC = "settings"
PERMISSION = "settings.edit"


class Changed(Exception):
    """Someone else changed or published it meanwhile."""


@cache
def rules() -> dict[str, Any]:
    return json.loads((Path(os.environ.get("SHARED_RULES", "/opt")) / "settings.json").read_text(encoding="utf-8"))


@cache
def _shop_file(name: str) -> dict[str, Any]:
    return json.loads((Path(os.environ.get("SHOP_RULES", "/opt")) / f"{name}.json").read_text(encoding="utf-8"))


def first(field: str) -> Any:
    """What the shop started with; None for something it did not have."""
    name, setting = field.split(".")
    return _shop_file(name).get(setting)


# ---- Checking a value ----

def _line(spec: dict[str, Any], value: Any) -> str:
    text = " ".join(value.split()) if isinstance(value, str) else None
    if text is None or len(text) > spec["max"] or (text and "pattern" in spec and not re.search(spec["pattern"], text)):
        raise BadRequest("One of the texts is too long, or not what is asked for.")
    return text


def _words(spec: dict[str, Any], value: Any) -> dict[str, str]:
    """A text in every language of the shop."""
    ids = [locale["id"] for locale in shop_settings()["locales"]]
    words = {k: _line(spec, v) for k, v in value.items()} if isinstance(value, dict) else {}
    if set(words) != set(ids) or not all(words.values()):
        raise BadRequest("Write it in every language of the shop.")
    return {k: words[k] for k in ids}


def _group(spec: dict[str, Any], value: Any) -> dict[str, Any] | None:
    """Several values that belong together, without the empty ones; None when all are."""
    if value is None:
        value = {}
    if not isinstance(value, dict) or not set(value) <= set(spec["fields"]):
        raise BadRequest("There is something unknown in it.")
    kept = {k: clean(s, value[k]) for k, s in spec["fields"].items() if value.get(k) is not None}
    kept = {k: v for k, v in kept.items() if v not in ("", [], None)}
    if kept and any(s.get("required") and k not in kept for k, s in spec["fields"].items()):
        raise BadRequest("Something that goes with it is missing.")
    return kept or None


def clean(spec: dict[str, Any], value: Any) -> Any:
    """The value as it is kept. Raises BadRequest when it is not allowed."""
    match spec["type"]:
        case "words":
            return _words(spec, value)
        case "line":
            return _words(spec, value) if spec.get("words") and isinstance(value, dict) else _line(spec, value)
        case "number":
            if isinstance(value, bool) or not isinstance(value, int) or not spec["min"] <= value <= spec["max"]:
                raise BadRequest(f"Send a whole number from {spec['min']} to {spec['max']}.")
            return value
        case "choice":
            if value not in spec["of"]:
                raise BadRequest(f"Send one of {', '.join(spec['of'])}.")
            return value
        case "choices":
            if not isinstance(value, list) or not value or any(v not in spec["of"] for v in value):
                raise BadRequest(f"Send some of {', '.join(spec['of'])}.")
            return [v for v in spec["of"] if v in value]
        case "lines" | "rows":
            if not isinstance(value, list) or len(value) > 2 * spec["most"]:
                raise BadRequest("Send a list.")
            each = [_line(spec, v) if spec["type"] == "lines" else _group(spec, v) for v in value]
            each = [v for v in each if v]
            if len(each) > spec["most"]:
                raise BadRequest(f"At most {spec['most']}.")
            return each
        case "group":
            kept = _group(spec, value)
            if kept is None and not spec.get("optional"):
                raise BadRequest("It cannot be empty.")
            return kept
    raise ValueError(f"No such type: {spec['type']}")


def check(field: Any, value: Any) -> Any:
    spec = rules()["fields"].get(field) if isinstance(field, str) else None
    if spec is None:
        raise BadRequest("That is not a setting of the shop.")
    return clean(spec, value)


# ---- What is in force ----

def _table() -> Any:
    return boto3.resource("dynamodb").Table(os.environ["SETTINGS_TABLE"])


def _row(name: str) -> dict[str, Any]:
    return _plain(_table().get_item(Key={"doc": DOC, "id": name}, ConsistentRead=True).get("Item") or {})


def _plain(value: Any) -> Any:
    """Without DynamoDB's own numbers, so values compare with those in the files."""
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return int(value) if hasattr(value, "to_integral_value") else value


def every(changed: dict[str, Any]) -> dict[str, Any]:
    """Every setting: what it was changed to, or what the shop started with."""
    return {field: changed[field] if field in changed else first(field) for field in rules()["fields"]}


def kinder(a: dict[str, Any], b: dict[str, Any]) -> dict[str, Any]:
    """Of two sets of return terms, whatever is better for the customer."""
    return {
        "days": max(a["days"], b["days"]),
        "refundDays": min(a["refundDays"], b["refundDays"]),
        "sendBack": "shop" if "shop" in (a["sendBack"], b["sendBack"]) else "customer",
        "outcomes": [o for o in rules()["fields"]["returns.outcomes"]["of"] if o in a["outcomes"] or o in b["outcomes"]],
    }


def _return_terms(live: dict[str, Any], now: datetime) -> dict[str, Any]:
    changed = live.get("values", {})
    own = {k: changed.get(f"returns.{k}", first(f"returns.{k}")) for k in ("days", "refundDays", "sendBack", "outcomes")}
    # The site still shows what was in force before, until it is built again.
    return kinder(own, live["promised"]) if live.get("promisedUntil", "") > now.isoformat() else own


def return_terms(now: datetime) -> dict[str, Any]:
    """The shop's own terms for an order placed now. It keeps them, whatever the shop changes later."""
    return _return_terms(_row("live"), now)


# ---- What the shop does ----

def state() -> dict[str, Any]:
    rows = _plain(_table().query(
        KeyConditionExpression=Key("doc").eq(DOC) & Key("id").begins_with("v#"), ScanIndexForward=False, Limit=rules()["historySize"],
    )["Items"])
    live, draft = _row("live"), _row("draft")
    return {
        "version": live.get("version", 0),
        "values": every(live.get("values", {})),
        **({k: live[k] for k in ("at", "by") if k in live}),
        **({"draft": {k: draft[k] for k in ("values", "rev", "at", "by")}} if draft else {}),
        "history": [{k: r[k] for k in ("version", "at", "by", "changed", "from") if k in r} for r in rows],
        # Whether publishing updates the site by itself.
        "updates": bool(os.environ.get("AMPLIFY_APP")),
    }


def _draft(change: Any, who: staff.Member, now: datetime) -> None:
    """Writes the draft that `change` makes of the settings in force and the draft so far."""
    for _ in range(3):
        live, before = every(_row("live").get("values", {})), _row("draft")
        values = {f: v for f, v in change(live, before.get("values", {})).items() if v != live[f]}
        same = Attr("rev").eq(before["rev"]) if before else Attr("rev").not_exists()
        key = {"doc": DOC, "id": "draft"}
        try:
            if values:
                _table().put_item(Item=key | {"values": values, "rev": secrets.token_hex(6), "at": now.isoformat(), "by": who.name, "byId": who.id}, ConditionExpression=same)
            elif before:
                _table().delete_item(Key=key, ConditionExpression=same)
            return
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    raise Changed


def save(who: staff.Member, body: dict[str, Any], now: datetime) -> None:
    given = body.get("values")
    if not isinstance(given, dict) or not given:
        raise BadRequest("Send the 'values' that change.")
    checked = {field: check(field, value) for field, value in given.items()}
    _draft(lambda _live, before: before | checked, who, now)


def discard(who: staff.Member, _body: dict[str, Any], now: datetime) -> None:
    _draft(lambda _live, _before: {}, who, now)


def restore(who: staff.Member, body: dict[str, Any], now: datetime) -> None:
    """Puts an earlier version in the draft, to be looked at and published like any other change."""
    version = body.get("version")
    if isinstance(version, bool) or not isinstance(version, int) or version < 0:
        raise BadRequest("Send a 'version'.")
    # Before the first one, the shop was as its files say.
    old = _row(f"v#{version:08d}") if version else {"values": {}}
    if not old:
        raise BadRequest("There is no such version.")
    _draft(lambda _live, _before: every(old["values"]), who, now)


def publish(who: staff.Member, body: dict[str, Any], now: datetime) -> None:
    live, draft = _row("live"), _row("draft")
    if not draft or draft["rev"] != body.get("rev"):
        raise Changed  # Only what they saw is published.
    version, values = live.get("version", 0) + 1, live.get("values", {}) | draft["values"]
    row = {"doc": DOC, "version": version, "values": values, "at": now.isoformat(), "by": who.name, "byId": who.id}
    promised = {"promised": _return_terms(live, now), "promisedUntil": (now + timedelta(minutes=rules()["promiseMinutes"])).isoformat()}
    name = os.environ["SETTINGS_TABLE"]
    try:
        boto3.resource("dynamodb").meta.client.transact_write_items(TransactItems=[
            {"Put": {"TableName": name, "Item": row | promised | {"id": "live"}} | (
                {"ConditionExpression": "#v = :was", "ExpressionAttributeNames": {"#v": "version"}, "ExpressionAttributeValues": {":was": version - 1}}
                if live else {"ConditionExpression": "attribute_not_exists(id)"})},
            {"Put": {"TableName": name, "Item": row | {"id": f"v#{version:08d}", "changed": sorted(draft["values"])}, "ConditionExpression": "attribute_not_exists(id)"}},
            {"Delete": {"TableName": name, "Key": {"doc": DOC, "id": "draft"}, "ConditionExpression": "rev = :rev", "ExpressionAttributeValues": {":rev": draft["rev"]}}},
        ])
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            raise Changed from exc
        raise


def start_update() -> bool:
    """Has the site built again, with the settings in force. It is saved either way, so a failure here can be tried again."""
    app = os.environ.get("AMPLIFY_APP")
    if not app:
        return False
    try:
        boto3.client("amplify").start_job(appId=app, branchName=os.environ["AMPLIFY_BRANCH"], jobType="RELEASE", jobReason="The shop's settings changed")
    except (BotoCoreError, ClientError):
        logger.exception("The site could not be updated")
        return False
    return True


ACTIONS = {"save": save, "discard": discard, "restore": restore, "publish": publish}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    try:
        if not event["requestContext"]["http"]["path"].endswith("/admin/settings"):
            live = _row("live")
            known = {f: v for f, v in live.get("values", {}).items() if f in rules()["fields"]}
            return response(200, {"version": live.get("version", 0), "values": known})
        now = datetime.now(UTC)
        who = staff.enter(event, os.environ["SHOP"], now)
        who.need(PERMISSION)
        if event["requestContext"]["http"]["method"] == "GET":
            return response(200, state())
        body = parse_json_body(event)
        what = body.get("do") if isinstance(body, dict) else None
        if not isinstance(what, str) or (what != "update" and what not in ACTIONS):
            raise BadRequest("Say what to 'do'.")
        if what in ACTIONS:
            ACTIONS[what](who, body, now)
        logger.info("Settings: %s by %s", what, who.id)
        started = {"started": start_update()} if what in ("publish", "update") else {}
        return response(200, state() | started)
    except BadRequest as exc:
        return error(400, str(exc))
    except staff.NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except Changed:
        return response(409, {"error": "Someone changed this meanwhile.", "code": "changed"})
    except Exception:
        logger.exception("Unhandled error in settings handler")
        return error(500, "Something went wrong.")
