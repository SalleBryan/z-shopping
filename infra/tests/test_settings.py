"""What a shop changes by itself, against a simulated DynamoDB so its conditions and transactions are the real ones."""

import json
from datetime import UTC, datetime, timedelta

import boto3
import pytest
from botocore.exceptions import ClientError
from moto import mock_aws

import common
import photos
import settings
import staff as people
from common import BadRequest
from conftest import DATA
from people import settings_table, staff_table, works
from test_orders import event

CASES = json.loads((DATA.parent / "lib" / "settings.cases.json").read_text(encoding="utf-8"))
NOW = datetime(2026, 12, 24, 10, tzinfo=UTC)
SELLER = {"name": "Z SARL", "address": ["1 rue Haute", "75001 Paris"]}


@pytest.fixture
def table(monkeypatch):
    with mock_aws():
        resource = boto3.resource("dynamodb")
        for name, value in (("SETTINGS_TABLE", "settings"), ("STAFF_TABLE", "staff"), ("PRODUCTS_TABLE", "products"), ("PHOTOS_BUCKET", "photos"), ("SHOP", "z-shopping")):
            monkeypatch.setenv(name, value)
        photos._client.cache_clear()
        resource.create_table(
            TableName="products", BillingMode="PAY_PER_REQUEST", KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}], AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}],
        )
        for product in ("polo", "cap", "bag"):
            resource.Table("products").put_item(Item={"id": product})
        boto3.client("s3").create_bucket(Bucket="photos", CreateBucketConfiguration={"LocationConstraint": boto3.session.Session().region_name})
        monkeypatch.setattr(people, "has_two_step", lambda _who: True)
        team = staff_table(resource)
        works(team, "aicha", "owner"), works(team, "sam", "manager"), works(team, "grace", "orders"), works(team, "paul", "accounts")
        works(team, "bryan", "platform", shop="*"), works(team, "lina", "owner", shop="maison-sanaga")
        team.put_item(Item={"shop": "z-shopping", "id": "support", "until": "2999-01-01"})
        yield settings_table(resource)


def call(method, body=None, sub="sam", path="/admin/settings"):
    asked = event(method, body, sub=sub)
    asked["requestContext"]["http"]["path"] = path
    result = settings.handler(asked, None)
    return result["statusCode"], json.loads(result["body"])


def do(what, sub="sam", **more):
    return call("POST", {"do": what} | more, sub=sub)


def published(sub="sam", **values):
    """Saves and publishes, with a field's dot written as two underscores."""
    draft = do("save", sub, values={k.replace("__", "."): v for k, v in values.items()})[1]["draft"]
    return do("publish", sub, rev=draft["rev"])[1]


# ---- Values ----

@pytest.mark.parametrize("case", CASES["values"], ids=lambda c: f"{c['field']}: {c['why']}")
def test_values_are_checked_as_on_the_site(case):
    if "kept" in case:
        assert settings.check(case["field"], case["value"]) == case["kept"]
    else:
        with pytest.raises(BadRequest):
            settings.check(case["field"], case["value"])


@pytest.mark.parametrize("case", CASES["together"], ids=lambda c: c["why"])
def test_settings_go_together_as_on_the_site(case):
    values = settings.every({}) | case["values"]
    if case["fits"]:
        assert settings.together(values) == values
    else:
        with pytest.raises(BadRequest):
            settings.together(values)


@pytest.mark.parametrize("case", CASES["kinder"], ids=lambda c: c["why"])
def test_the_kinder_terms(case):
    assert settings.kinder(case["a"], case["b"]) == settings.kinder(case["b"], case["a"]) == case["both"]


@pytest.mark.parametrize("shop", ["z-shopping", "maison-sanaga"])
def test_what_every_shop_starts_with_could_be_saved(shop, monkeypatch):
    monkeypatch.setenv("SHOP_RULES", str(DATA.parent / "shops" / shop))
    common.shop_file.cache_clear()
    try:
        for field in settings.rules()["fields"]:
            assert settings.check(field, settings.first(field)) == settings.first(field)
        settings.together(settings.every({}))
    finally:
        common.shop_file.cache_clear()


def test_hours_are_in_a_time_zone_of_the_shops_country():
    days = [[["09:00", "18:00"]], *[[]] * 6]
    assert settings.check("shop.hours", {"days": days, "zone": "Europe/Paris"})["zone"] == "Europe/Paris"
    for zone in ("Africa/Douala", "Europe/Atlantis", "", 3):
        with pytest.raises(BadRequest):
            settings.check("shop.hours", {"days": days, "zone": zone})


# ---- Who ----

@pytest.mark.parametrize(("sub", "code"), [("grace", "role"), ("paul", "role"), ("bryan", "role"), ("lina", "staff"), ("user-1", "staff")])
def test_only_owners_and_managers(table, sub, code):
    for status, answer in (call("GET", sub=sub), do("save", sub, values={"returns.days": 30}), do("update", sub)):
        assert (status, answer["code"]) == (403, code)
    assert table.scan()["Items"] == []


def test_anyone_reads_what_is_published_and_only_that(table):
    assert call("GET", path="/settings") == (200, {"version": 0, "values": {}, "photos": {}, "plan": "prestige", "suspended": False})
    published(returns__days=30)
    do("save", values={"shop.business": SELLER})
    assert call("GET", path="/settings") == (200, {"version": 1, "values": {"returns.days": 30}, "photos": {}, "plan": "prestige", "suspended": False})


# ---- Drafts ----

def test_a_new_shop_has_what_its_files_say(table):
    status, now = call("GET")
    assert (status, now["version"], now["history"], "draft" in now, now["updates"]) == (200, 0, [], False, False)
    assert now["values"]["returns.days"] == 14 and now["values"]["shop.business"] is None


def test_a_draft_holds_only_what_changes(table):
    first = do("save", values={"returns.days": 30, "returns.refundDays": 14})[1]
    assert first["draft"]["values"] == {"returns.days": 30} and first["draft"]["by"] == "Sam"
    assert first["values"]["returns.days"] == 14
    both = do("save", "aicha", values={"returns.sendBack": "shop"})[1]
    assert both["draft"]["values"] == {"returns.days": 30, "returns.sendBack": "shop"}
    assert both["draft"]["rev"] != first["draft"]["rev"]
    # Back to what it was, one by one, leaves no draft.
    assert do("save", values={"returns.days": 14})[1]["draft"]["values"] == {"returns.sendBack": "shop"}
    assert "draft" not in do("save", values={"returns.sendBack": "customer"})[1]


def test_nothing_is_saved_when_one_value_is_wrong(table):
    assert do("save", values={"returns.days": 30, "returns.refundDays": 0})[0] == 400
    assert "draft" not in call("GET")[1]


@pytest.mark.parametrize("body", [{}, {"do": "save"}, {"do": "save", "values": {}}, {"do": "steal"}, {"do": ["save"]}, {"do": "restore", "version": 7}, {"do": "restore", "version": True}, [], "save"])
def test_nonsense_is_refused(table, body):
    assert call("POST", body)[0] == 400


def test_a_draft_can_be_thrown_away(table):
    do("save", values={"returns.days": 30})
    assert "draft" not in do("discard")[1]
    assert do("discard")[0] == 200


def test_two_people_saving_at_once_lose_nothing(table, monkeypatch):
    real, raced = settings._row, []

    def slow(name):
        row = real(name)
        if name == "draft" and not raced:
            raced.append(True)
            do("save", "aicha", values={"returns.sendBack": "shop"})
        return row

    monkeypatch.setattr(settings, "_row", slow)
    assert do("save", values={"returns.days": 30})[1]["draft"]["values"] == {"returns.days": 30, "returns.sendBack": "shop"}


# ---- Publishing ----

def test_publishing_makes_a_version(table):
    now = published(returns__days=30, shop__business=SELLER)
    assert (now["version"], now["by"], "draft" in now, now["started"]) == (1, "Sam", False, False)
    assert now["values"]["returns.days"] == 30 and now["values"]["shop.business"] == SELLER
    now = published("aicha", returns__sendBack="shop")
    assert now["values"]["returns.days"] == 30
    assert [(h["version"], h["by"], h["changed"]) for h in now["history"]] == [(2, "Aicha", ["returns.sendBack"]), (1, "Sam", ["returns.days", "shop.business"])]


def test_only_what_someone_saw_is_published(table):
    seen = do("save", values={"returns.days": 30})[1]["draft"]["rev"]
    do("save", "aicha", values={"returns.days": 1})
    assert do("publish", rev=seen)[1]["code"] == "changed"
    assert do("publish")[0] == 409
    assert call("GET")[1]["version"] == 0


def test_a_draft_is_published_once(table):
    rev = do("save", values={"returns.days": 30})[1]["draft"]["rev"]
    assert do("publish", rev=rev)[0] == 200
    assert do("publish", rev=rev)[0] == 409
    assert call("GET")[1]["version"] == 1


def test_an_earlier_version_comes_back_as_a_draft(table):
    published(returns__days=30), published(returns__days=60, shop__business=SELLER)
    back = do("restore", version=1)[1]
    assert (back["version"], back["draft"]["values"]) == (2, {"returns.days": 30, "shop.business": None})
    now = do("publish", rev=back["draft"]["rev"])[1]
    assert (now["version"], now["values"]["returns.days"], now["values"]["shop.business"]) == (3, 30, None)
    # As the shop was set up, before any version.
    assert do("restore", version=0)[1]["draft"]["values"] == {"returns.days": 14}
    assert "draft" not in do("restore", version=3)[1]


def test_the_history_shows_the_latest(table, monkeypatch):
    monkeypatch.setitem(settings.rules(), "historySize", 2)
    for days in (20, 21, 22):
        now = published(returns__days=days)
    assert [h["version"] for h in now["history"]] == [3, 2]


# ---- The site ----

class Amplify:
    def __init__(self, fails=False):
        self.asked, self.fails = [], fails

    def list_jobs(self, **_asked):
        if self.fails:
            raise ClientError({"Error": {"Code": "LimitExceededException"}}, "ListJobs")
        return {"jobSummaries": []}

    def start_job(self, **asked):
        self.asked.append(asked)
        if self.fails:
            raise ClientError({"Error": {"Code": "LimitExceededException"}}, "StartJob")


@pytest.mark.parametrize("fails", [False, True])
def test_publishing_updates_the_site_and_is_kept_when_that_fails(table, monkeypatch, fails):
    amplify, real = Amplify(fails), boto3.client
    monkeypatch.setenv("AMPLIFY_APP", "d123"), monkeypatch.setenv("AMPLIFY_BRANCH", "main")
    monkeypatch.setattr(settings.boto3, "client", lambda name, **k: amplify if name == "amplify" else real(name, **k))
    now = published(returns__days=30)
    assert (now["version"], now["updates"], now["started"]) == (1, True, not fails)
    assert do("update")[1]["started"] is not fails
    assert [(a["appId"], a["branchName"], a["jobType"]) for a in amplify.asked] == [("d123", "main", "RELEASE")] * 2


# ---- What orders keep ----

def test_an_order_gets_the_terms_in_force(table):
    assert settings.return_terms(NOW) == {"days": 14, "refundDays": 14, "sendBack": "customer", "outcomes": ["refund", "exchange"]}


def test_for_an_hour_the_kinder_of_the_old_and_the_new(table):
    published(returns__days=30, returns__sendBack="shop")
    now = datetime.now(UTC)
    # Better terms count at once, worse ones once the site surely shows them.
    assert settings.return_terms(now)["days"] == 30
    published(returns__days=20, returns__outcomes=["exchange"])
    published(returns__days=10)
    assert settings.return_terms(now) == {"days": 30, "refundDays": 14, "sendBack": "shop", "outcomes": ["refund", "exchange"]}
    assert settings.return_terms(now + timedelta(minutes=61)) == {"days": 10, "refundDays": 14, "sendBack": "shop", "outcomes": ["exchange"]}


HOME = [{"id": "home", "countries": ["FR"], "methods": {"standard": {"price": 5, "days": [1, 2]}}}]
CASH = [{"id": "cash", "areas": ["home"]}]


def test_delivery_and_payments_only_change_together_when_one_needs_the_other(table):
    assert do("save", values={"shipping.areas": HOME})[0] == 400
    assert do("save", values={"payments.methods": CASH})[0] == 400
    assert "draft" not in call("GET")[1]
    both = do("save", values={"shipping.areas": HOME, "payments.methods": CASH})[1]
    assert both["draft"]["values"] == {"shipping.areas": HOME, "payments.methods": CASH}
    # Taking back one of them would leave cash in an area that is not there.
    assert do("save", values={"shipping.areas": both["values"]["shipping.areas"]})[0] == 400


def test_a_long_list_of_areas_is_not_too_much(table):
    areas = [{"id": f"part-{i}", "countries": ["FR"], "cities": [f"Ville numero {i}-{n}" for n in range(30)], "methods": {}} for i in range(30)]
    status, now = do("save", values={"shipping.areas": areas + settings.first("shipping.areas")})
    assert status == 200 and len(now["draft"]["values"]["shipping.areas"]) == 39


def test_an_order_is_delivered_and_paid_as_published(table):
    now = datetime.now(UTC)
    as_set_up = {"areas": settings.first("shipping.areas"), "methods": settings.first("shipping.methods"), "payments": settings.first("payments.methods"), "guests": "anyone"}
    assert settings.selling(now) == [as_set_up]
    published(returns__days=30)
    assert settings.selling(now) == [as_set_up]
    published(shipping__areas=HOME, payments__methods=CASH)
    newest, before = settings.selling(now)
    assert newest == as_set_up | {"areas": HOME, "payments": CASH}
    assert {k: before[k] for k in as_set_up} == as_set_up
    # The site shows the change by then.
    assert settings.selling(now + timedelta(minutes=61)) == [newest]


def test_only_the_latest_changes_are_remembered(table):
    for price in range(1, 9):
        published(shipping__areas=[HOME[0] | {"methods": {"standard": {"price": price, "days": [1, 2]}}}], payments__methods=CASH)
    kept = settings.selling(datetime.now(UTC))
    assert [t["areas"][0]["methods"]["standard"]["price"] for t in kept] == [8, 7, 6, 5, 4, 3]


# ---- The home page ----

COVER = {"category": "bags", "eyebrow": {"en": "New", "fr": "Nouveau"}, "focus": "center"}


def sent(data=b"RIFF0000WEBPVP8 ", kind="image/webp"):
    photo = do("photo", type=kind)[1]["photo"]
    boto3.client("s3").put_object(Bucket="photos", Key=f"photos/{photo}", Body=data, ContentType=kind)
    return photo


def test_the_home_page_names_products_of_the_shop(table):
    title = {"en": "Ours", "fr": "Les notres"}
    assert do("save", values={"home.spotlight": "polo", "home.featured": {"title": title, "pieces": ["cap", "bag", "polo"]}})[0] == 200
    assert do("save", values={"home.spotlight": "hat"})[0] == 400
    assert do("save", values={"home.editorial": {"title": title, "category": "bags", "pieces": ["cap", "bag", "hat"]}})[0] == 400
    assert call("GET")[1]["draft"]["values"]["home.spotlight"] == "polo"


def test_what_the_shop_started_with_is_not_looked_up_again(table):
    # None of these is in the Products table of this test.
    cover = settings.first("home.featured")
    assert do("save", values={"home.featured": cover | {"pieces": cover["pieces"][:4]}})[0] == 200


def test_a_photo_that_was_sent_is_shown_to_the_team_then_given_to_the_build(table):
    photo = sent()
    now = do("save", values={"home.cover": COVER | {"image": {"photo": photo}}})[1]
    assert list(now["photos"]) == [photo] and "photos/" + photo in now["photos"][photo]
    assert call("GET", path="/settings")[1]["photos"] == {}
    assert do("publish", rev=now["draft"]["rev"])[1]["photos"].keys() == {photo}
    assert call("GET", path="/settings")[1]["photos"].keys() == {photo}


def test_only_photos_that_arrived_are_kept(table):
    assert do("save", values={"home.cover": COVER | {"image": {"photo": "a" * 32}}})[0] == 400
    assert do("save", values={"home.cover": COVER | {"image": {"photo": sent(b"<svg onload=1>")}}})[0] == 400
    assert do("photo", type="image/svg+xml")[0] == 400
    assert do("photo", sub="grace", type="image/webp")[0] == 403


# ---- The brand ----

LOOK = {"frame": "circle", "ground": "dark", "metal": "gold"}


def test_a_logo_has_to_have_arrived(table):
    assert do("save", values={"shop.emblem": LOOK | {"photo": "a" * 32, "fill": True}})[0] == 400
    photo = sent()
    now = published(shop__emblem=LOOK | {"photo": photo, "fill": True})
    assert now["photos"].keys() == {photo} and call("GET", path="/settings")[1]["photos"].keys() == {photo}
    # Letters have no photo, and the drawing it started with comes back.
    assert published(shop__emblem=LOOK | {"letters": "MB"})["photos"] == {}
    assert published(shop__emblem=None)["values"]["shop.emblem"] is None


def test_the_name_is_known_where_the_shop_writes_to_people(table):
    ours, name = boto3.resource("dynamodb").Table("staff"), lambda: common.shop_name()
    assert name() == "Z-Shopping" and people.called("z-shopping", "Z-Shopping") == "Z-Shopping"
    do("save", values={"shop.name": "Maison Bryan"})
    assert name() == "Z-Shopping", "only once it is published"
    published(shop__name="Maison Bryan")
    assert name() == "Maison Bryan" and people.called("z-shopping", "Z-Shopping") == "Maison Bryan"
    assert people.called("maison-sanaga", "Maison Sanaga") == "Maison Sanaga"
    assert ours.get_item(Key={"shop": "name#z-shopping", "id": "name"})["Item"] == {"shop": "name#z-shopping", "id": "name", "name": "Maison Bryan"}


def test_publishing_stands_when_the_console_cannot_be_told(table, monkeypatch):
    def refuse(*_):
        raise ClientError({"Error": {"Code": "AccessDeniedException"}}, "PutItem")

    monkeypatch.setattr(people, "call_shop", refuse)
    assert published(shop__name="Maison Bryan")["version"] == 1 and common.shop_name() == "Maison Bryan"
