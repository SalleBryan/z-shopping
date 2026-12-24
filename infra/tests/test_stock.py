"""Live stock against a simulated DynamoDB, so its conditions and transactions are the real ones."""

import json
from datetime import UTC, datetime, timedelta

import boto3
import pytest
from moto import mock_aws

import holds
import orders
import payment_providers
import payments
import stock
from people import settings_table
from payment_providers import ProviderError, Started, State
from scripts.seed_products import open_stock
from scripts.set_stock import change
from test_orders import RULES, body, event, line, lookup

METHODS = [{"id": "card", "provider": "stripe"}, {"id": "cash", "areas": ["near"]}]


# As in backend_stack.py.
INDEXES = [("holds", "hold", "holdUntil", "KEYS_ONLY"), ("status", "status", "createdAt", "ALL"), ("returns", "returnsOpen", "returnsSince", "ALL")]


class Provider:
    page_minutes = 31

    def __init__(self):
        self.states = {}

    def start(self, order, payment, return_url):
        payment_id = f"pay-{len(self.states) + 1}"
        self.states[payment_id] = State("open")
        return Started(payment_id, f"https://pay.example/{payment_id}")

    def state(self, payment_id):
        state = self.states[payment_id]
        if isinstance(state, Exception):
            raise state
        return state


class Shop:
    def __init__(self, resource, provider):
        self.resource, self.provider = resource, provider
        self.orders, self.stock = resource.Table("orders"), resource.Table("stock")

    def order(self, lines=None, payment="card", sub="user-1"):
        extra = {"payment": {"method": payment}} if payment else {}
        result = orders.handler(event("POST", body(lines or [line(quantity=1)], **extra), sub=sub), None)
        return result["statusCode"], json.loads(result["body"])

    def pay(self, order, sub="user-1", method="POST"):
        result = payments.handler(event(method, sub=sub, order_id=order["orderId"]) | {"headers": {}}, None)
        return json.loads(result["body"])

    def saved(self, order):
        return self.orders.get_item(Key={"userId": order["userId"], "orderId": order["orderId"]})["Item"]

    def left(self, variant="black|M", product="polo"):
        return int(self.stock.get_item(Key={"id": product})["Item"]["left"][variant])

    def later(self, order, minutes):
        """Let an order's times be that many minutes further in the past."""
        saved, by = self.saved(order), timedelta(minutes=minutes)
        saved["holdUntil"] = (datetime.fromisoformat(saved["holdUntil"]) - by).isoformat()
        for attempt in (saved.get("payment") or {}).get("attempts", []):
            for key in ("at", "until"):
                attempt[key] = (datetime.fromisoformat(attempt[key]) - by).isoformat()
        self.orders.put_item(Item=saved)


@pytest.fixture
def shop(monkeypatch):
    for key, value in {
        "AWS_ACCESS_KEY_ID": "test", "AWS_SECRET_ACCESS_KEY": "test", "ORDERS_TABLE": "orders", "STOCK_TABLE": "stock", "SETTINGS_TABLE": "settings",
        "PRODUCTS_TABLE": "products", "PAYMENT_PROVIDERS": '{"stripe":"sandbox"}', "SITE_ORIGINS": "https://shop.example", "DEFAULT_LOCALE": "en",
    }.items():
        monkeypatch.setenv(key, value)
    provider = Provider()
    monkeypatch.setattr(orders, "_lookup_products", lookup)
    monkeypatch.setattr(orders, "delivery_rules", lambda: RULES)
    monkeypatch.setattr(orders, "shop_methods", lambda: METHODS)
    monkeypatch.setattr(payments, "provider", lambda _name: provider)
    with mock_aws():
        resource = boto3.resource("dynamodb")
        text = {"AttributeType": "S"}
        resource.create_table(
            TableName="orders", BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": "userId", "KeyType": "HASH"}, {"AttributeName": "orderId", "KeyType": "RANGE"}],
            AttributeDefinitions=[{"AttributeName": n} | text for n in ("userId", "orderId", *(k for index in INDEXES for k in index[1:3]))],
            GlobalSecondaryIndexes=[{
                "IndexName": name, "Projection": {"ProjectionType": projection},
                "KeySchema": [{"AttributeName": key, "KeyType": "HASH"}, {"AttributeName": by, "KeyType": "RANGE"}],
            } for name, key, by, projection in INDEXES],
        )
        resource.create_table(
            TableName="stock", BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}], AttributeDefinitions=[{"AttributeName": "id"} | text],
        )
        resource.create_table(
            TableName="products", BillingMode="PAY_PER_REQUEST",
            KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}], AttributeDefinitions=[{"AttributeName": "id"} | text],
        )
        settings_table(resource)
        resource.Table("stock").put_item(Item={"id": "polo", "left": {"black|M": 3, "black|S": 0}})
        yield Shop(resource, provider)


def test_an_order_takes_its_pieces(shop):
    status, order = shop.order([line(quantity=2)])
    assert status == 201
    assert shop.left() == 1
    assert shop.saved(order)["held"] == [{"productId": "polo", "color": "black", "size": "M", "quantity": 2}]


def test_the_last_piece_is_sold_once(shop):
    shop.order([line(quantity=2)])
    assert shop.order(sub="user-2")[0] == 201
    status, answer = shop.order(sub="user-3")
    assert (status, answer["code"]) == (409, "stock")
    assert answer["availability"] == {"polo": {"black|M": 0, "black|S": 0}}
    assert shop.left() == 0
    assert shop.orders.scan()["Count"] == 2


def test_two_orders_at_the_same_moment(shop, monkeypatch):
    """The other one lands between reading what is left and saving."""
    read, others = stock.read_levels, ["user-2", "user-3"]

    def read_then_lose(resource, ids):
        levels = read(resource, ids)
        if others:
            shop.order(sub=others.pop())
        return levels

    monkeypatch.setattr(stock, "read_levels", read_then_lose)
    assert shop.order([line(quantity=2)])[0] == 409
    assert shop.left() == 1
    assert shop.orders.scan()["Count"] == 2


def test_the_same_piece_on_two_lines_is_added_up(shop):
    assert shop.order([line(quantity=2), line(quantity=2)])[0] == 409
    assert shop.order([line(quantity=2), line(quantity=1)])[0] == 201
    assert shop.left() == 0


def test_nothing_is_taken_when_one_piece_is_missing(shop):
    assert shop.order([line(quantity=1), line(size="S", quantity=1)])[0] == 409
    assert shop.left() == 3


def test_what_is_not_counted_is_always_available(shop):
    status, order = shop.order([{"productId": "tote", "size": "one-size", "color": "cream", "quantity": 9}])
    assert (status, order["held"]) == (201, [])
    assert "Item" not in shop.stock.get_item(Key={"id": "tote"})


def test_a_refused_order_takes_nothing(shop):
    assert shop.order(payment="gold")[0] == 400
    assert shop.left() == 3


def test_unpaid_pieces_go_back_on_sale(shop):
    order = shop.order([line(quantity=2)])[1]
    assert holds.handler({}, None)["cancelled"] == 0, "not before its time is up"
    shop.later(order, 61)
    assert holds.handler({}, None)["cancelled"] == 1
    saved = shop.saved(order)
    assert (saved["status"], saved["cancelledBecause"]) == ("CANCELLED", "unpaid")
    assert [h["status"] for h in saved["history"]] == ["PENDING_PAYMENT", "CANCELLED"]
    assert "hold" not in saved and shop.left() == 3
    # Once only, however often it runs.
    assert set(holds.handler({}, None).values()) == {0} and shop.left() == 3


def test_a_paid_order_keeps_its_pieces(shop):
    order = shop.order()[1]
    shop.pay(order)
    shop.provider.states["pay-1"] = State("paid", str(order["totalCents"] / 100), "EUR")
    assert shop.pay(order, method="GET")["order"]["status"] == "PAID"
    assert "holdUntil" not in shop.saved(order)
    holds.handler({}, None)
    assert shop.left() == 2


def test_the_provider_is_asked_before_giving_up(shop):
    """Paid, but neither the shopper nor the notification came back."""
    order = shop.order()[1]
    shop.pay(order)
    shop.provider.states["pay-1"] = State("paid", str(order["totalCents"] / 100), "EUR")
    shop.later(order, 200)
    assert holds.handler({}, None)["paid"] == 1
    assert shop.saved(order)["status"] == "PAID" and shop.left() == 2


@pytest.mark.parametrize("state", [State("processing"), ProviderError("no answer")])
def test_what_may_have_been_paid_is_never_cancelled(shop, state):
    order = shop.order()[1]
    shop.pay(order)
    shop.provider.states["pay-1"] = state
    shop.later(order, 200)
    assert holds.handler({}, None)["cancelled"] == 0
    assert shop.saved(order)["status"] == "PENDING_PAYMENT" and shop.left() == 2


def test_an_open_page_keeps_the_pieces_until_it_closes(shop):
    order = shop.order()[1]
    shop.later(order, 55)
    shop.pay(order)
    minutes = (datetime.fromisoformat(shop.saved(order)["holdUntil"]) - datetime.now(UTC)).total_seconds() / 60
    assert 33 < minutes < 35
    shop.later(order, 40)
    assert holds.handler({}, None)["cancelled"] == 1


def test_an_order_that_changed_meanwhile_is_not_cancelled(shop):
    order = shop.order()[1]
    shop.later(order, 61)
    seen = shop.saved(order)
    shop.orders.put_item(Item=seen | {"holdUntil": datetime.now(UTC).isoformat()})
    assert holds.release(shop.resource, seen, datetime.now(UTC)) == "waiting"
    assert shop.left() == 2


def test_cash_and_shops_without_online_payment_have_no_time_limit(shop, monkeypatch):
    cash = shop.order(payment="cash")[1]
    assert cash["status"] == "CONFIRMED" and "holdUntil" not in cash
    monkeypatch.setenv("PAYMENT_PROVIDERS", "{}")
    assert "holdUntil" not in shop.order(payment=None)[1]
    assert shop.left() == 1


def test_choosing_cash_later_ends_the_time_limit(shop):
    order = shop.order()[1]
    result = payments.handler(event("POST", {"payment": {"method": "cash"}}, order_id=order["orderId"]) | {"headers": {}}, None)
    assert json.loads(result["body"])["order"]["status"] == "CONFIRMED"
    assert "hold" not in shop.saved(order) and shop.left() == 2


def test_pieces_the_shop_stopped_counting_do_not_come_back(shop):
    order = shop.order()[1]
    change(shop.stock, "polo", "black|M")
    shop.later(order, 61)
    assert holds.handler({}, None)["cancelled"] == 1
    assert shop.stock.get_item(Key={"id": "polo"})["Item"]["left"] == {"black|S": 0}


def test_one_account_cannot_hold_everything(shop):
    change(shop.stock, "polo", "black|M", set_to=50)
    placed = [shop.order() for _ in range(6)]
    assert [s for s, _ in placed] == [201] * 5 + [409]
    assert placed[-1][1]["code"] == "unpaid"
    assert shop.order(sub="user-2")[0] == 201
    # Paying for one makes room for another.
    shop.pay(placed[0][1])
    shop.provider.states["pay-1"] = State("paid", str(placed[0][1]["totalCents"] / 100), "EUR")
    shop.pay(placed[0][1], method="GET")
    assert shop.order()[0] == 201


def ask(ids):
    result = stock.handler({"queryStringParameters": {"ids": ids} if ids is not None else None}, None)
    return result["statusCode"], json.loads(result["body"])


def test_availability_is_what_is_left_now(shop):
    shop.order()
    assert ask("polo,tote") == (200, {"availability": {"polo": {"black|M": 2, "black|S": 0}}, "products": {}})


@pytest.mark.parametrize("ids", [None, "", "polo,", "Polo", "../x", ",".join(f"p{i}" for i in range(101))])
def test_availability_refuses_bad_ids(shop, ids):
    assert ask(ids)[0] == 400


def test_loading_the_catalogue_again_leaves_live_stock_alone(shop):
    entries = [{"id": i, "variants": [{"color": "black", "size": "M", "quantity": 9}]} for i in ("polo", "cap")]
    assert open_stock(shop.stock, entries) == 1
    assert (shop.left(), shop.left(product="cap")) == (3, 9)


def test_changing_stock_by_hand(shop):
    assert change(shop.stock, "polo", "black|M", add=5) == 8
    assert change(shop.stock, "polo", "black|M", add=-8) == 0
    with pytest.raises(Exception, match="conditional"):
        change(shop.stock, "polo", "black|M", add=-1)
    assert change(shop.stock, "new", "red|L", set_to=4) == 4
    assert shop.left("red|L", "new") == 4


def test_every_shop_sets_its_holds():
    from scripts.seed_products import SHOPS, read
    for folder in SHOPS.iterdir():
        rules = read(folder.name, "shop.json")["holds"]
        # Long enough for the slowest payment page.
        assert rules["minutes"] >= max(p.page_minutes for p in (payment_providers.PawaPay, payment_providers.Stripe))
        assert rules["unpaidOrders"] >= 1
