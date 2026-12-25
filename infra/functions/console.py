"""The people who run shops: GET /me, GET and POST /shops and /updates, and GET and POST /shops/{shop} and /shops/{shop}/team.

One API for every shop, on accounts apart from the customers'. staff.py says
who may do what. An owner invites people, changes their role and removes them;
the platform's own people can only name an owner for a shop that has none yet.
Nobody changes their own access, nor gives more than they have, and the last
owner who has signed in stays. Each change is written with a line of the log,
in one transaction.

GET /shops is for the platform's people: how far each shop is, from who works
there and from what its site says of itself (web/src/pages/shop-status.json.ts).
Nothing of its orders or customers is in it. GET /shops/{shop} adds what the
platform did there, and POST changes its plan, suspends it or reopens it
(terms.py), which counts at once for its APIs; its site is told, and follows
once it has been built again.

POST /shops makes a new shop out of the answers of whoever sets it up
(new_shop.py). Building its site and backend is not done here: this only says
that it is asked for, and whatever builds it writes down how far it is.

GET /updates gives the versions there are and which shop is on which; POST
brings shops to the newest, or one back to the version before (versions.py). A
version goes to one shop first, and to the others once that one runs on it.
"""

from __future__ import annotations

import html
import json
import os
import re
import secrets
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from functools import cache
from http.client import HTTPException
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import BotoCoreError, ClientError

import new_shop
import staff
import terms
import versions
from common import BadRequest, error, logger, parse_json_body, response, shared_rules, user_id
from staff import PLATFORM, Member, NotYours, cans, role_of, rules

PLACE = re.compile(r"[a-z0-9]{1,16}")
EMAIL = re.compile(r"[^\s@<>\"]{1,64}@[^\s@<>\"]+\.[^\s@<>\"]{2,}")
INVITED, ACTIVE = "invited", "active"
COLOUR = re.compile(r"#[0-9a-fA-F]{6}")
# What a site says of itself: how long it may take, how much of it is read, and how large an emblem is passed on.
SITE_SECONDS, SITE_BYTES, EMBLEM_LENGTH = 3, 100_000, 40_000


class Changed(Exception):
    """Someone else changed it meanwhile, or it would leave the shop without an owner."""


class Taken(Exception):
    """Another shop has this short name."""


@cache
def _with_a_folder() -> dict[str, dict[str, Any]]:
    folder = Path(os.environ.get("SHOPS_DATA", "/opt/shops"))
    return {p.parent.name: json.loads(p.read_text(encoding="utf-8")) for p in sorted(folder.glob("*/shop.json"))}


@cache
def shops() -> dict[str, dict[str, Any]]:
    """Every shop there is: from the shop.json of each, and those made here. Read once for each request."""
    table = os.environ.get("STAFF_TABLE")
    made = new_shop.rows(table) if table else {}
    return {shop: new_shop.as_settings(r) | {"made": r} for shop, r in made.items()} | _with_a_folder()


def _text(raw: Any, longest: int, what: str) -> str:
    text = " ".join(raw.split()) if isinstance(raw, str) else ""
    if not 1 <= len(text) <= longest:
        raise BadRequest(f"Send {what}.")
    return text


# ---- Writing ----

def _write(shop: str, changes: list[dict[str, Any]], who: Member | None, line: dict[str, Any], now: datetime, *, owners: int = 0, none_yet: bool = False) -> None:
    """Changes with their line of the log. `owners` is how many owners who signed in are added or taken away."""
    table = os.environ["STAFF_TABLE"]
    counter: dict[str, Any] = {"TableName": table, "Key": {"shop": shop, "id": "owners"}, "ExpressionAttributeNames": {"#n": "n"}}
    if none_yet:
        changes = [*changes, {"ConditionCheck": counter | {"ConditionExpression": "attribute_not_exists(#n) OR #n = :none", "ExpressionAttributeValues": {":none": 0}}}]
    elif owners > 0:
        changes = [*changes, {"Update": counter | {"UpdateExpression": "ADD #n :one", "ExpressionAttributeValues": {":one": 1}}}]
    elif owners < 0:
        changes = [*changes, {"Update": counter | {"UpdateExpression": "ADD #n :less", "ConditionExpression": "#n > :one", "ExpressionAttributeValues": {":less": -1, ":one": 1}}}]
    entry = {"shop": shop, "id": f"log#{now.isoformat()}#{secrets.token_hex(3)}", "at": now.isoformat(), **({"by": who.name, "byId": who.id, **({"platform": True} if who.platform else {})} if who else {}), **line}
    try:
        boto3.resource("dynamodb").meta.client.transact_write_items(TransactItems=[*changes, {"Put": {"TableName": table, "Item": entry}}])
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            raise Changed from exc
        raise


def _seen_now(person: dict[str, Any], sets: dict[str, Any]) -> dict[str, Any]:
    """An update of someone, if they are still as they were read."""
    return {"Update": {
        "TableName": os.environ["STAFF_TABLE"], "Key": {"shop": person["shop"], "id": person["id"]},
        "UpdateExpression": "SET " + ", ".join(f"#{k} = :{k}" for k in sets),
        "ConditionExpression": "#role = :was AND #status = :state",
        "ExpressionAttributeNames": {f"#{k}": k for k in {*sets, "role", "status"}},
        "ExpressionAttributeValues": {f":{k}": v for k, v in sets.items()} | {":was": person["role"], ":state": person["status"]},
    }}


# ---- Accounts ----

def _pool() -> tuple[Any, str]:
    return boto3.client("cognito-idp"), os.environ["STAFF_POOL"]


def _account(email: str, name: str, about: str) -> tuple[str, bool]:
    """The account of an email, and whether it was there before. A new one is written to, with a first password."""
    cognito, pool = _pool()
    attributes = [{"Name": k, "Value": v} for k, v in (("email", email), ("email_verified", "true"), ("name", name), ("custom:invite", about))]
    try:
        user, known = cognito.admin_create_user(UserPoolId=pool, Username=email, UserAttributes=attributes, DesiredDeliveryMediums=["EMAIL"])["User"], False
    except cognito.exceptions.UsernameExistsException:
        user, known = cognito.admin_get_user(UserPoolId=pool, Username=email), True
    return next(a["Value"] for a in user.get("Attributes", user.get("UserAttributes", [])) if a["Name"] == "sub"), known


def _forget(person: str, shop: str) -> None:
    """Closes the account of someone who worked in no other shop than this one."""
    left = boto3.resource("dynamodb").Table(os.environ["STAFF_TABLE"]).query(IndexName="person", KeyConditionExpression=Key("person").eq(person))["Items"]
    # The index is a moment behind, so it may still have the row just taken away.
    if all(r["shop"] == shop for r in left):
        cognito, pool = _pool()
        try:
            cognito.admin_delete_user(UserPoolId=pool, Username=person)
        except cognito.exceptions.UserNotFoundException:
            pass


def invitation(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Cognito asks what to write to someone who was just invited."""
    if event["triggerSource"] != "CustomMessage_AdminCreateUser":
        return event
    shops.cache_clear()
    asked, about = event["request"], event["request"]["userAttributes"]
    shop_id, _, locale = about.get("custom:invite", "").partition("|")
    shop, words = shops().get(shop_id), rules()["invitation"]
    if shop is None:
        return event
    if locale not in words["text"]:
        locale = next(iter(words["text"]))
    values = {
        "shop": staff.called(shop_id, shop["name"]), "name": about.get("name", ""), "days": str(rules()["inviteDays"]),
        "link": f"{shop['url'].rstrip('/')}/{locale}/admin/sign-in/",
        # Cognito puts the real ones in place of these.
        "email": asked["usernameParameter"], "password": asked["codeParameter"],
    }
    fill = lambda text, safe: re.sub(r"\{(\w+)\}", lambda m: safe(values[m[1]]), text)  # noqa: E731
    event["response"]["emailSubject"] = fill(words["subject"][locale], str)
    event["response"]["emailMessage"] = fill(words["text"][locale], html.escape)
    return event


# ---- What an owner does ----

def _give(who: Member, body: dict[str, Any]) -> tuple[str, list[str]]:
    """The role and extras asked for, when this person may give them."""
    role, extra = body.get("role"), body.get("extra", [])
    found = role_of(role) if isinstance(role, str) else None
    if found is None or not isinstance(extra, list) or any(e not in found["may"] for e in extra):
        raise BadRequest("Send one of the roles, and only what it can be given.")
    if who.platform:
        if role != "owner":
            raise NotYours("You can only name the owner.")
    elif not cans(role, extra) <= who.can:
        raise NotYours("You cannot give more than you have.")
    return role, sorted(set(extra))


def _place(role: str, body: dict[str, Any]) -> str:
    """The one place they work in, or nothing for everywhere. Which places there are, only the shop's own table knows."""
    place = body.get("place") or ""
    if place and (not isinstance(place, str) or not PLACE.fullmatch(place) or not role_of(role).get("onePlace")):
        raise BadRequest("This role is not for one place.")
    return place


def _person(shop: str, who: Member, body: dict[str, Any]) -> dict[str, Any]:
    """The one it is about: someone else, who may do no more than the one asking."""
    found = staff.row(shop, f"person#{body['person']}") if isinstance(body.get("person"), str) and body["person"] else None
    if found is None:
        raise Changed
    if found["person"] == who.id:
        raise NotYours("Another owner has to change your access.", "self")
    if who.platform:
        if found["status"] != INVITED:
            raise NotYours("Only the owner can change the team.")
    elif not cans(found["role"], found.get("extra", [])) <= who.can:
        raise NotYours("They may do more than you.")
    return found


def invite(shop: str, who: Member, body: dict[str, Any], now: datetime) -> dict[str, Any]:
    role, extra = _give(who, body)
    place = _place(role, body)
    name, email = _text(body.get("name"), 80, "their name"), _text(body.get("email"), 254, "their email").lower()
    if not EMAIL.fullmatch(email):
        raise BadRequest("Send a working email address.")
    if any(p["email"] == email for p in people(shop)):
        raise NotYours("They are already in the team.", "already")
    if who.platform and (staff.row(shop, "owners") or {}).get("n", 0):
        raise NotYours("This shop has an owner, who decides.")
    locale = body.get("locale") if body.get("locale") in rules()["invitation"]["text"] else ""
    person, known = _account(email, name, f"{shop}|{locale}")
    row = {
        "shop": shop, "id": f"person#{person}", "person": person, "email": email, "name": name, "role": role,
        **({"extra": extra} if extra else {}), **({"place": place} if place else {}), "status": INVITED, "since": now.isoformat(), "by": who.name,
        # Someone with an account already keeps their own password, so nothing runs out.
        **({"known": True} if known else {}),
    }
    put = {"Put": {"TableName": os.environ["STAFF_TABLE"], "Item": row, "ConditionExpression": "attribute_not_exists(id)"}}
    try:
        _write(shop, [put], who, {"what": "invite", "about": name, "role": role, **({"extra": extra} if extra else {})}, now, none_yet=who.platform)
    except Changed:
        if not known:
            _forget(person, shop)
        raise
    return {"known": known}


def resend(shop: str, who: Member, body: dict[str, Any], now: datetime) -> None:
    """A new first password, for someone who has not used theirs."""
    person = _person(shop, who, body)
    if person["status"] != INVITED or person.get("known"):
        raise Changed
    cognito, pool = _pool()
    locale = body.get("locale") if body.get("locale") in rules()["invitation"]["text"] else ""
    cognito.admin_update_user_attributes(UserPoolId=pool, Username=person["person"], UserAttributes=[{"Name": "custom:invite", "Value": f"{shop}|{locale}"}])
    try:
        cognito.admin_create_user(UserPoolId=pool, Username=person["email"], MessageAction="RESEND", DesiredDeliveryMediums=["EMAIL"])
    except cognito.exceptions.UnsupportedUserStateException as exc:  # They have just signed in.
        raise Changed from exc
    _write(shop, [_seen_now(person, {"since": now.isoformat()})], who, {"what": "resend", "about": person["name"]}, now)


def change(shop: str, who: Member, body: dict[str, Any], now: datetime) -> None:
    who.need("team.manage")
    person, (role, extra) = _person(shop, who, body), _give(who, body)
    was, place = person["role"], _place(role, body)
    counted = person["status"] == ACTIVE and was != role and (1 if role == "owner" else -1 if was == "owner" else 0)
    _write(
        shop, [_seen_now(person, {"role": role, "extra": extra, "place": place})], who,
        {"what": "change", "about": person["name"], "role": role, "was": was, **({"extra": extra} if extra else {})}, now, owners=int(counted),
    )


def remove(shop: str, who: Member, body: dict[str, Any], now: datetime) -> None:
    person = _person(shop, who, body)
    gone = {"Delete": {
        "TableName": os.environ["STAFF_TABLE"], "Key": {"shop": shop, "id": person["id"]},
        "ConditionExpression": "#role = :was AND #status = :state", "ExpressionAttributeNames": {"#role": "role", "#status": "status"},
        "ExpressionAttributeValues": {":was": person["role"], ":state": person["status"]},
    }}
    _write(shop, [gone], who, {"what": "remove", "about": person["name"], "was": person["role"]}, now, owners=-1 if person["status"] == ACTIVE and person["role"] == "owner" else 0)
    _forget(person["person"], shop)


def support(shop: str, who: Member, body: dict[str, Any], now: datetime) -> None:
    """Let the platform's support look at the orders for some days, or stop."""
    who.need("team.manage")
    days = body.get("days")
    if days is not None and (isinstance(days, bool) or days not in rules()["supportDays"]):
        raise BadRequest("Send one of the lengths, or null to stop.")
    until = (now + timedelta(days=days)).isoformat() if days else ""
    put = {"Put": {"TableName": os.environ["STAFF_TABLE"], "Item": {"shop": shop, "id": "support", "until": until}}}
    _write(shop, [put], who, {"what": "support" if days else "supportEnd", **({"days": days} if days else {})}, now)


ACTIONS = {"invite": invite, "resend": resend, "change": change, "remove": remove, "support": support}


# ---- What the platform does ----

def _settle(shop: str, who: Member, body: dict[str, Any], now: datetime, line: dict[str, Any], **sets: Any) -> None:
    """Keeps a shop's new terms, if they are still as whoever is asking saw them."""
    table = os.environ["STAFF_TABLE"]
    kept = terms.read(table, shop)
    if kept.get("rev", "") != body.get("rev", ""):
        raise Changed
    item = {k: v for k, v in (kept | terms.key(shop) | sets).items() if v is not None} | {"rev": secrets.token_hex(6)}
    unchanged = {"ConditionExpression": "#rev = :rev", "ExpressionAttributeNames": {"#rev": "rev"}, "ExpressionAttributeValues": {":rev": kept["rev"]}} if kept else {"ConditionExpression": "attribute_not_exists(id)"}
    _write(shop, [{"Put": {"TableName": table, "Item": item} | unchanged}], who, line, now)


def _plan_of(shop: str) -> str:
    return terms.read(os.environ["STAFF_TABLE"], shop).get("plan") or shops()[shop]["plan"]


def move(shop: str, who: Member, body: dict[str, Any], now: datetime) -> None:
    """Another plan. Nothing of the shop's is deleted: what the plan no longer has stops working, and is there again with it."""
    plan, was = body.get("plan"), _plan_of(shop)
    if plan not in shared_rules("plans")["plans"] or plan == was:
        raise BadRequest("Send another one of the plans.")
    _settle(shop, who, body, now, {"what": "plan", "plan": plan, "planWas": was}, plan=plan)


def suspend(shop: str, who: Member, body: dict[str, Any], now: datetime) -> None:
    """No new orders and no payments, until it is opened again. Orders already paid go on, and so does its team."""
    why = body.get("why")
    if why not in [r["id"] for r in rules()["platform"]["suspendFor"]]:
        raise BadRequest("Send one of the reasons.")
    if terms.read(os.environ["STAFF_TABLE"], shop).get("suspended"):
        raise Changed
    _settle(shop, who, body, now, {"what": "suspend", "why": why}, suspended={"since": now.isoformat(), "why": why})


def reopen(shop: str, who: Member, body: dict[str, Any], now: datetime) -> None:
    if not terms.read(os.environ["STAFF_TABLE"], shop).get("suspended"):
        raise Changed
    _settle(shop, who, body, now, {"what": "reopen"}, suspended=None)


def _say(shop: str, what: str) -> bool:
    event = {"Source": terms.SOURCE, "DetailType": what, "Detail": json.dumps({"shop": shop})}
    try:
        return boto3.client("events").put_events(Entries=[event])["FailedEntryCount"] == 0
    except (BotoCoreError, ClientError):
        logger.exception("%s: '%s' could not be said", shop, what)
        return False


def _tell(shop: str) -> bool:
    """Has the shop build its site again. What was settled is kept either way, and it can be told again."""
    return _say(shop, terms.CHANGED)


# "tell" changes nothing: it only has the site built again.
TERMS_ACTIONS = {"plan": move, "suspend": suspend, "reopen": reopen, "tell": lambda *_: None}


# ---- New shops ----

def create(who: Member, body: Any, now: datetime) -> str:
    """A new shop: its answers are kept, and setting it up is asked for."""
    answers = new_shop.checked(body)
    shop = answers["id"]
    if shop in shops():
        raise Taken
    row = {"shop": new_shop.ALL, **answers, "state": new_shop.ASKED, "at": now.isoformat(), "since": now.isoformat()}
    try:
        _write(shop, [{"Put": {"TableName": os.environ["STAFF_TABLE"], "Item": row, "ConditionExpression": "attribute_not_exists(id)"}}], who, {"what": "create", "plan": answers["plan"]}, now)
    except Changed as exc:
        raise Taken from exc
    _ask_for(shop, now)
    return shop


def _ask_for(shop: str, now: datetime) -> None:
    """Says that a shop is to be set up, where something listens; else it waits for someone (scripts/set_up_shop.py)."""
    if new_shop.by_itself() and not _say(shop, new_shop.ASKED_FOR):
        new_shop.note(os.environ["STAFF_TABLE"], shop, new_shop.FAILED, now)


def _setup(made: dict[str, Any], now: datetime) -> str:
    """How far setting it up is, or nothing once its site should answer. "byHand" waits for someone to run the
    command, and "stuck" stopped, or was not heard of for longer than it ever takes."""
    late = now - datetime.fromisoformat(made["at"]) > timedelta(minutes=rules()["platform"]["setup"]["stuckMinutes"])
    if made["state"] == new_shop.DONE:
        return "" if late else new_shop.DONE
    if made["state"] == new_shop.WORKING and not late:
        return new_shop.WORKING
    if not new_shop.by_itself():
        return "byHand"
    return "stuck" if late or made["state"] == new_shop.FAILED else new_shop.ASKED


def set_up_again(shop: str, now: datetime) -> None:
    made = shops()[shop].get("made")
    if made is None or _setup(made, now) != "stuck":
        raise Changed
    new_shop.note(os.environ["STAFF_TABLE"], shop, new_shop.ASKED, now)
    _ask_for(shop, now)


# ---- Updates ----

def _can_update(facts: dict[str, Any], to: str) -> bool:
    """One that is still being set up starts on the newest version anyway."""
    return "setup" not in facts and bool(facts["url"]) and facts.get("version") != to and not versions.under_way(facts)


def _ask_update(facts: dict[str, Any], to: str, who: Member, what: str, now: datetime) -> None:
    """Keeps which version a shop is to have, if nobody asked for another meanwhile, and says so to the job that does it."""
    table, shop = os.environ["STAFF_TABLE"], facts["id"]
    was = versions.row(table, shop) or {}
    # Trying again leaves the version from before the first try, which is the one to go back to.
    before = facts.get("version") or was.get("from", "")
    row = {"shop": versions.ALL, "id": shop, "to": to, "from": before, "state": versions.ASKED, "at": now.isoformat(), "asked": now.isoformat(), "by": who.name}
    same = {"ConditionExpression": "#at = :at", "ExpressionAttributeNames": {"#at": "at"}, "ExpressionAttributeValues": {":at": was["at"]}} if was else {"ConditionExpression": "attribute_not_exists(id)"}
    _write(shop, [{"Put": {"TableName": table, "Item": row} | same}], who, {"what": what, "to": to}, now)
    if not _say(shop, versions.ASKED_FOR):
        versions.note(table, shop, versions.FAILED, now, to)


def update_shops(who: Member, body: dict[str, Any], every: dict[str, dict[str, Any]], now: datetime) -> list[str]:
    """Brings shops to the newest version: a single one while none runs on it, so that a mistake is seen in one place."""
    asked, to = body.get("shops"), versions.newest()
    if not isinstance(asked, list) or not asked or not all(isinstance(s, str) for s in asked) or len(set(asked)) != len(asked):
        raise BadRequest("Send the shops to update.")
    # Someone looked at a page from before the newest version, or at a shop that has changed since.
    if body.get("to") != to or not all(s in every and _can_update(every[s], to) for s in asked):
        raise Changed
    tried = any(f.get("version") == to for f in every.values())
    if not tried and (len(asked) > 1 or any(versions.under_way(f) and f["update"]["to"] == to for f in every.values())):
        raise BadRequest("Try it on one shop first.")
    for shop in asked:
        _ask_update(every[shop], to, who, "update", now)
    return asked


def update_again(who: Member, body: dict[str, Any], every: dict[str, dict[str, Any]], now: datetime) -> list[str]:
    facts = every.get(body.get("shop"), {}) if isinstance(body.get("shop"), str) else {}
    if facts.get("update", {}).get("state") not in ("stuck", versions.HELD) or not versions.known(facts["update"]["to"]):
        raise Changed
    _ask_update(facts, facts["update"]["to"], who, "update", now)
    return [facts["id"]]


def update_back(who: Member, body: dict[str, Any], every: dict[str, dict[str, Any]], now: datetime) -> list[str]:
    """The version a shop had before its last update."""
    facts = every.get(body.get("shop"), {}) if isinstance(body.get("shop"), str) else {}
    if not facts.get("before") or versions.under_way(facts):
        raise Changed
    _ask_update(facts, facts["before"], who, "updateBack", now)
    return [facts["id"]]


UPDATE_ACTIONS = {"update": update_shops, "again": update_again, "back": update_back}


# ---- What is shown ----

def _log(shop: str, **query: Any) -> list[dict[str, Any]]:
    return [{k: v for k, v in e.items() if k not in ("shop", "byId")} for e in _rows(shop, "log#", ScanIndexForward=False, **query)[: rules()["logSize"]]]


def _rows(shop: str, prefix: str, **query: Any) -> list[dict[str, Any]]:
    table = boto3.resource("dynamodb").Table(os.environ["STAFF_TABLE"])
    return table.query(KeyConditionExpression=Key("shop").eq(shop) & Key("id").begins_with(prefix), ConsistentRead=True, **query)["Items"]


def people(shop: str) -> list[dict[str, Any]]:
    return _rows(shop, "person#")


def team(shop: str, now: datetime) -> dict[str, Any]:
    """Everyone in a shop, in the order of the roles, and what changed lately."""
    order = [r["id"] for r in rules()["roles"]]
    until = (staff.row(shop, "support") or {}).get("until") or ""
    return {
        "people": [
            {k: v for k, v in p.items() if k not in ("shop", "id") and (k != "place" or v)}
            for p in sorted(people(shop), key=lambda p: (order.index(p["role"]) if p["role"] in order else len(order), p["since"]))
        ],
        "log": _log(shop, Limit=rules()["logSize"]),
        **({"support": until} if until > now.isoformat() else {}),
    }


def me(person: str, now: datetime) -> dict[str, Any]:
    """Who is signed in and where they work. Coming here the first time is what accepts an invitation."""
    table = boto3.resource("dynamodb").Table(os.environ["STAFF_TABLE"])
    rows = table.query(IndexName="person", KeyConditionExpression=Key("person").eq(person))["Items"]
    ours = next((r for r in rows if r["shop"] == PLATFORM), None)
    wants = any((role_of(r["role"]) or {}).get("twoStep") for r in rows) or bool(ours and rules()["platform"]["twoStep"])
    missing = wants and not staff.has_two_step(person)
    for r in [] if missing else rows:
        try:
            if r["status"] == INVITED:
                owner = r["shop"] != PLATFORM and r["role"] == "owner"
                _write(r["shop"], [_seen_now(r, {"status": ACTIVE, "since": now.isoformat(), "seen": now.isoformat()})], None, {"what": "join", "about": r["name"], "role": r["role"]}, now, owners=int(owner))
            else:
                table.update_item(
                    Key={"shop": r["shop"], "id": r["id"]}, UpdateExpression="SET seen = :now", ConditionExpression="attribute_exists(id)",
                    ExpressionAttributeValues={":now": now.isoformat()},
                )
        except (Changed, ClientError):  # Changed or removed this very moment: the next request says so.
            logger.info("Could not note a visit to %s", r["shop"])
    held = lambda s: terms.read(os.environ["STAFF_TABLE"], s).get("suspended")  # noqa: E731
    about = lambda s: {"id": s, "name": staff.called(s, shops()[s]["name"]), "url": shops()[s]["url"], **({"suspended": h} if (h := held(s)) else {})}  # noqa: E731
    mine = {r["shop"]: about(r["shop"]) | {"role": r["role"], "can": sorted(cans(r["role"], r.get("extra", []))), **({"place": place} if (place := staff.place_of(r)) else {})} for r in rows if r["shop"] in shops()}
    if ours:
        rule = rules()["platform"]
        # One that is still being set up has no page to go to.
        for s in (s for s, first in shops().items() if first["url"]):
            mine.setdefault(s, about(s) | {"role": "platform", "can": [*rule["can"], *(rule["visiting"] if staff.visiting(s, now) else [])]})
            mine[s]["can"] = [*mine[s]["can"], *rule["everywhere"]]
    first = rows[0] if rows else {}
    return {"id": person, "name": first.get("name", ""), "email": first.get("email", ""), "shops": [mine[s] for s in shops() if s in mine], **({"twoStep": True} if missing else {})}


def _site(url: str) -> dict[str, Any] | None:
    """What a shop's site says of itself, or nothing when it does not answer. Another site's words, so only what is expected is kept."""
    if not url:
        return None
    try:
        with urllib.request.urlopen(f"{url.rstrip('/')}/shop-status.json", timeout=SITE_SECONDS) as answer:  # noqa: S310 - from its shop.json
            said = json.loads(answer.read(SITE_BYTES))
    except (OSError, ValueError, HTTPException):
        return None
    if not isinstance(said, dict) or type(said.get("products")) is not int or said["products"] < 0:
        return None
    fits = {
        "name": lambda v: 0 < len(v) <= 80,
        "themeSeed": COLOUR.fullmatch,
        "emblem": lambda v: v.startswith("<svg") and len(v) <= EMBLEM_LENGTH,
        "plan": lambda v: v in shared_rules("plans")["plans"],
        "version": versions.ID.fullmatch,
    }
    return {"products": said["products"], "suspended": said.get("suspended") is True} | {k: said[k] for k, fit in fits.items() if isinstance(said.get(k), str) and fit(said[k])}


def _facts(shop: str, site: dict[str, Any] | None, update: dict[str, Any] | None, now: datetime) -> dict[str, Any]:
    """How far a shop is, on which plan, who owns it, and when someone of its team was last here."""
    first, here, kept = shops()[shop], people(shop), terms.read(os.environ["STAFF_TABLE"], shop)
    plan, held = kept.get("plan") or first["plan"], kept.get("suspended")
    # The plan and state its pages were built with; one that says no plan is from before sites said it.
    said = {k: v for k, v in (site or {}).items() if k not in ("plan", "suspended")}
    behind = bool(site) and "plan" in site and (site["plan"], site["suspended"]) != (plan, bool(held))
    # The one who came in, else the one asked last.
    owner = max((p for p in here if p["role"] == "owner"), key=lambda p: (p["status"] == ACTIVE, p["since"]), default=None)
    until = (staff.row(shop, "support") or {}).get("until") or ""
    # How far setting it up is, until its site has answered for the first time.
    made = first.get("made") if site is None else None
    state = _setup(made, now) if made else ""
    return {
        "id": shop, "name": staff.called(shop, first["name"]), **{k: first[k] for k in ("url", "country", "currency", "themeSeed")},
        "locales": [x["id"] for x in first["locales"]], "online": site is not None, **said, "team": len(here), "plan": plan, "rev": kept.get("rev", ""),
        **({"setup": {"state": state, "at": made["at"]}} if state else {}), **({"letters": made["letters"]} if made else {}), **({"extras": first["extras"]} if first.get("extras") else {}),
        **versions.told(update, said.get("version", ""), rules()["platform"]["setup"]["stuckMinutes"], now), **({"suspended": held} if held else {}), **({"behind": True} if behind else {}),
        **({"owner": {k: owner[k] for k in ("name", "email", "status", "since", "known") if k in owner}} if owner else {}),
        **({"seen": seen} if (seen := max((p["seen"] for p in here if p.get("seen")), default="")) else {}),
        **({"support": until} if until > now.isoformat() else {}),
    }


def _sites() -> dict[str, dict[str, Any] | None]:
    with ThreadPoolExecutor(16) as pool:
        return dict(zip(shops(), pool.map(_site, [s["url"] for s in shops().values()]), strict=True))


def every_shop(now: datetime, sites: dict[str, dict[str, Any] | None] | None = None) -> list[dict[str, Any]]:
    asked = versions.rows(os.environ["STAFF_TABLE"])
    return [_facts(shop, site, asked.get(shop), now) for shop, site in (sites or _sites()).items()]


def every_version(now: datetime, sites: dict[str, dict[str, Any] | None] | None = None) -> dict[str, Any]:
    """`byItself`: updating is done by a job; else someone runs the command for it."""
    return {"releases": versions.releases(), "byItself": new_shop.by_itself(), "shops": every_shop(now, sites)}


def one_shop(shop: str, now: datetime) -> dict[str, Any]:
    """A shop, and what passed between it and the platform. The rest of what its team did is the team's."""
    ours = Attr("what").is_in(["create", "plan", "suspend", "reopen", "update", "updateBack", "support", "supportEnd"]) | Attr("platform").eq(True) | (Attr("what").eq("join") & Attr("role").eq("owner"))
    return {"shop": _facts(shop, _site(shops()[shop]["url"]), versions.row(os.environ["STAFF_TABLE"], shop), now), "log": _log(shop, FilterExpression=ours)}


def _action(actions: dict[str, Any], body: Any) -> Any:
    found = actions.get(body["do"]) if isinstance(body, dict) and isinstance(body.get("do"), str) else None
    if found is None:
        raise BadRequest("Send what to 'do'.")
    return found


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    who, now = user_id(event), datetime.now(UTC)
    if who is None:  # API Gateway should already have rejected this.
        return error(401, "Sign in first.")
    shop = (event.get("pathParameters") or {}).get("shop")
    shops.cache_clear()
    try:
        if event.get("routeKey") == "POST /shops":
            ours = staff.enter_platform(event)
            ours.need("shops.manage")
            made = create(ours, parse_json_body(event), now)
            logger.info("%s made by %s", made, who)
            shops.cache_clear()
            return response(201, one_shop(made, now))
        if event.get("routeKey") == "GET /shops":
            staff.enter_platform(event).need("shops.view")
            return response(200, {"shops": every_shop(now)})
        if event.get("routeKey") == "GET /updates":
            staff.enter_platform(event).need("shops.view")
            return response(200, every_version(now))
        if event.get("routeKey") == "POST /updates":
            ours = staff.enter_platform(event)
            ours.need("shops.manage")
            body = parse_json_body(event)
            action = _action(UPDATE_ACTIONS, body)
            if not new_shop.by_itself():
                raise Changed
            sites = _sites()
            asked = action(ours, body, {f["id"]: f for f in every_shop(now, sites)}, now)
            logger.info("Updates: %s for %s by %s", body["do"], ", ".join(asked), who)
            return response(200, every_version(now, sites))
        if shop is None:
            return response(200, me(who, now))
        if shop not in shops():
            return error(404, "There is no such shop.")
        method = event["requestContext"]["http"]["method"]
        if event.get("routeKey", "").endswith("/shops/{shop}"):
            ours = staff.enter_platform(event)
            ours.need("shops.view")
            if method != "POST":
                return response(200, one_shop(shop, now))
            ours.need("shops.manage")
            body = parse_json_body(event)
            if isinstance(body, dict) and body.get("do") == "setUp":
                set_up_again(shop, now)
                shops.cache_clear()
                return response(200, one_shop(shop, now))
            action = _action(TERMS_ACTIONS, body)
            action(shop, ours, body, now)
            logger.info("%s: %s by %s", shop, body["do"], who)
            told = _tell(shop)
            return response(200, one_shop(shop, now) | {"told": told})
        member = staff.enter(event, shop, now)
        if not member.can & {"team.manage", "team.first"}:
            raise NotYours("Only an owner sees the team.")
        extra = None
        if method == "POST":
            body = parse_json_body(event)
            extra = _action(ACTIONS, body)(shop, member, body, now)
            logger.info("Team of %s: %s by %s", shop, body["do"], who)
        return response(200, team(shop, now) | (extra or {}))
    except BadRequest as exc:
        return error(400, str(exc))
    except NotYours as exc:
        return response(403, {"error": str(exc), "code": exc.code})
    except Taken:
        return response(409, {"error": "Another shop has this short name.", "code": "taken"})
    except Changed:
        return response(409, {"error": "This has just changed. Look at it again.", "code": "changed"})
    except Exception:
        logger.exception("Unhandled error in console handler")
        return error(500, "Something went wrong.")
