import json
from decimal import Decimal

import pytest

import products

ITEMS = [
    {"id": "polo", "name": "Polo", "category": "clothing", "subcategory": "t-shirts-polos", "price_cents": Decimal(5500), "internal_note": "x"},
    {"id": "af1", "name": "AF1", "category": "shoes", "subcategory": "sneakers", "price_cents": Decimal(11500)},
]


class FakeTable:
    def get_item(self, Key):
        match = [i for i in ITEMS if i["id"] == Key["id"]]
        return {"Item": match[0]} if match else {}

    def scan(self, **_kwargs):
        return {"Items": list(ITEMS)}


@pytest.fixture(autouse=True)
def fake_table(monkeypatch):
    monkeypatch.setattr(products, "table", lambda: FakeTable())


def body(result):
    return json.loads(result["body"])


def test_lists_products_with_public_fields_only():
    result = products.handler({}, None)
    assert result["statusCode"] == 200
    listed = body(result)["products"]
    assert [p["id"] for p in listed] == ["af1", "polo"]
    assert all("internal_note" not in p for p in listed)
    assert listed[1]["price_cents"] == 5500


def test_filters_by_category():
    result = products.handler({"queryStringParameters": {"category": "shoes"}}, None)
    assert [p["id"] for p in body(result)["products"]] == ["af1"]


def test_filters_by_subcategory():
    result = products.handler({"queryStringParameters": {"subcategory": "t-shirts-polos"}}, None)
    assert [p["id"] for p in body(result)["products"]] == ["polo"]
    assert body(result)["products"][0]["subcategory"] == "t-shirts-polos"


def test_a_category_with_no_products_is_an_empty_list_not_an_error():
    # New categories come from data, so an unknown-but-valid id is not a client error.
    result = products.handler({"queryStringParameters": {"category": "watches"}}, None)
    assert result["statusCode"] == 200 and body(result)["products"] == []


@pytest.mark.parametrize("bad", ["Shoes", "../x", "a b", "x" * 100])
def test_malformed_filters_are_a_400(bad):
    assert products.handler({"queryStringParameters": {"category": bad}}, None)["statusCode"] == 400
    assert products.handler({"queryStringParameters": {"subcategory": bad}}, None)["statusCode"] == 400


def test_gets_one_product():
    result = products.handler({"pathParameters": {"id": "polo"}}, None)
    assert body(result)["name"] == "Polo"


@pytest.mark.parametrize("product_id", ["nope", "../../etc", "A" * 200])
def test_missing_or_malformed_ids_are_404(product_id):
    assert products.handler({"pathParameters": {"id": product_id}}, None)["statusCode"] == 404
