"""Who works in a shop, and what they may do there.

People who run shops have accounts of their own, in a user pool apart from the
customers of every shop (z_shopping/platform_stack.py). A row in the Staff table
gives one of them a role in one shop. It is read on every request, so taking it
away works at once, whatever the person's token says. The roles are in
web/src/data/staff.json, which the site shows; web/src/lib/staff.cases.json
holds the examples both are tested with.

Rows of the table, under the shop's id:
  person#<account id>   someone, with their role; also in the `person` index
  owners                how many owners have signed in, so the last one stays
  support               until when the platform's support may look at orders
  log#<time>#<id>       who changed what about the team
Under all#shops, one row for each shop made from the console (new_shop.py).
Under name#<shop>, the row `name` holds what the shop calls itself now, and
under terms#<shop> the row `terms` its plan and whether it is suspended (terms.py).
The shop "*" holds the people of the platform itself.
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from datetime import datetime
from functools import cache
from pathlib import Path
from typing import Any

import boto3

from common import user_id

PLATFORM = "*"
# How long an answer that someone has a second step at sign-in is kept.
CHECK_AGAIN_SECONDS = 300
_two_step: dict[str, float] = {}


class NotYours(Exception):
    """They are who they say, but may not do this. `code` tells the site why."""

    def __init__(self, message: str, code: str = "role") -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Member:
    id: str
    name: str
    role: str
    can: frozenset[str]
    platform: bool = False
    # The one place of the shop they work in (places.py). Without it, everywhere.
    place: str | None = None

    def need(self, permission: str) -> None:
        if permission not in self.can:
            raise NotYours("Your role does not include this.")

    def works_in(self, *places: str) -> None:
        if self.place and self.place not in places:
            raise NotYours("You work in another place of the shop.", "place")


@cache
def rules() -> dict[str, Any]:
    return json.loads((Path(os.environ.get("SHARED_RULES", "/opt")) / "staff.json").read_text(encoding="utf-8"))


def role_of(name: str) -> dict[str, Any] | None:
    return next((r for r in rules()["roles"] if r["id"] == name), None)


def cans(role: str, extra: list[str]) -> frozenset[str]:
    """What a role may do, with what was added for one person, when the role allows adding it."""
    found = role_of(role)
    return frozenset([*found["can"], *(e for e in extra if e in found["may"])]) if found else frozenset()


def place_of(person: dict[str, Any]) -> str | None:
    """The one place someone works in, when their role is one that can be kept to a place."""
    return (person.get("place") or None) if (role_of(person["role"]) or {}).get("onePlace") else None


def needed(action: dict[str, Any], paid: bool) -> str:
    """The permission a step of an order takes. Saying that money came in or was given back is one of its own."""
    refund = action["do"] in ("cash", "refund") or (action["do"] == "cancel" and paid) or (action["do"] == "return" and action.get("status") == "REFUNDED")
    return "orders.refund" if refund else "orders.handle"


def _table() -> Any:
    return boto3.resource("dynamodb").Table(os.environ["STAFF_TABLE"])


def row(shop: str, name: str) -> dict[str, Any] | None:
    return _table().get_item(Key={"shop": shop, "id": name}, ConsistentRead=True).get("Item")


def call_shop(shop: str, name: str) -> None:
    """Notes what a shop is called now. It is kept apart from the shop's team, so whoever may write it cannot touch that."""
    _table().put_item(Item={"shop": f"name#{shop}", "id": "name", "name": name})


def called(shop: str, first: str) -> str:
    """What a shop is called now; `first` is the name it was set up with."""
    return (_table().get_item(Key={"shop": f"name#{shop}", "id": "name"}).get("Item") or {}).get("name", first)


def has_two_step(person: str) -> bool:
    """Whether signing in asks this account for a code from its phone."""
    if _two_step.get(person, 0) > time.monotonic():
        return True
    user = boto3.client("cognito-idp").admin_get_user(UserPoolId=os.environ["STAFF_POOL"], Username=person)
    if "SOFTWARE_TOKEN_MFA" not in user.get("UserMFASettingList", []):
        return False
    _two_step[person] = time.monotonic() + CHECK_AGAIN_SECONDS
    return True


def visiting(shop: str, now: datetime) -> bool:
    """Whether an owner lets the platform's support look at the orders right now."""
    return ((row(shop, "support") or {}).get("until") or "") > now.isoformat()


def _checked(member: Member, two_step: bool) -> Member:
    if two_step and not has_two_step(member.id):
        raise NotYours("Set up the second step of your sign-in first.", "two-step")
    return member


def enter_platform(event: dict[str, Any]) -> Member:
    """Who is asking, as someone who works for the platform, whatever else they do in one of its shops."""
    person, ours = user_id(event), rules()["platform"]
    found = row(PLATFORM, f"person#{person}") if person else None
    if found is None:
        raise NotYours("Only the platform's own people see every shop.")
    return _checked(Member(person, found["name"], "platform", frozenset(ours["everywhere"]), platform=True), ours["twoStep"])


def enter(event: dict[str, Any], shop: str, now: datetime) -> Member:
    """Who is asking, as someone who works in this shop. Raises NotYours for everyone else."""
    person = user_id(event)
    found = row(shop, f"person#{person}") if person else None
    if found:
        member = Member(person, found["name"], found["role"], cans(found["role"], found.get("extra", [])), place=place_of(found))
        two_step = (role_of(found["role"]) or {}).get("twoStep", False)
    elif person and (found := row(PLATFORM, f"person#{person}")):
        ours = rules()["platform"]
        member = Member(person, found["name"], "platform", frozenset([*ours["can"], *(ours["visiting"] if visiting(shop, now) else [])]), platform=True)
        two_step = ours["twoStep"]
    else:
        raise NotYours("You do not work in this shop.", "staff")
    return _checked(member, two_step)
