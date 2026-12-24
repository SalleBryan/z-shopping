"""The stock as staff change it, against a simulated DynamoDB so its conditions are the real ones."""

import json

import boto3
import pytest
from botocore.exceptions import ClientError
from moto import mock_aws

import pieces
import staff as people
import stock
import stockroom
from people import staff_table, works
from test_orders import event
from test_stock import INDEXES

POLO = {"id": "polo", "name": "Polo", "price_cents": 5500, "colors": [{"id": "black"}, {"id": "white"}], "sizes": ["S", "M"], "images": []}


@pytest.fixture
def shop(monkeypatch):
    with mock_aws():
        resource = boto3.resource("dynamodb")
        for name, value in (("PRODUCTS_TABLE", "products"), ("STOCK_TABLE", "stock"), ("ORDERS_TABLE", "orders"), ("STAFF_TABLE", "staff"), ("PHOTOS_BUCKET", "photos"), ("SHOP", "z-shopping")):
            monkeypatch.setenv(name, value)
        monkeypatch.setattr(people, "has_two_step", lambda _who: True)
        pieces._bucket_client.cache_clear()
        team = staff_table(resource)
        for person, role in (("aicha", "owner"), ("sam", "manager"), ("cleo", "catalogue"), ("grace", "orders"), ("paul", "accounts")):
            works(team, person, role)
        works(team, "bryan", "platform", shop="*"), works(team, "lina", "orders", shop="maison-sanaga")
        team.put_item(Item={"shop": "z-shopping", "id": "support", "until": "2999-01-01"})
        for name in ("products", "stock"):
            resource.create_table(TableName=name, BillingMode="PAY_PER_REQUEST", KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}], AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}])
        resource.create_table(
            TableName="orders", BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": "userId", "KeyType": "HASH"}, {"AttributeName": "orderId", "KeyType": "RANGE"}],
            AttributeDefinitions=[{"AttributeName": n, "AttributeType": "S"} for n in dict.fromkeys(["userId", "orderId", *(k for _, a, b, _ in INDEXES for k in (a, b))])],
            GlobalSecondaryIndexes=[{"IndexName": i, "Projection": {"ProjectionType": p}, "KeySchema": [{"AttributeName": a, "KeyType": "HASH"}, {"AttributeName": b, "KeyType": "RANGE"}]} for i, a, b, p in INDEXES],
        )
        resource.Table("products").put_item(Item=POLO), resource.Table("products").put_item(Item=POLO | {"id": "cap", "hidden": True})
        resource.Table("stock").put_item(Item={"id": "polo", "left": {"black|S": 5, "black|M": 0}})
        yield resource


def call(method, body=None, sub="grace"):
    result = stockroom.handler(event(method, body, sub=sub), None)
    return result["statusCode"], json.loads(result["body"])


def do(what, sub="grace", product="polo", **more):
    return call("POST", {"do": what, "id": product} | more, sub=sub)


def now(product="polo"):
    return next(s for s in call("GET")[1]["stock"] if s["id"] == product)


def order(resource, number, status, quantity=1, size="S", **more):
    resource.Table("orders").put_item(Item={
        "userId": "u", "orderId": number, "status": status, "createdAt": f"2026-12-0{number}", "items": [{"productId": "polo", "color": "black", "size": size, "quantity": quantity}],
    } | more)


def test_what_there_is(shop):
    assert now() == {"id": "polo", "left": {"black|S": 5, "black|M": 0}, "waiting": {}, "changes": []}
    assert now("cap") == {"id": "cap", "left": {}, "waiting": {}, "hidden": True, "changes": []}


def test_sold_pieces_are_on_the_shelf_until_they_are_packed(shop):
    for number, status in enumerate(("PENDING_PAYMENT", "PAID", "CONFIRMED", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED"), 1):
        order(shop, str(number), status, quantity=number)
    held = [{"productId": "polo", "color": "white", "size": "M", "quantity": 1}]
    order(shop, "8", "DELIVERED", returnsOpen="open", returnsSince="2026-12-08", returns=[{"status": "ACCEPTED", "held": held}, {"status": "EXCHANGED", "held": held}])
    assert now()["waiting"] == {"black|S": 6, "white|M": 1}


def test_what_arrived_is_added_and_starts_a_count(shop):
    status, answer = do("arrived", pieces={"black|S": 3, "white|S": 4})
    assert status == 200 and answer["item"]["left"] == {"black|S": 8, "black|M": 0, "white|S": 4}
    [change] = answer["item"]["changes"]
    assert (change["what"], change["by"]) == ("arrived", "Grace") and "byId" not in change
    assert change["pieces"] == [{"variant": "black|S", "was": 5, "now": 8}, {"variant": "white|S", "now": 4}]
    assert stock.read_levels(shop, ["polo"])["polo"]["white|S"] == 4


def test_a_product_nobody_counted_yet(shop):
    status, answer = do("counted", product="cap", pieces={"black|S": 0, "black|M": 2})
    assert status == 200 and answer["item"]["left"] == {"black|S": 0, "black|M": 2} and answer["item"]["hidden"]


def test_a_count_stays_right_when_an_order_comes_in(shop):
    rev = do("arrived", pieces={"black|M": 1})[1]["item"]["rev"]
    # They count 7 where the page says 5, and one is sold before they save.
    shop.Table("stock").update_item(Key={"id": "polo"}, UpdateExpression="SET #l.#v = :n", ExpressionAttributeNames={"#l": "left", "#v": "black|S"}, ExpressionAttributeValues={":n": 4})
    status, answer = do("counted", pieces={"black|S": 2}, rev=rev)
    assert status == 200 and answer["item"]["left"]["black|S"] == 6


def test_an_order_in_the_middle_of_saving_is_taken_into_account(shop, monkeypatch):
    real, calls = stockroom._after, []

    def slow(left, asked):
        if not calls:
            shop.Table("stock").update_item(Key={"id": "polo"}, UpdateExpression="SET #l.#v = :n", ExpressionAttributeNames={"#l": "left", "#v": "black|S"}, ExpressionAttributeValues={":n": 4})
        calls.append(left)
        return real(left, asked)

    monkeypatch.setattr(stockroom, "_after", slow)
    assert do("arrived", pieces={"black|S": 10})[1]["item"]["left"]["black|S"] == 14 and len(calls) == 2


def test_never_below_nothing(shop):
    assert do("counted", pieces={"black|S": -9})[1]["item"]["left"]["black|S"] == 0


def test_two_people_do_not_add_up(shop):
    assert do("arrived", pieces={"black|S": 3})[0] == 200
    status, answer = do("arrived", sub="sam", pieces={"black|S": 3})
    assert status == 409 and answer["code"] == "changed" and now()["left"]["black|S"] == 8
    assert do("arrived", sub="sam", pieces={"black|S": 3}, rev=now()["rev"])[0] == 200


def test_nothing_new_writes_nothing(shop):
    assert do("counted", pieces={"black|S": 0})[1]["item"]["changes"] == []


def test_it_can_stop_being_counted(shop):
    status, answer = do("stop")
    assert status == 200 and answer["item"]["left"] == {} and answer["item"]["changes"][0]["what"] == "stop"
    assert stock.read_levels(shop, ["polo"]) == {"polo": {}}
    assert do("stop", product="cap")[1]["item"]["changes"] == []


def test_only_the_last_changes_are_kept(shop):
    rev = None
    for _ in range(22):
        rev = do("arrived", pieces={"black|S": 1}, **({"rev": rev} if rev else {}))[1]["item"]["rev"]
    assert len(now()["changes"]) == 20 and now()["left"]["black|S"] == 27


def test_an_edited_product_comes_with_its_looks(shop):
    shop.Table("products").put_item(Item=POLO | {"edition": 1, "name": {"en": "New polo", "fr": "Polo neuf"}, "brand": "b", "category": "clothing", "subcategory": "t", "images": [{"photo": "a" * 32}]})
    status, answer = call("GET")
    [polo] = [s for s in answer["stock"] if s["id"] == "polo"]
    assert polo["edition"] == 1 and polo["card"]["name"]["fr"] == "Polo neuf" and polo["sizes"] == ["S", "M"] and polo["colors"][0]["id"] == "black"
    assert status == 200 and list(answer["photos"]) == ["a" * 32]


@pytest.mark.parametrize("body", [
    [], {}, {"do": "steal", "id": "polo"}, {"do": "arrived"}, {"do": "arrived", "id": "no such"}, {"do": "arrived", "id": "nope", "pieces": {"black|S": 1}},
    {"do": "arrived", "id": "polo"}, {"do": "arrived", "id": "polo", "pieces": {}}, {"do": "arrived", "id": "polo", "pieces": {"red|S": 1}}, {"do": "arrived", "id": "polo", "pieces": ["black|S"]},
    *({"do": "counted", "id": "polo", "pieces": {"black|S": n}} for n in (1.5, "3", True, None, 10_000, -10_000)),
])
def test_what_makes_no_sense_is_refused(shop, body):
    assert call("POST", body)[0] == 400 and now()["changes"] == []


@pytest.mark.parametrize(("person", "allowed"), [("aicha", True), ("sam", True), ("cleo", True), ("grace", True), ("paul", False), ("bryan", False), ("lina", False), ("nobody", False)])
def test_who_may(shop, person, allowed):
    assert call("GET", sub=person)[0] == (200 if allowed else 403)
    assert do("arrived", sub=person, pieces={"black|S": 1})[0] == (200 if allowed else 403)


def test_a_fault_is_said(shop, monkeypatch):
    def broken(*_a, **_k):
        raise ClientError({"Error": {"Code": "Oops"}}, "GetItem")
    monkeypatch.setattr(stockroom, "every", broken)
    assert call("GET")[0] == 500
