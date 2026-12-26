"""Alerts on products, against a simulated DynamoDB so its conditions are the real ones."""

import json
from datetime import UTC, datetime, timedelta

import pytest

import alert_rules
import alert_sender
import alerts
import common
import stockroom
import terms
from conftest import DATA
from message_channels import GSM, NotSent
from scripts.message_templates import _alert
from test_stock import shop  # noqa: F401  (a fixture)

CASES = json.loads((DATA.parent / "lib" / "alerts.cases.json").read_text(encoding="utf-8"))
NOON = datetime(2026, 12, 28, 11, tzinfo=UTC)
POLO = {
    "id": "polo", "name": {"en": "Johnny collar polo", "fr": "Polo col Johnny"}, "price_cents": 10000, "currency": "EUR",
    "colors": [{"id": "black", "label": {"en": "Black", "fr": "Noir"}}, {"id": "white", "label": {"en": "White", "fr": "Blanc"}}], "sizes": ["S", "M"],
}


class Phone:
    def __init__(self):
        self.got, self.broken = [], 0

    def send(self, phone, said):
        if self.broken:
            self.broken -= 1
            raise NotSent("no answer")
        self.got.append((phone, said))
        return f"id-{len(self.got)}"


class Alerts:
    """The shop of test_stock with alerts on: black|M has 3 left, black|S none."""

    def __init__(self, shop, phone):  # noqa: F811
        self.shop, self.phone = shop, phone
        self.table, self.products = shop.resource.Table("alerts"), shop.resource.Table("products")

    def call(self, what, **more):
        result = alerts.handler({"body": json.dumps({"do": what} | more)}, None)
        return result["statusCode"], json.loads(result["body"])

    def ask(self, n=1, kind="back", **more):
        asked = {"kind": kind, "product": "polo", "channel": "sms", "phone": f"+33612345{n:03}", "country": "FR", "locale": "fr"}
        if kind == "back":
            asked |= {"color": "black", "size": "S"}
        return self.call("ask", **(asked | more))

    def left(self, n, variant="black|S"):
        self.shop.stock.update_item(Key={"id": "polo"}, UpdateExpression="SET #l.#v = :n", ExpressionAttributeNames={"#l": "left", "#v": variant}, ExpressionAttributeValues={":n": n})

    def costs(self, cents, **more):
        self.products.put_item(Item=POLO | {"price_cents": cents} | more)

    def rows(self):
        return [r for r in self.table.scan()["Items"] if r["product"] != alerts.OPEN]

    def open(self):
        return [r["id"] for r in self.table.scan()["Items"] if r["product"] == alerts.OPEN]

    def run(self, now=NOON):
        return alert_sender.run(self.shop.resource, now)

    def told(self):
        return [phone[-3:] for phone, _ in self.phone.got]


@pytest.fixture
def on(shop, monkeypatch):  # noqa: F811
    phone, text = Phone(), {"AttributeType": "S"}
    monkeypatch.setenv("ALERTS_TABLE", "alerts")
    monkeypatch.setenv("MESSAGE_CHANNELS", '{"sms":"ZSHOP"}')
    monkeypatch.setattr(alert_sender, "channel", lambda _name: phone)
    shop.resource.create_table(
        TableName="alerts", BillingMode="PAY_PER_REQUEST",
        KeySchema=[{"AttributeName": "product", "KeyType": "HASH"}, {"AttributeName": "id", "KeyType": "RANGE"}],
        AttributeDefinitions=[{"AttributeName": n} | text for n in ("product", "id", "who")],
        GlobalSecondaryIndexes=[{"IndexName": "who", "Projection": {"ProjectionType": "KEYS_ONLY"}, "KeySchema": [{"AttributeName": "who", "KeyType": "HASH"}]}],
    )
    shop.resource.Table("products").put_item(Item=POLO)
    return Alerts(shop, phone)


# The rules

@pytest.mark.parametrize("case", CASES["cheaper"])
def test_a_price_is_told_once_it_is_low_enough(case):
    assert alert_rules.cheap_enough(case["asked"], case["now"]) is case["told"]


@pytest.mark.parametrize("case", CASES["people"])
def test_a_few_are_told_for_each_piece(case):
    assert alert_rules.how_many(case["left"], case["asked"], case["told"]) == case["next"]


@pytest.mark.parametrize(("country", "hour", "up"), [("FR", 8, True), ("FR", 7, False), ("FR", 18, True), ("FR", 19, False), ("CM", 8, True), ("JP", 8, True), ("JP", 12, False)])
def test_nobody_is_woken_up(country, hour, up):
    assert alert_rules.awake(country, NOON.replace(hour=hour)) is up


# Asking

def test_somebody_asks_and_is_told_once_it_is_back(on):
    status, body = on.ask()
    assert status == 200 and body["alert"]["kind"] == "back" and body["alert"]["variant"] == "black|S"
    assert "phone" not in body["alert"]
    assert on.run() == 0, "still sold out"
    on.left(1)
    assert on.run() == 1 and on.run() == 0
    [(phone, said)] = on.phone.got
    assert phone == "+33612345001" and said.name == "alert_back"
    assert said.text().startswith("De nouveau en stock chez Z-Shopping : Polo col Johnny, Noir, S.")
    assert "/fr/products/polo/?color=black&size=S" in said.text()
    # The number is gone with it, and nobody looks at the product again.
    assert on.rows() == [] and on.open() == []


def test_the_same_number_waits_once_and_its_key_is_not_given_again(on):
    first = on.ask()[1]["alert"]
    assert on.ask()[1] == {"already": True} and len(on.rows()) == 1
    assert on.rows()[0]["key"] == first["key"]


def test_what_is_not_sold_out_needs_no_alert(on):
    status, body = on.ask(size="M")
    assert (status, body["code"], body["availability"]["polo"]["black|M"]) == (409, "back", 3)
    # White is not counted, so there is always some.
    assert on.ask(color="white")[0] == 409


@pytest.mark.parametrize("odd", [
    {"kind": "news"}, {"product": "gone"}, {"product": "../x"}, {"color": "red"}, {"size": "XL"}, {"size": 4}, {"phone": "12"}, {"channel": "fax"}, {"channel": None}, {"country": "France"}, {"country": None},
])
def test_odd_ones_are_refused(on, odd):
    assert on.ask(**odd)[0] == 400 and on.rows() == [] and on.open() == []


def test_one_number_cannot_fill_the_list(on, monkeypatch):
    monkeypatch.setitem(alert_rules.rules(), "mostPerPhone", 1)
    assert on.ask()[0] == 200
    status, body = on.ask(kind="price")
    assert (status, body["code"]) == (409, "many")
    assert on.ask(2)[0] == 200


def test_a_plan_without_alerts_takes_none_and_sends_none(on, monkeypatch):
    on.ask()
    on.left(5)
    monkeypatch.setattr(terms, "has", lambda feature: feature != "alerts")
    assert on.ask(2)[0] == 400 and on.run() == 0
    monkeypatch.setattr(terms, "has", lambda feature: feature == "alerts")
    assert on.ask(2, kind="price")[0] == 200, "also without messages about orders"
    assert on.run() == 1


def test_a_suspended_shop_takes_none_and_sends_none(on, monkeypatch):
    on.ask()
    on.left(5)
    monkeypatch.setattr(terms, "suspended", lambda: True)
    status, body = on.ask(2)
    assert (status, body["code"]) == (409, "suspended") and on.run() == 0


def test_only_who_asked_can_stop_it(on):
    alert = on.ask()[1]["alert"]
    own = {k: alert[k] for k in ("product", "id", "key")}
    assert on.call("mine", alerts=[own])[1] == {"waiting": [{"product": "polo", "id": alert["id"]}]}
    other = own | {"key": "a" * 22}
    assert on.call("mine", alerts=[other])[1] == {"waiting": []}
    assert on.call("stop", alert=other)[0] == 200 and len(on.rows()) == 1
    assert on.call("stop", alert=own)[0] == 200 and on.rows() == []
    assert on.call("stop", alert=own)[0] == 200, "twice is fine"
    for wrong in ({}, own | {"key": "é" * 22}, own | {"id": "#open"}, own | {"product": "#open"}, None):
        assert on.call("stop", alert=wrong)[0] == 400
    assert on.call("mine", alerts=[])[0] == on.call("news")[0] == 400


# Sending

def test_those_who_asked_first_are_told_first(on):
    for n in range(1, 9):
        on.ask(n)
    on.left(1)
    assert on.run() == 3 and on.told() == ["001", "002", "003"]
    assert on.run(NOON + timedelta(minutes=10)) == 0, "one piece is not worth more people"
    on.left(2)
    assert on.run(NOON + timedelta(minutes=20)) == 3, "one more came in"
    on.left(1)
    assert on.run(NOON + timedelta(hours=4)) == 2, "still there hours later: the next ones"
    assert on.told() == [f"00{n}" for n in range(1, 9)]


def test_a_lower_price_is_told_and_a_little_lower_one_is_not(on):
    on.ask(kind="price")
    on.costs(9600)
    assert on.run() == 0
    on.costs(8050)
    assert on.run() == 1
    said = on.phone.got[0][1]
    assert said.name == "alert_price" and "80.5 EUR au lieu de 100 EUR" in said.text()
    assert "/fr/products/polo/ " in said.text()


def test_a_lower_price_is_not_told_while_it_is_sold_out_or_off_sale(on):
    on.ask(kind="price")
    on.costs(5000, hidden=True)
    assert on.run() == 0
    on.shop.stock.put_item(Item={"id": "polo", "left": {f"{c}|{s}": 0 for c in ("black", "white") for s in ("S", "M")}})
    on.costs(5000)
    assert on.run() == 0
    on.left(1, "white|M")
    assert on.run() == 1


def test_a_product_nobody_counts_any_more_is_back(on):
    for n in range(1, 6):
        on.ask(n)
    on.shop.stock.delete_item(Key={"id": "polo"})
    assert on.run() == 5


def test_a_size_the_shop_no_longer_sells_is_not_back(on):
    on.ask()
    on.costs(10000, sizes=["M"])
    on.left(5)
    assert on.run() == 0


def test_night_is_waited_out(on):
    on.ask()
    on.left(3)
    assert on.run(NOON.replace(hour=22)) == 0
    assert on.run(NOON + timedelta(days=1)) == 1


def test_a_message_that_was_refused_is_tried_again_then_given_up(on):
    on.ask(), on.ask(2)
    on.left(5)
    on.phone.broken = 1
    assert on.run() == 1 and on.told() == ["002"] and on.rows()[0]["tries"] == 1
    on.phone.broken = 2
    assert on.run() == on.run() == 0 and on.rows() == []


def test_a_run_sends_only_so_many(on, monkeypatch):
    monkeypatch.setitem(alert_rules.rules(), "perRun", 2)
    for n in range(1, 6):
        on.ask(n)
    on.left(9)
    assert [on.run(), on.run(), on.run(), on.run()] == [2, 2, 1, 0]


def test_somebody_who_asks_just_as_the_product_is_closed_is_not_forgotten(on):
    marker = {"product": alerts.OPEN, "id": "polo", "token": "old"}
    on.ask()
    alert_sender._close(on.table, marker)
    assert on.open() == ["polo"]


# What the shop sees

def test_the_shop_sees_how_many_and_never_who(on):
    on.ask(), on.ask(2), on.ask(3, kind="price")
    assert alerts.wanted() == {"polo": {"back": {"black|S": 2}, "price": {"100": 1}}} == alerts.wanted("polo")
    assert alerts.wanted("other") == {}
    shown = stockroom._shown(POLO, {}, {}, [], alerts.wanted())
    assert shown["asked"] == {"black|S": 2} and "336" not in json.dumps(shown)


def test_a_shop_without_messages_has_nobody_waiting(monkeypatch):
    monkeypatch.delenv("ALERTS_TABLE", raising=False)
    assert alerts.wanted() == {}


@pytest.mark.parametrize("name", ["z-shopping", "maison-sanaga"])
def test_alerts_are_short_and_plain_enough_for_any_phone(monkeypatch, name):
    monkeypatch.setenv("SHOP_RULES", str(DATA.parent / "shops" / name))
    common.shop_file.cache_clear()
    for locale in common.shop_settings()["locales"]:
        for kind in alerts.KINDS:
            text = _alert(kind, locale["id"]).text()
            assert set(text) <= GSM and len(text) <= 306, (kind, locale["id"], set(text) - GSM, len(text))
    common.shop_file.cache_clear()
