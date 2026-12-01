import json
from decimal import Decimal

import pytest

import orders
from common import BadRequest

CATALOGUE = {
    "polo": {"id": "polo", "name": "Polo", "price_cents": Decimal(5500), "currency": "EUR",
             "sizes": ["S", "M"], "colors": [{"name": "Black", "hex": "#000000"}]},
    "tote": {"id": "tote", "name": "Tote", "price_cents": Decimal(4500), "currency": "EUR",
             "sizes": ["One size"], "colors": [{"name": "Cream", "hex": "#eeeeee"}]},
}


def lookup(ids):
    return {i: CATALOGUE[i] for i in ids if i in CATALOGUE}


def line(**overrides):
    return {"productId": "polo", "size": "M", "color": "Black", "quantity": 2} | overrides


def test_prices_come_from_the_catalogue_not_the_request():
    order = orders.build_order({"items": [line(unitPriceCents=1, price=1)]}, lookup)
    assert order["items"][0]["unitPriceCents"] == 5500
    assert order["totalCents"] == 11000
    assert order["currency"] == "EUR"


def test_totals_add_up_across_lines():
    body = {"items": [line(), {"productId": "tote", "size": "One size", "color": "Cream", "quantity": 1}]}
    assert orders.build_order(body, lookup)["totalCents"] == 2 * 5500 + 4500


@pytest.mark.parametrize(
    "body",
    [
        None,
        [],
        {"items": "polo"},
        {"items": []},
        {"items": [line()] * 21},
        {"items": ["polo"]},
        {"items": [line(productId="../etc")]},
        {"items": [line(productId="missing")]},
        {"items": [line(size="XXL")]},
        {"items": [line(color="Pink")]},
        {"items": [line(quantity=0)]},
        {"items": [line(quantity=11)]},
        {"items": [line(quantity=1.5)]},
        {"items": [line(quantity="2")]},
        {"items": [line(quantity=True)]},
    ],
)
def test_rejects_bad_orders(body):
    with pytest.raises(BadRequest):
        orders.build_order(body, lookup)


class FakeOrdersTable:
    def __init__(self):
        self.items = []

    def put_item(self, Item, ConditionExpression):
        self.items.append(Item)

    def query(self, **_kwargs):
        return {"Items": list(reversed(self.items))}


class FakeResource:
    def __init__(self, table):
        self.table = table

    def Table(self, _name):
        return self.table


@pytest.fixture
def orders_table(monkeypatch):
    table = FakeOrdersTable()
    monkeypatch.setenv("ORDERS_TABLE", "orders")
    monkeypatch.setenv("PRODUCTS_TABLE", "products")
    monkeypatch.setattr(orders, "_resource", lambda: FakeResource(table))
    monkeypatch.setattr(orders, "_lookup_products", lookup)
    return table


def event(method, body=None, sub="user-1"):
    claims = {"sub": sub} if sub else {}
    return {
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": claims}}},
        "body": json.dumps(body) if body is not None else None,
    }


def test_post_creates_a_pending_order_for_the_signed_in_user(orders_table):
    result = orders.handler(event("POST", {"items": [line()]}), None)
    assert result["statusCode"] == 201
    saved = orders_table.items[0]
    assert saved["userId"] == "user-1"
    assert saved["status"] == "PENDING_PAYMENT"
    assert saved["totalCents"] == 11000


def test_get_lists_only_the_callers_orders(orders_table):
    orders.handler(event("POST", {"items": [line()]}), None)
    result = orders.handler(event("GET"), None)
    assert result["statusCode"] == 200
    assert len(json.loads(result["body"])["orders"]) == 1


def test_requires_a_signed_in_user(orders_table):
    assert orders.handler(event("GET", sub=None), None)["statusCode"] == 401


def test_bad_json_is_a_400_not_a_500(orders_table):
    bad = event("POST")
    bad["body"] = "{not json"
    assert orders.handler(bad, None)["statusCode"] == 400


def test_oversized_body_is_rejected(orders_table):
    big = event("POST")
    big["body"] = json.dumps({"items": [line()], "padding": "x" * 20_000})
    assert orders.handler(big, None)["statusCode"] == 400
    assert orders_table.items == []
