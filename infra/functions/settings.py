"""What a shop changes by itself: GET /settings, and GET and POST /admin/settings.

web/src/data/settings.json says which settings those are and within what
limits. The shop's own files (web/src/shops/<shop>/) hold what it starts with;
the Settings table holds what it changed since. A change is first a draft that
only the shop sees. Publishing makes it the shop's, in a new version, and has
the site built again with it: the build asks for GET /settings, which is open
because all of it can be read on the site anyway. The photos it names are sent
as those of the products are (photos.py), and the build copies them into the site.

Until the site shows a change, an order can still rest on what it showed
before: for promiseMinutes it gets the kinder return terms, the lower delivery
price, and any way to pay that was on offer.

Rows of the table, under doc "settings":
  live         the version in force, with every setting that was ever changed;
               `promised` and `earlier` are what was in force just before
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
from itertools import pairwise
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import BotoCoreError, ClientError

import photos
import staff
import terms
from common import BadRequest, error, logger, parse_json_body, response, shared_rules, shop_file, shop_name, shop_settings
from delivery import area_problems, fold
from payment_rules import countries
from rebuild import start_update

DOC = "settings"
PERMISSION = "settings.edit"
# What an order is delivered and paid by. They name each other, so they are checked together.
SELLING = {"areas": "shipping.areas", "methods": "shipping.methods", "payments": "payments.methods", "guests": "payments.guests"}
SLUG = re.compile(r"^(?=.{1,40}$)[a-z0-9]+(-[a-z0-9]+)*$")
POSTCODE = re.compile(r"^[A-Z0-9]{1,10}$")
COLOUR = re.compile(r"^#[0-9A-Fa-f]{6}$")
TIME = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
PIECE = re.compile(r"^[a-z0-9-]{1,80}$")
# A photo among the site's own files, as the shop's files name it. The build leaves out one it does not know.
FILE = re.compile(r"^(\.\./\.\./assets|\./assets)(/[a-z0-9-]+)+\.(jpg|png|webp)$")
MAX_BODY_BYTES = 60_000


class Changed(Exception):
    """Someone else changed or published it meanwhile."""


@cache
def rules() -> dict[str, Any]:
    return json.loads((Path(os.environ.get("SHARED_RULES", "/opt")) / "settings.json").read_text(encoding="utf-8"))


@cache
def regions() -> dict[str, list[str]]:
    """The codes of each country's regions, as an address keeps them."""
    listed = json.loads(Path(os.environ.get("ADDRESS_REGIONS", "/opt/subdivisions.json")).read_text(encoding="utf-8"))
    return {country: [code for code, _name in all_of_it] for country, all_of_it in listed["countries"].items()}


def first(field: str) -> Any:
    """What the shop started with; None for something it did not have."""
    name, setting = field.split(".")
    return shop_file(name).get(setting)


# ---- Checking a value ----

def _line(spec: dict[str, Any], value: Any) -> str:
    text = " ".join(value.split()) if isinstance(value, str) else None
    if text is None or len(text) > spec["max"] or (text and "pattern" in spec and not re.search(spec["pattern"], text)):
        raise BadRequest("One of the texts is too long, or not what is asked for.")
    return text


def _words(spec: dict[str, Any], value: Any) -> dict[str, str] | None:
    """A text in every language of the shop; None for one that may be left out, and is."""
    ids = [locale["id"] for locale in shop_settings()["locales"]]
    words = {k: _line(spec, v) for k, v in value.items()} if isinstance(value, dict) else {}
    if spec.get("optional") and set(words) == set(ids) and not any(words.values()):
        return None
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
    kept = {k: v for k, v in kept.items() if v not in ("", [], None) or (v == [] and spec["fields"][k].get("orNone"))}
    if kept and any(s.get("required") and k not in kept for k, s in spec["fields"].items()):
        raise BadRequest("Something that goes with it is missing.")
    return kept or None


def _whole(value: Any, least: int, most: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not least <= value <= most:
        raise BadRequest(f"Send a whole number from {least} to {most}.")
    return value


def _several(spec: dict[str, Any], value: Any, one: Any) -> list[Any]:
    """A list of things that each have an id of their own."""
    if not isinstance(value, list) or not 1 <= len(value) <= spec["most"]:
        raise BadRequest(f"Send from 1 to {spec['most']} of them.")
    each = [one(v) for v in value]
    if len({x["id"] for x in each}) != len(each):
        raise BadRequest("Two of them have the same id.")
    return each


def _known(value: Any, required: set[str], optional: set[str] = frozenset()) -> dict[str, Any]:
    if not isinstance(value, dict) or not required <= set(value) <= required | optional:
        raise BadRequest("Something is missing, or unknown.")
    return value


def _id(value: Any) -> str:
    if not isinstance(value, str) or not SLUG.match(value):
        raise BadRequest("That is not an id.")
    return value


def _list(value: Any, most: int, one: Any, same: Any = str) -> list[str]:
    """Texts that are all different, as `same` compares them."""
    if not isinstance(value, list) or len(value) > most:
        raise BadRequest(f"Send a list of at most {most}.")
    kept = {}
    for text in map(one, value):
        kept.setdefault(same(text), text)
    return [text for key, text in kept.items() if key]


def _country(value: Any) -> str:
    if value not in countries():
        raise BadRequest("There is no such country.")
    return value


def _postcode(value: Any) -> str:
    text = re.sub(r"[\s-]", "", value).upper() if isinstance(value, str) else ""
    if not POSTCODE.match(text):
        raise BadRequest("That is not the beginning of a postcode.")
    return text


def _terms(spec: dict[str, Any], value: Any) -> dict[str, Any]:
    """What a way to deliver costs in an area, and the working days it takes."""
    _known(value, {"price", "days"}, {"freeOver"})
    if not isinstance(value["days"], list) or len(value["days"]) != 2:
        raise BadRequest("Send the shortest and the longest number of days.")
    soonest = _whole(value["days"][0], 0, spec["days"])
    free = value.get("freeOver")
    return {
        "price": _whole(value["price"], 0, spec["amount"]),
        **({} if free is None else {"freeOver": _whole(free, 1, spec["amount"])}),
        "days": [soonest, _whole(value["days"][1], soonest, spec["days"])],
    }


def _area(spec: dict[str, Any], value: Any) -> dict[str, Any]:
    _known(value, {"id", "countries", "methods"}, {"except", "regions", "cities", "postcodes"})
    if not isinstance(value["methods"], dict):
        raise BadRequest("Send the 'methods' of the area.")
    everywhere = value["countries"] == "*"
    where = "*" if everywhere else _list(value["countries"], len(countries()), _country)
    if not where:
        raise BadRequest("An area needs a country.")
    parts = {
        "except": _list(value.get("except") or [], len(countries()), _country) if everywhere else [],
        "regions": _list(value.get("regions") or [], spec["parts"], lambda v: _line(spec, v)),
        "cities": _list(value.get("cities") or [], spec["parts"], lambda v: _line(spec, v), fold),
        "postcodes": _list(value.get("postcodes") or [], spec["parts"], _postcode),
    }
    return {
        "id": _id(value["id"]), "countries": where, **{k: v for k, v in parts.items() if v},
        "methods": {_id(m): _terms(spec, terms) for m, terms in value["methods"].items()},
    }


def _method(spec: dict[str, Any], value: Any) -> dict[str, Any]:
    _known(value, {"id", "icon", "label"})
    if value["icon"] not in spec["icons"]:
        raise BadRequest("There is no such icon.")
    return {"id": _id(value["id"]), "icon": value["icon"], "label": _words(spec, value["label"])}


def _payment(spec: dict[str, Any], value: Any) -> dict[str, Any]:
    """A way to pay. Who takes the money is not the shop's to change, so an online one has to be there from the start."""
    _known(value, {"id"}, {"provider", "areas", "upTo", "first"})
    online = {m["id"]: m["online"] for m in shared_rules("payment-methods")["methods"]}
    provider = next((m.get("provider") for m in first("payments.methods") if m["id"] == value["id"]), None)
    if not isinstance(value["id"], str) or value["id"] not in online or value.get("provider") != provider or (online[value["id"]] and not provider):
        raise BadRequest("The shop cannot be paid that way.")
    areas = value.get("areas")
    areas = None if areas is None else _list(areas, spec["areas"], _id)
    if areas == []:
        raise BadRequest("Name an area, or leave them out for every one.")
    first_part = value.get("first")
    if first_part is not None and (online[value["id"]] or isinstance(first_part, bool) or first_part not in ("delivery", *spec["first"])):
        raise BadRequest("What is paid first is the delivery, or one of the shares, of an order paid on delivery.")
    return {
        "id": value["id"], **({"provider": provider} if provider else {}), **({"areas": areas} if areas else {}),
        **({} if value.get("upTo") is None else {"upTo": _whole(value["upTo"], 1, spec["amount"])}),
        **({} if first_part is None else {"first": first_part}),
    }


def _photo(value: Any) -> dict[str, str]:
    """One of the site's own files, or one that was sent."""
    if isinstance(value, dict) and len(value) == 1:
        for kind, pattern in (("src", FILE), ("photo", photos.PHOTO)):
            if isinstance(value.get(kind), str) and pattern.match(value[kind]):
                return dict(value)
    raise BadRequest("One of the photos is not known.")


def _emblem(spec: dict[str, Any], value: Any) -> dict[str, Any] | None:
    """The shop's letters, or its logo, in a frame; None for the drawing it was set up with."""
    if value is None:
        return None
    look = {"frame": "frames", "ground": "grounds", "metal": "metals"}
    letters = isinstance(value, dict) and "letters" in value
    _known(value, {*look, *(["letters"] if letters else ["photo", "fill"])})
    text = value.get("letters")
    if any(value[k] not in spec[of] for k, of in look.items()):
        raise BadRequest("There is no such emblem.")
    if letters and not (isinstance(text, str) and 1 <= len(text) <= spec["letters"] and all(c.isalpha() or c.isdecimal() or c == "&" for c in text)):
        raise BadRequest(f"Send from 1 to {spec['letters']} letters.")
    if not letters and (not isinstance(value["fill"], bool) or not isinstance(value["photo"], str) or not photos.PHOTO.match(value["photo"])):
        raise BadRequest("One of the photos is not known.")
    return {k: value[k] for k in (*look, *(("letters",) if letters else ("photo", "fill")))}


def _hours(spec: dict[str, Any], value: Any) -> dict[str, Any] | None:
    """When the shop is open, for each day from Monday; None when it never is."""
    _known(value, {"days"}, {"zone"})
    if not isinstance(value["days"], list) or len(value["days"]) != 7:
        raise BadRequest("Send the seven days of the week.")
    week = []
    for day in value["days"]:
        if not isinstance(day, list) or len(day) > spec["spans"]:
            raise BadRequest(f"A day has at most {spec['spans']} times.")
        for span in day:
            right = isinstance(span, list) and len(span) == 2 and all(isinstance(t, str) for t in span)
            if not right or not TIME.match(span[0]) or not (span[1] == "24:00" or TIME.match(span[1])) or span[0] >= span[1]:
                raise BadRequest("Send times such as 09:00 to 18:00.")
        day = sorted(day)
        if any(after[0] <= before[1] for before, after in pairwise(day)):
            raise BadRequest("Two times of one day touch each other.")
        week.append(day)
    zone = value.get("zone")
    # The site works out with it whether the shop is open, so it has to be a real one.
    if zone is not None and (not isinstance(zone, str) or shared_rules("timezones")["zones"].get(zone) != shop_settings()["country"]):
        raise BadRequest("That is not a time zone of the shop's country.")
    return {"days": week, **({"zone": zone} if zone else {})} if any(week) else None


def _piece(value: Any) -> str:
    if not isinstance(value, str) or not PIECE.match(value):
        raise BadRequest("That is not a product.")
    return value


def _department(value: Any) -> str:
    if value not in [c["id"] for c in shared_rules("taxonomy")]:
        raise BadRequest("There is no such department.")
    return value


def clean(spec: dict[str, Any], value: Any) -> Any:
    """The value as it is kept. Raises BadRequest when it is not allowed."""
    match spec["type"]:
        case "words":
            return _words(spec, value)
        case "line":
            return _words(spec, value) if spec.get("words") and isinstance(value, dict) else _line(spec, value)
        case "number":
            return _whole(value, spec["min"], spec["max"])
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
            if not spec.get("least", 0) <= len(each) <= spec["most"]:
                raise BadRequest(f"From {spec.get('least', 0)} to {spec['most']}.")
            return each
        case "group":
            kept = _group(spec, value)
            if kept is None and not spec.get("optional"):
                raise BadRequest("It cannot be empty.")
            return kept
        case "order":
            if not isinstance(value, list) or not value or len(set(map(str, value))) != len(value) or any(v not in spec["of"] for v in value):
                raise BadRequest(f"Send some of {', '.join(spec['of'])}, each once.")
            return value
        case "department":
            return _department(value)
        case "piece":
            return _piece(value)
        case "pieces":
            each = _list(value, spec["most"], _piece)
            enough = len(each) >= spec["least"] or (spec.get("orNone") and not each)
            if not enough or len(each) != len(value):
                raise BadRequest(f"Send from {spec['least']} to {spec['most']} products, each once.")
            return each
        case "photo":
            return _photo(value)
        case "colour":
            if not isinstance(value, str) or not COLOUR.match(value):
                raise BadRequest("Send a colour, such as #8F7456.")
            return value.upper()
        case "emblem":
            return _emblem(spec, value)
        case "areas":
            return _several(spec, value, lambda v: _area(spec, v))
        case "hours":
            return _hours(spec, value)
        case "methods":
            return _several(spec, value, lambda v: _method(spec, v))
        case "payments":
            return _several(spec, value, lambda v: _payment(spec, v))
    raise ValueError(f"No such type: {spec['type']}")


def check(field: Any, value: Any) -> Any:
    spec = rules()["fields"].get(field) if isinstance(field, str) else None
    if spec is None:
        raise BadRequest("That is not a setting of the shop.")
    if value is None and spec.get("optional"):
        return None
    kept = clean(spec, value)
    if kept == "" and spec.get("required"):
        raise BadRequest("It cannot be empty.")
    return None if kept == "" else kept


def together(values: dict[str, Any]) -> dict[str, Any]:
    """The same settings, or BadRequest when they do not go together: an area that is never reached, a way to pay in one that is gone."""
    areas, methods, payments = (values[SELLING[k]] for k in ("areas", "methods", "payments"))
    problems = area_problems(areas, methods, home=shop_settings()["country"], countries=countries(), regions=regions())
    if problems:
        raise BadRequest(f"The delivery areas do not work: {'; '.join(problems)}.")
    known = {a["id"] for a in areas}
    if any(not known.issuperset(p.get("areas", [])) for p in payments):
        raise BadRequest("One of the ways to pay is for an area that is not there.")
    if any("first" in p for p in payments) and not any("provider" in p for p in payments):
        raise BadRequest("What is paid first is paid online: turn on a way to do that.")
    return values


def _named(spec: dict[str, Any], value: Any, what: str) -> list[str]:
    """The products, or the photos that were sent, that a value names; `what` is "piece" or "photo"."""
    if value is None:
        return []
    match spec["type"]:
        case "piece" | "pieces" if what == "piece":
            return [value] if spec["type"] == "piece" else value
        case "photo" | "emblem" if what == "photo":
            return [value["photo"]] if "photo" in value else []
        case "group":
            return [x for k, s in spec["fields"].items() for x in _named(s, value.get(k), what)]
        case "rows":
            return [x for row in value for k, s in spec["fields"].items() for x in _named(s, row.get(k), what)]
    return []


def named(values: dict[str, Any], what: str) -> set[str]:
    return {x for field, value in values.items() if field in rules()["fields"] for x in _named(rules()["fields"][field], value, what)}


def _there(values: dict[str, Any], before: dict[str, Any]) -> None:
    """That the products and photos these name, and that were not named before, are there."""
    wanted = sorted(named(values, "piece") - named(before, "piece"))
    if wanted:
        table = os.environ["PRODUCTS_TABLE"]
        asked = {table: {"Keys": [{"id": p} for p in wanted], "ProjectionExpression": "id"}}
        found = boto3.resource("dynamodb").batch_get_item(RequestItems=asked)["Responses"].get(table, [])
        if len(found) < len(wanted):
            raise BadRequest("One of the products is not in the shop.")
    photos.check(sorted(named(values, "photo") - named(before, "photo")))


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


def _selling(changed: dict[str, Any]) -> dict[str, Any]:
    return {name: changed[field] if field in changed else first(field) for name, field in SELLING.items()}


def _earlier(live: dict[str, Any], now: datetime) -> list[dict[str, Any]]:
    return [e for e in live.get("earlier", []) if e["until"] > now.isoformat()]


def selling(now: datetime) -> list[dict[str, Any]]:
    """How the shop delivers and is paid now, then what it changed so lately that the site may still show it, newest first."""
    live = _row("live")
    return [_selling(live.get("values", {})), *_earlier(live, now)]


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
        "photos": photos.urls(sorted(named(live.get("values", {}), "photo") | named(draft.get("values", {}), "photo"))),
        "history": [{k: r[k] for k in ("version", "at", "by", "changed", "from") if k in r} for r in rows],
        # Whether publishing updates the site by itself.
        "updates": bool(os.environ.get("AMPLIFY_APP")),
    }


def _draft(change: Any, who: staff.Member, now: datetime) -> None:
    """Writes the draft that `change` makes of the settings in force and the draft so far."""
    for _ in range(3):
        live, before = every(_row("live").get("values", {})), _row("draft")
        values = {f: v for f, v in change(live, before.get("values", {})).items() if v != live[f]}
        together(live | values)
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
    _there(checked, every(_row("live").get("values", {})) | _row("draft").get("values", {}))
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
    until = (now + timedelta(minutes=rules()["promiseMinutes"])).isoformat()
    promised = {"promised": _return_terms(live, now), "promisedUntil": until}
    # The site still delivers as before, until it is built again.
    earlier = _earlier(live, now)
    if any(field in draft["values"] for field in SELLING.values()):
        earlier = [_selling(live.get("values", {})) | {"until": until}, *earlier][:rules()["earlier"]]
    promised |= {"earlier": earlier} if earlier else {}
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


def _tell_name() -> None:
    """Notes what the shop is called now for the console of every shop, which names it in invitations (console.py)."""
    try:
        staff.call_shop(os.environ["SHOP"], shop_name())
    except (BotoCoreError, ClientError):  # What was published stands; the next publication tells it again.
        logger.exception("Could not tell the console the shop's name")


ACTIONS = {"save": save, "discard": discard, "restore": restore, "publish": publish}


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    if event.get("source") == terms.SOURCE:
        # The platform changed the shop's plan, or suspended or reopened it: its pages were built with what it was.
        return {"started": start_update("The shop's terms changed")}
    try:
        if not event["requestContext"]["http"]["path"].endswith("/admin/settings"):
            live = _row("live")
            known = {f: v for f, v in live.get("values", {}).items() if f in rules()["fields"]}
            return response(200, {"version": live.get("version", 0), "values": known, "photos": photos.urls(sorted(named(known, "photo")))} | terms.now())
        now = datetime.now(UTC)
        who = staff.enter(event, os.environ["SHOP"], now)
        who.need(PERMISSION)
        if event["requestContext"]["http"]["method"] == "GET":
            return response(200, state())
        body = parse_json_body(event, MAX_BODY_BYTES)
        what = body.get("do") if isinstance(body, dict) else None
        if what == "photo":
            return response(200, photos.new(body.get("type")))
        if not isinstance(what, str) or (what != "update" and what not in ACTIONS):
            raise BadRequest("Say what to 'do'.")
        if what in ACTIONS:
            ACTIONS[what](who, body, now)
        if what == "publish":
            _tell_name()
        logger.info("Settings: %s by %s", what, who.id)
        started = {"started": start_update("The shop's settings changed")} if what in ("publish", "update") else {}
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
