"""Who works where, against a simulated DynamoDB and Cognito, so their conditions are the real ones."""

import io
import json
from datetime import UTC, datetime, timedelta

import boto3
import pytest
from moto import mock_aws

import console
import staff
from conftest import DATA
from people import staff_table, works
from scripts import staff as command
from test_orders import event

CASES = json.loads((DATA.parent / "lib" / "staff.cases.json").read_text(encoding="utf-8"))
SHOP, OTHER = "z-shopping", "maison-sanaga"
NAMES = {p.parent.name: json.loads(p.read_text(encoding="utf-8"))["name"] for p in (DATA.parent / "shops").glob("*/shop.json")}


class Room:
    def __init__(self, table, cognito, pool):
        self.table, self.cognito, self.pool = table, cognito, pool

    def row(self, person, shop=SHOP):
        return self.table.get_item(Key={"shop": shop, "id": f"person#{person}"}).get("Item")

    def owners(self, shop=SHOP):
        return int(self.table.get_item(Key={"shop": shop, "id": "owners"}).get("Item", {}).get("n", 0))

    def accounts(self):
        return {a["Value"] for u in self.cognito.list_users(UserPoolId=self.pool)["Users"] for a in u["Attributes"] if a["Name"] == "email"}


@pytest.fixture
def room(monkeypatch):
    for key, value in {"AWS_ACCESS_KEY_ID": "test", "AWS_SECRET_ACCESS_KEY": "test", "STAFF_TABLE": "staff", "SHOPS_DATA": str(DATA.parent / "shops")}.items():
        monkeypatch.setenv(key, value)
    console.shops.cache_clear()
    monkeypatch.setattr(staff, "has_two_step", lambda who: who != "careless")
    with mock_aws():
        cognito = boto3.client("cognito-idp")
        pool = cognito.create_user_pool(PoolName="staff", UsernameAttributes=["email"], Schema=[{"Name": "invite", "AttributeDataType": "String", "Mutable": True}])["UserPool"]["Id"]
        monkeypatch.setenv("STAFF_POOL", pool)
        room = Room(staff_table(boto3.resource("dynamodb")), cognito, pool)
        works(room.table, "sam", "owner"), works(room.table, "grace", "orders"), works(room.table, "bryan", "platform", shop="*")
        yield room


def call(method, body=None, sub="sam", shop=SHOP):
    asked = event(method, body, sub=sub) | ({"pathParameters": {"shop": shop}} if shop else {})
    result = console.handler(asked, None)
    return result["statusCode"], json.loads(result["body"])


def do(what, sub="sam", shop=SHOP, **more):
    return call("POST", {"do": what} | more, sub, shop)


def ask(role="orders", email="Nadia@Example.test", **more):
    return do("invite", name=" Nadia  Bello ", email=email, role=role, **more)


def find(answer, email="nadia@example.test"):
    return next(p for p in answer["people"] if p["email"] == email)


# ---- The rules ----

@pytest.mark.parametrize("case", CASES["can"])
def test_what_a_role_may_do(case):
    assert staff.cans(case["role"], case["extra"]) == set(case["can"])


@pytest.mark.parametrize("case", CASES["needs"])
def test_what_a_step_takes(case):
    assert staff.needed(case["action"], case["paid"]) == case["needs"]


def test_the_roles_only_use_permissions_that_exist():
    known = {p["id"] for p in staff.rules()["permissions"]}
    for role in staff.rules()["roles"]:
        assert {*role["can"], *role["may"]} <= known and not {*role["can"]} & {*role["may"]}
    assert [r["id"] for r in staff.rules()["roles"] if "team.manage" in r["can"]] == ["owner"] and staff.role_of("owner")["twoStep"]


# ---- Who gets in ----

@pytest.mark.parametrize(("sub", "shop", "code"), [("grace", SHOP, "role"), ("user-1", SHOP, "staff"), ("sam", OTHER, "staff"), ("careless", SHOP, "two-step")])
def test_only_owners_see_the_team(room, sub, shop, code):
    works(room.table, "careless", "owner")
    for status, answer in (call("GET", sub=sub, shop=shop), do("invite", sub=sub, shop=shop, name="X", email="x@example.test", role="owner")):
        assert (status, answer["code"]) == (403, code)


def test_requests_that_make_no_sense(room):
    assert call("GET", sub=None)[0] == 401
    assert call("GET", shop="nowhere")[0] == 404 and call("GET", shop="*")[0] == 404
    for body in ([], {}, {"do": "sing"}, {"do": ["invite"]}):
        assert call("POST", body)[0] == 400


# ---- Inviting ----

def test_someone_is_invited_then_signs_in(room):
    status, answer = ask(extra=["orders.refund"], locale="fr")
    nadia = find(answer)
    assert (status, answer["known"]) == (200, False)
    assert (nadia["name"], nadia["status"], nadia["extra"]) == ("Nadia Bello", "invited", ["orders.refund"])
    assert answer["log"][0] | {"at": "", "id": ""} == {"at": "", "id": "", "by": "Sam", "what": "invite", "about": "Nadia Bello", "role": "orders", "extra": ["orders.refund"]}
    account = room.cognito.admin_get_user(UserPoolId=room.pool, Username="nadia@example.test")
    assert {"Name": "custom:invite", "Value": "z-shopping|fr"} in account["UserAttributes"]

    status, me = call("GET", sub=nadia["person"], shop=None)
    assert [(s["id"], s["role"], s["can"]) for s in me["shops"]] == [(SHOP, "orders", ["orders.handle", "orders.refund", "orders.view", "stock.edit"])]
    assert room.row(nadia["person"])["status"] == "active" and "seen" in room.row(nadia["person"])
    assert call("GET")[1]["log"][0]["what"] == "join"


@pytest.mark.parametrize("wrong", [
    {"email": "nadia"}, {"email": "<b>@example.test"}, {"name": "  "}, {"name": "x" * 81}, {"name": 5}, {"role": "king"}, {"role": ["owner"]},
    {"role": "accounts", "extra": ["orders.refund"]}, {"extra": "orders.refund"}, {"extra": [["x"]]},
])
def test_an_invitation_that_makes_no_sense(room, wrong):
    assert do("invite", **({"name": "Nadia", "email": "nadia@example.test", "role": "orders"} | wrong))[0] == 400
    assert room.accounts() == set()


def test_nobody_is_invited_twice(room):
    ask()
    status, answer = ask()
    assert (status, answer["code"]) == (403, "already")


def test_one_account_works_in_several_shops(room):
    works(room.table, "aicha", "owner", shop=OTHER)
    person = find(ask()[1])["person"]
    status, answer = do("invite", sub="aicha", shop=OTHER, name="Nadia", email="nadia@example.test", role="manager")
    assert (status, answer["known"], find(answer)["person"]) == (200, True, person)
    assert [s["id"] for s in call("GET", sub=person, shop=None)[1]["shops"]] == [OTHER, SHOP]
    # Leaving one shop keeps the account for the other, and leaving both closes it.
    assert do("remove", person=person)[0] == 200 and "nadia@example.test" in room.accounts()
    assert do("remove", sub="aicha", shop=OTHER, person=person)[0] == 200 and room.accounts() == set()


def test_a_first_password_can_be_sent_again_until_it_is_used(room):
    person = find(ask()[1])["person"]
    before = room.row(person)["since"]
    assert do("resend", person=person)[0] == 200 and room.row(person)["since"] > before
    call("GET", sub=person, shop=None)
    assert do("resend", person=person)[0] == 409


# ---- Changing and removing ----

def test_a_role_changes_at_once_and_is_remembered(room):
    status, answer = do("change", person="grace", role="orders", extra=["orders.refund"])
    assert status == 200 and room.row("grace")["extra"] == ["orders.refund"]
    status, answer = do("change", person="grace", role="accounts")
    assert (room.row("grace")["role"], room.row("grace")["extra"]) == ("accounts", [])
    assert (answer["log"][0]["was"], answer["log"][0]["role"], answer["log"][0]["about"]) == ("orders", "accounts", "Grace")


def test_nobody_changes_their_own_access(room):
    for what in ({"role": "manager"}, {"role": "owner"}):
        assert do("change", person="sam", **what)[1]["code"] == "self"
    assert do("remove", person="sam")[1]["code"] == "self"


def test_the_last_owner_stays_even_when_two_remove_each_other(room):
    do("change", person="grace", role="owner")
    assert room.owners() == 2
    asked = console._person(SHOP, staff.enter(event("GET", sub="grace"), SHOP, datetime.now(UTC)), {"person": "sam"})
    assert do("remove", person="grace")[0] == 200 and room.owners() == 1
    # Grace had asked at the same moment, before being removed herself.
    with pytest.raises(console.Changed):
        console._write(SHOP, [console._seen_now(asked, {"role": "orders"})], None, {"what": "change"}, datetime.now(UTC), owners=-1)
    assert room.row("sam")["role"] == "owner" and room.owners() == 1


def test_an_owner_counts_once_signed_in(room):
    person = find(ask(role="owner")[1])["person"]
    assert room.owners() == 1
    call("GET", sub=person, shop=None), call("GET", sub=person, shop=None)
    assert room.owners() == 2
    assert do("change", person=person, role="manager")[0] == 200 and room.owners() == 1


def test_an_owner_without_a_second_step_has_not_come_in_yet(room):
    works(room.table, "careless", "owner", status="invited")
    status, me = call("GET", sub="careless", shop=None)
    assert me["twoStep"] is True and room.row("careless")["status"] == "invited" and room.owners() == 1


@pytest.mark.parametrize("person", ["nobody", "", None, ["grace"]])
def test_someone_who_is_not_there(room, person):
    assert do("remove", person=person)[0] == 409 and do("change", person=person, role="orders")[0] == 409


# ---- The platform ----

def test_the_platform_names_the_first_owner_and_no_more(room):
    assert do("invite", sub="bryan", shop=OTHER, name="Aicha", email="aicha@example.test", role="manager")[0] == 403
    status, answer = do("invite", sub="bryan", shop=OTHER, name="Aicha", email="wrong@example.test", role="owner")
    assert status == 200 and answer["log"][0]["platform"] is True
    # A typing mistake can be put right until the owner has signed in.
    assert do("remove", sub="bryan", shop=OTHER, person=find(answer, "wrong@example.test")["person"])[0] == 200
    person = find(do("invite", sub="bryan", shop=OTHER, name="Aicha", email="aicha@example.test", role="owner")[1], "aicha@example.test")["person"]
    call("GET", sub=person, shop=None)
    for what in ({"what": "invite", "name": "Me", "email": "me@example.test", "role": "owner"}, {"what": "remove", "person": person}, {"what": "change", "person": person, "role": "orders"}, {"what": "support", "days": 1}):
        assert do(sub="bryan", shop=OTHER, **what)[0] == 403
    assert "me@example.test" not in room.accounts()


def test_the_platform_sees_every_shop_and_orders_only_when_let_in(room):
    can = lambda: {s["id"]: s["can"] for s in call("GET", sub="bryan", shop=None)[1]["shops"]}  # noqa: E731
    nobody_in = {shop: ["team.first", "shops.view", "shops.manage"] for shop in NAMES}
    assert can() == nobody_in
    status, answer = do("support", days=3)
    assert status == 200 and answer["support"] > (datetime.now(UTC) + timedelta(days=2)).isoformat()
    assert can() == nobody_in | {SHOP: ["team.first", "orders.view", "shops.view", "shops.manage"]}
    assert "support" not in do("support", days=None)[1] and can()[SHOP] == ["team.first", "shops.view", "shops.manage"]
    assert do("support", days=30)[0] == 400 and do("support", days=True)[0] == 400


SITES = {f"https://{shop}.example.com/shop-status.json": shop for shop in NAMES}


@pytest.fixture
def sites(monkeypatch):
    """What the site of each shop answers; one that is not here does not."""
    answers = {}

    def ask_site(url, timeout):
        if (said := answers.get(SITES.get(url))) is None:
            raise OSError("no answer")
        return io.BytesIO(said if isinstance(said, bytes) else json.dumps(said).encode())

    monkeypatch.setattr(console.urllib.request, "urlopen", ask_site)
    return answers


def overview(sub="bryan"):
    result = console.handler(event("GET", sub=sub) | {"routeKey": "GET /shops"}, None)
    answer = json.loads(result["body"])
    return result["statusCode"], {s["id"]: s for s in answer["shops"]} if result["statusCode"] == 200 else answer


def test_only_the_platform_sees_how_every_shop_is_doing(room, sites):
    works(room.table, "careless", "platform", shop="*")
    assert overview("sam") == (403, overview("sam")[1]) and overview("sam")[1]["code"] == "role"
    assert overview("nobody")[0] == 403 and overview("careless")[1]["code"] == "two-step"
    assert overview(None)[0] == 401
    # Who works for both sees them all, and opens the page from their own shop too.
    works(room.table, "bryan", "owner")
    assert set(overview()[1]) == set(NAMES)
    assert {"team.manage", "shops.view"} <= set(next(s for s in call("GET", sub="bryan", shop=None)[1]["shops"] if s["id"] == SHOP)["can"])


def test_how_far_a_shop_is(room, sites):
    fresh = overview()[1][OTHER]
    assert fresh["online"] is False and fresh["team"] == 0 and not {"owner", "seen", "support", "products"} & set(fresh)
    assert fresh["plan"] == "essential" and fresh["country"] == "CM" and fresh["locales"] == ["fr", "en"] and fresh["url"] == f"https://{OTHER}.example.com"
    sites[OTHER] = {"name": "Sanaga", "themeSeed": "#123456", "products": 0, "emblem": "<svg/>"}
    do("invite", sub="bryan", shop=OTHER, name="Aicha", email="aicha@example.test", role="owner")
    asked = overview()[1][OTHER]
    assert asked["online"] and asked["products"] == 0 and (asked["name"], asked["themeSeed"], asked["emblem"]) == ("Sanaga", "#123456", "<svg/>")
    assert asked["owner"]["status"] == "invited" and "person" not in asked["owner"]
    # The owner who came in is the one named, not the one asked since; anyone's visit counts.
    works(room.table, "zoe", "owner", since="2027-12-01T10:00:00+00:00", status="invited")
    works(room.table, "grace", "orders", seen="2026-12-20T10:00:00+00:00")
    do("support", days=3)
    mine = overview()[1][SHOP]
    assert mine["owner"]["name"] == "Sam" and mine["seen"] == "2026-12-20T10:00:00+00:00" and mine["team"] == 3 and mine["support"]


@pytest.mark.parametrize("said", [b"<html>", b"[]", b"\xff", {"products": -1}, {"products": True}, {"products": "4"}, {"name": "No count"}])
def test_a_site_that_says_something_else_is_not_online(room, sites, said):
    sites[SHOP] = said
    assert overview()[1][SHOP]["online"] is False


def test_only_what_a_site_should_say_is_passed_on(room, sites):
    sites[SHOP] = {"products": 4, "name": "x" * 81, "themeSeed": "red", "emblem": "<img src=x>", "url": "https://bad.example", "plan": "prestige"}
    found = overview()[1][SHOP]
    assert found["products"] == 4 and found["name"] == NAMES[SHOP] and found["themeSeed"].startswith("#") and "emblem" not in found and "bad" not in found["url"]


def test_the_first_person_is_added_by_command(room):
    assert command.add("Me@Example.test", "Me", SHOP, datetime.now(UTC)) is False
    row = next(p for p in console.people("*") if p["email"] == "me@example.test")
    assert len(call("GET", sub=row["person"], shop=None)[1]["shops"]) == len(NAMES)
    with pytest.raises(SystemExit):
        command.add("me@example.test", "Me", SHOP, datetime.now(UTC))


# ---- The email ----

def write(invite, name="Nadia", trigger="CustomMessage_AdminCreateUser"):
    asked = {"userAttributes": {"name": name, "custom:invite": invite}, "usernameParameter": "{username}", "codeParameter": "{####}"}
    return console.invitation({"triggerSource": trigger, "request": asked, "response": {}}, None)["response"]


def test_the_invitation_is_in_the_language_it_was_sent_in(room):
    fr, en = write("z-shopping|fr"), write("z-shopping|xx")
    assert fr["emailSubject"] == "Vous pouvez maintenant travailler dans Z-Shopping" and "/fr/admin/sign-in/" in fr["emailMessage"]
    assert "/en/admin/sign-in/" in en["emailMessage"] and "{####}" in en["emailMessage"] and "{username}" in en["emailMessage"]


def test_a_name_cannot_put_anything_in_the_email(room):
    message = write("z-shopping|en", name='<a href="https://bad.example">Click {link}</a>')["emailMessage"]
    assert "<a href=\"https://bad.example" not in message and message.count("<a ") == 1


def test_the_shop_goes_by_the_name_it_published(room):
    staff.call_shop("z-shopping", "Maison <b>Bryan</b>")
    letter = write("z-shopping|en")
    assert "Maison <b>Bryan</b>" in letter["emailSubject"] and "<b>Bryan" not in letter["emailMessage"]
    shops = {s["id"]: s["name"] for s in call("GET", sub="bryan", shop=None)[1]["shops"]}
    assert shops == NAMES | {"z-shopping": "Maison <b>Bryan</b>"}


def test_other_emails_are_left_as_they_are(room):
    assert write("z-shopping|en", trigger="CustomMessage_ForgotPassword") == {} and write("gone|en") == {}


def test_someone_can_be_kept_to_one_place(room):
    ask(role="orders", place="north1")
    row = next(p for p in do("change", person="grace", role="orders", extra=[], place="abc123")[1]["people"] if p["person"] == "grace")
    assert row["place"] == "abc123" and next(p for p in staff.boto3.resource("dynamodb").Table("staff").scan()["Items"] if p.get("name") == "Nadia Bello")["place"] == "north1"
    # Everywhere again, and never for a role that is about the whole shop.
    row = next(p for p in do("change", person="grace", role="orders", extra=[])[1]["people"] if p["person"] == "grace")
    assert "place" not in row
    for wrong in ({"role": "manager", "place": "abc123"}, {"role": "orders", "place": "No Such"}, {"role": "orders", "place": 3}):
        assert do("change", person="grace", extra=[], **wrong)[0] == 400
