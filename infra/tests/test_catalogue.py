"""Prices and hidden products, against a simulated DynamoDB so its conditions are the real ones."""

import json

import boto3
import pytest
from moto import mock_aws

import catalogue
import orders
import products
import rebuild
import staff as people
import stock
from orders import PriceChanged
from people import settings_table, staff_table, works
from scripts.seed_products import load
from stock import OutOfStock
from test_orders import RULES, body as order_body, event, line

SHOES = {"id": "polo", "name": "Polo", "brand": "b", "category": "clothing", "subcategory": "t-shirts-polos", "description": "d", "price": 55, "colors": [{"id": "black"}], "sizes": ["M"], "images": []}


@pytest.fixture
def table(monkeypatch):
    with mock_aws():
        resource = boto3.resource("dynamodb")
        for name, value in (("PRODUCTS_TABLE", "products"), ("STOCK_TABLE", "stock"), ("STAFF_TABLE", "staff"), ("SETTINGS_TABLE", "settings"), ("PHOTOS_BUCKET", "photos"), ("SHOP", "z-shopping")):
            monkeypatch.setenv(name, value)
        monkeypatch.delenv("AMPLIFY_APP", raising=False)
        monkeypatch.setattr(people, "has_two_step", lambda _who: True)
        monkeypatch.setattr(products, "_table", None)
        team = staff_table(resource)
        works(team, "aicha", "owner"), works(team, "sam", "manager"), works(team, "cleo", "catalogue"), works(team, "grace", "orders"), works(team, "paul", "accounts")
        works(team, "bryan", "platform", shop="*"), works(team, "lina", "catalogue", shop="maison-sanaga")
        team.put_item(Item={"shop": "z-shopping", "id": "support", "until": "2999-01-01"})
        settings_table(resource)
        for name in ("products", "stock"):
            resource.create_table(
                TableName=name, BillingMode="PAY_PER_REQUEST", KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}], AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}],
            )
        table = resource.Table("products")
        load(table, [SHOES, SHOES | {"id": "cap", "price": 20}], "EUR")
        yield table


def call(method, body=None, sub="cleo"):
    result = catalogue.handler(event(method, body, sub=sub), None)
    return result["statusCode"], json.loads(result["body"])


def do(what, product="polo", sub="cleo", **more):
    return call("POST", {"do": what, "id": product} | more, sub=sub)


def now(product="polo"):
    return next(p for p in call("GET")[1]["products"] if p["id"] == product)


def availability(*ids):
    return json.loads(stock.handler({"queryStringParameters": {"ids": ",".join(ids)}}, None)["body"])


def ordered(**extra):
    return orders.build_order(order_body([line(productId="polo", size="M", color="black", quantity=2)], **extra), orders._lookup_products, [RULES])


def test_a_new_price_is_what_the_next_order_pays(table):
    status, answer = do("price", price=60, was=55)
    assert status == 200 and answer["product"]["price"] == 60 and answer["product"]["priced"]
    assert ordered()["itemsCents"] == 12000
    assert availability("polo", "cap", "nope")["products"] == {"polo": {"price": 60}, "cap": {"price": 20}}
    [change] = now()["changes"]
    assert (change["what"], change["was"], change["now"], change["by"]) == ("price", 55, 60, "Cleo") and "byId" not in change


def test_nobody_pays_another_price_than_the_one_they_saw(table):
    assert ordered(itemsCents=11000)["itemsCents"] == 11000
    do("price", price=60, was=55)
    with pytest.raises(PriceChanged) as refused:
        ordered(itemsCents=11000)
    assert refused.value.products == {"polo": {"price": 60}}


def test_a_price_is_only_changed_by_someone_who_saw_it(table):
    assert do("price", price=60, was=55)[0] == 200
    status, answer = do("price", sub="sam", price=70, was=55)
    assert (status, answer["code"]) == (409, "changed") and now()["price"] == 60


def test_two_changes_at_the_same_moment_do_not_both_pass(table, monkeypatch):
    real = catalogue._set_price

    def meanwhile(row, body):
        monkeypatch.setitem(catalogue.ACTIONS, "price", real)
        assert do("price", sub="sam", price=70, was=55)[0] == 200
        return real(row, body)

    monkeypatch.setitem(catalogue.ACTIONS, "price", meanwhile)
    assert do("price", price=60, was=55)[0] == 409 and now()["price"] == 70


def test_a_price_can_be_confirmed_as_it_is(table):
    assert do("price", price=55, was=55)[1]["product"] | {"changes": []} == {"id": "polo", "price": 55, "priced": True, "changes": []}
    assert [c["what"] for c in now()["changes"]] == ["confirm"]
    do("price", price=55, was=55)
    assert len(now()["changes"]) == 1  # Saying it twice changes nothing.


@pytest.mark.parametrize("price", [0, -5, 9.5, "60", True, None, 100000001])
def test_prices_that_make_no_sense_are_refused(table, price):
    assert do("price", price=price, was=55)[0] == 400 and now()["price"] == 55


@pytest.mark.parametrize("body", [{}, {"do": "sell", "id": "polo"}, {"do": "hide"}, {"do": "hide", "id": "../x"}, {"do": "hide", "id": "nope"}, {"do": ["hide"], "id": "polo"}, []])
def test_what_cannot_be_done(table, body):
    assert call("POST", body)[0] == 400


def test_a_hidden_product_cannot_be_ordered_and_is_nowhere_to_be_seen(table):
    boto3.resource("dynamodb").Table("stock").put_item(Item={"id": "polo", "left": {"black|M": 4}})
    assert do("hide")[1]["product"]["hidden"]
    with pytest.raises(OutOfStock) as refused:
        ordered()
    assert refused.value.levels == {"polo": {"*": 0}}
    live = availability("polo", "cap")
    assert live == {"availability": {"polo": {"*": 0}}, "products": {"polo": {"price": 55, "hidden": True}, "cap": {"price": 20}}}
    assert [p["id"] for p in json.loads(products.handler({}, None)["body"])["products"]] == ["cap"]
    assert products.handler({"pathParameters": {"id": "polo"}}, None)["statusCode"] == 404
    do("show")
    assert "hidden" not in now() and ordered() and availability("polo")["availability"] == {"polo": {"black|M": 4}}
    assert [c["what"] for c in now()["changes"]] == ["show", "hide"]


def test_only_the_latest_changes_are_kept(table):
    most = catalogue.rules()["historySize"]
    for price in range(56, 56 + most + 3):
        assert do("price", price=price, was=price - 1)[0] == 200
    assert len(now()["changes"]) == most and now()["changes"][0]["now"] == 55 + most + 3


@pytest.mark.parametrize(("who", "may"), [("aicha", True), ("sam", True), ("cleo", True), ("grace", False), ("paul", False), ("bryan", False), ("lina", False), ("nobody", False)])
def test_who_may(table, who, may):
    assert call("GET", sub=who)[0] == do("hide", sub=who)[0] == (200 if may else 403)


def test_loading_the_catalogue_again_keeps_what_staff_changed(table):
    do("price", price=60, was=55), do("hide")
    assert load(table, [SHOES | {"price": 50, "name": "Polo shirt", "tag": "new"}, SHOES | {"id": "cap", "price": 25}], "EUR") == 1
    row = table.get_item(Key={"id": "polo"})["Item"]
    assert (row["price_cents"], row["hidden"], row["name"], row["tag"]) == (6000, True, "Polo shirt", "new")
    assert now("cap")["price"] == 25
    load(table, [SHOES], "EUR")
    assert "tag" not in table.get_item(Key={"id": "polo"})["Item"]


class Amplify:
    def __init__(self, waiting):
        self.waiting, self.started = waiting, 0

    def list_jobs(self, **_asked):
        return {"jobSummaries": [{"status": s} for s in self.waiting]}

    def start_job(self, **_asked):
        self.started += 1


@pytest.mark.parametrize(("waiting", "started"), [([], 1), (["RUNNING", "SUCCEED"], 1), (["PENDING", "RUNNING"], 0)])
def test_the_site_is_built_again_once_for_many_changes(table, monkeypatch, waiting, started):
    amplify, real = Amplify(waiting), boto3.client
    monkeypatch.setenv("AMPLIFY_APP", "d123"), monkeypatch.setenv("AMPLIFY_BRANCH", "main")
    monkeypatch.setattr(rebuild.boto3, "client", lambda name, **k: amplify if name == "amplify" else real(name, **k))
    assert do("price", price=60, was=55)[0] == 200 and amplify.started == started
    do("price", price=60, was=60)  # Nothing that anyone sees.
    assert amplify.started == started
