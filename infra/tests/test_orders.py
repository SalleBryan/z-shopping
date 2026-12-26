import json
from decimal import Decimal

import pytest

import orders
from common import BadRequest

CATALOGUE = {
    "polo": {"id": "polo", "name": {"en": "Polo", "fr": "Polo"}, "price_cents": Decimal(5500), "currency": "EUR",
             "sizes": ["S", "M"], "colors": [{"id": "black", "label": {"en": "Black"}, "hex": "#000000"}]},
    "tote": {"id": "tote", "name": "Tote", "price_cents": Decimal(4500), "currency": "EUR",
             "sizes": ["one-size"], "colors": [{"id": "cream", "label": {"en": "Cream"}, "hex": "#eeeeee"}]},
}
RULES = {
    "methods": [{"id": "standard", "label": {"en": "Standard"}}, {"id": "express", "label": {"en": "Express"}}],
    "payments": [],
    "areas": [{"id": "near", "countries": ["FR", "BE"], "methods": {
        "standard": {"price": 6, "freeOver": 150, "days": [3, 5]},
        "express": {"price": 15, "days": [1, 2]},
    }}],
}
ADDRESS = {"name": "Camille Test", "line1": "12 rue de la Paix", "city": "Paris", "postalCode": "75002", "country": "FR"}


def lookup(ids):
    return {i: CATALOGUE[i] for i in ids if i in CATALOGUE}


def line(**overrides):
    return {"productId": "polo", "size": "M", "color": "black", "quantity": 2} | overrides


def body(items=None, method="express", address=None, **extra):
    return {"items": items or [line()], "shipping": {"method": method, "address": address or ADDRESS}} | extra


def build(payload):
    return orders.build_order(payload, lookup, [RULES])


def test_prices_come_from_the_catalogue_not_the_request():
    order = build(body([line(unitPriceCents=1, price=1)], totalCents=1))
    assert order["items"][0]["unitPriceCents"] == 5500
    assert order["itemsCents"] == 11000
    assert order["shippingCents"] == 1500
    assert order["totalCents"] == 12500
    assert order["currency"] == "EUR"


def test_totals_add_up_across_lines():
    payload = body([line(), {"productId": "tote", "size": "one-size", "color": "cream", "quantity": 1}])
    assert build(payload)["itemsCents"] == 2 * 5500 + 4500


def test_delivery_is_free_over_the_methods_threshold():
    assert build(body([line(quantity=3)], method="standard"))["shippingCents"] == 0
    assert build(body([line(quantity=1)], method="standard"))["shippingCents"] == 600


def test_address_and_method_are_kept_and_trimmed():
    order = build(body(address=ADDRESS | {"line1": "  12 rue de la Paix  ", "phone": ""}, locale="fr"))
    assert order["shipping"] == {"method": "express", "area": "near", "days": [1, 2], "address": ADDRESS, "label": {"en": "Express"}}
    assert order["locale"] == "fr"


@pytest.mark.parametrize(
    "payload",
    [
        body(method="drone"),
        body(method=None),
        body(address=ADDRESS | {"country": "US"}),
        body(address=ADDRESS | {"country": "fr"}),
        body(address={k: v for k, v in ADDRESS.items() if k != "city"}),
        body(address=ADDRESS | {"line1": "x" * 201}),
        body(address=ADDRESS | {"name": 5}),
        {"items": [line()]},
        {"items": [line()], "shipping": "express"},
    ],
)
def test_rejects_bad_delivery(payload):
    with pytest.raises(BadRequest):
        build(payload)


@pytest.mark.parametrize(
    "payload",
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
        {"items": [line(color="pink")]},
        {"items": [line(color="Black")]},
        {"items": [line(quantity=0)]},
        {"items": [line(quantity=11)]},
        {"items": [line(quantity=1.5)]},
        {"items": [line(quantity="2")]},
        {"items": [line(quantity=True)]},
    ],
)
def test_rejects_bad_orders(payload):
    if isinstance(payload, dict) and isinstance(payload.get("items"), list):
        payload = payload | {"shipping": {"method": "express", "address": ADDRESS}}
    with pytest.raises(BadRequest):
        build(payload)


class FakeOrdersTable:
    def __init__(self):
        self.items = []

    def put_item(self, Item, ConditionExpression):
        self.items.append(Item)

    def query(self, **_kwargs):
        return {"Items": list(reversed(self.items))}

    def get_item(self, Key, **_kwargs):
        match = [i for i in self.items if i["userId"] == Key["userId"] and i["orderId"] == Key["orderId"]]
        return {"Item": match[0]} if match else {}


class FakeResource:
    def __init__(self, table):
        self.table = table

    def Table(self, _name):
        return self.table


TERMS = {"days": 14, "refundDays": 14, "sendBack": "customer", "outcomes": ["refund"]}


@pytest.fixture
def orders_table(monkeypatch):
    table = FakeOrdersTable()
    monkeypatch.setenv("ORDERS_TABLE", "orders")
    monkeypatch.setenv("PRODUCTS_TABLE", "products")
    monkeypatch.setattr(orders, "_resource", lambda: FakeResource(table))
    monkeypatch.setattr(orders, "_lookup_products", lookup)
    monkeypatch.setattr(orders, "selling", lambda _now: [RULES])
    monkeypatch.setattr(orders, "return_terms", lambda _now: TERMS)

    # Taking stock has its own tests, against a simulated database (test_stock.py).
    def take(_resource, order, save, _also=None):
        table.put_item(Item=order, ConditionExpression=save["ConditionExpression"])
        return order
    monkeypatch.setattr(orders, "take", take)
    return table


def event(method, payload=None, sub="user-1", order_id=None):
    claims = {"sub": sub} if sub else {}
    return {
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": claims}}},
        "body": json.dumps(payload) if payload is not None else None,
        **({"pathParameters": {"orderId": order_id}} if order_id else {}),
    }


def test_post_creates_a_pending_order_for_the_signed_in_user(orders_table):
    result = orders.handler(event("POST", body()), None)
    assert result["statusCode"] == 201
    saved = orders_table.items[0]
    assert saved["userId"] == "user-1"
    assert saved["status"] == "PENDING_PAYMENT"
    assert saved["totalCents"] == 12500
    assert saved["history"][0]["status"] == "PENDING_PAYMENT"
    assert saved["shipping"]["address"]["city"] == "Paris"
    # What the shop promises today, whatever it changes later.
    assert saved["returnTerms"] == TERMS


def test_get_lists_only_the_callers_orders(orders_table):
    orders.handler(event("POST", body()), None)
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
    big["body"] = json.dumps(body(padding="x" * 20_000))
    assert orders.handler(big, None)["statusCode"] == 400
    assert orders_table.items == []


def test_get_one_order_for_tracking(orders_table):
    placed = json.loads(orders.handler(event("POST", body()), None)["body"])
    result = orders.handler(event("GET", order_id=placed["orderId"]), None)
    assert result["statusCode"] == 200
    assert json.loads(result["body"])["orderId"] == placed["orderId"]


def test_another_customers_order_is_not_found(orders_table):
    placed = json.loads(orders.handler(event("POST", body()), None)["body"])
    assert orders.handler(event("GET", sub="user-2", order_id=placed["orderId"]), None)["statusCode"] == 404


@pytest.mark.parametrize("order_id", ["../x", "nope", "20261201T120000-ZZZZ"])
def test_malformed_order_ids_are_404(orders_table, order_id):
    assert orders.handler(event("GET", order_id=order_id), None)["statusCode"] == 404


# ---- Sent again after the connection dropped ----

ATTEMPT = "0f" * 16


def test_an_order_sent_again_is_the_same_order(orders_table):
    first = orders.handler(event("POST", body(attempt=ATTEMPT)), None)
    again = orders.handler(event("POST", body(attempt=ATTEMPT)), None)
    assert (first["statusCode"], again["statusCode"]) == (201, 200)
    assert json.loads(first["body"])["orderId"] == json.loads(again["body"])["orderId"]
    assert len(orders_table.items) == 1
    assert ATTEMPT not in json.dumps(orders_table.items, default=str)


def test_another_attempt_or_none_is_another_order(orders_table):
    for payload in (body(attempt=ATTEMPT), body(attempt="1a" * 16), body(), body()):
        assert orders.handler(event("POST", payload), None)["statusCode"] == 201
    assert len(orders_table.items) == 4


def test_the_same_attempt_of_somebody_else_shows_them_nothing(orders_table):
    orders.handler(event("POST", body(attempt=ATTEMPT)), None)
    orders_table.query = lambda **_: {"Items": []}  # The table is asked for their own orders only.
    assert orders.handler(event("POST", body(attempt=ATTEMPT), sub="user-2"), None)["statusCode"] == 201


def test_an_order_that_was_cancelled_since_is_placed_anew(orders_table):
    orders.handler(event("POST", body(attempt=ATTEMPT)), None)
    orders_table.items[0]["status"] = "CANCELLED"
    assert orders.handler(event("POST", body(attempt=ATTEMPT)), None)["statusCode"] == 201


@pytest.mark.parametrize("attempt", ["", "short", 5, ATTEMPT + "\n", ATTEMPT.upper(), {"$ne": 1}])
def test_an_attempt_that_is_not_one_is_refused(orders_table, attempt):
    assert orders.handler(event("POST", body(attempt=attempt)), None)["statusCode"] == 400
    assert orders_table.items == []


@pytest.fixture
def ways(monkeypatch):
    monkeypatch.setattr(orders, "selling", lambda _now: [RULES | {"payments": [{"id": "card", "provider": "stripe"}, {"id": "cash", "areas": ["near"], "upTo": 130}]}])


def test_an_order_paid_online_waits_for_its_payment(orders_table, ways):
    order = json.loads(orders.handler(event("POST", body(payment={"method": "card", "amount": "1"})), None)["body"])
    assert order["status"] == "PENDING_PAYMENT"
    assert order["payment"] == {"method": "card", "provider": "stripe", "currency": "EUR", "amount": "125"}


def test_an_order_paid_on_delivery_is_confirmed_at_once(orders_table, ways):
    order = json.loads(orders.handler(event("POST", body(payment={"method": "cash"})), None)["body"])
    assert order["status"] == "CONFIRMED"
    assert [h["status"] for h in order["history"]] == ["PENDING_PAYMENT", "CONFIRMED"]


def test_an_order_with_a_part_paid_first_waits_for_it(orders_table, monkeypatch):
    monkeypatch.setattr(orders, "selling", lambda _now: [RULES | {"payments": [{"id": "card", "provider": "stripe"}, {"id": "cash", "first": 20}]}])
    order = json.loads(orders.handler(event("POST", body(payment={"method": "cash", "first": {"method": "card", "cents": 2500}})), None)["body"])
    assert order["status"] == "PENDING_PAYMENT"
    assert (order["payment"]["amount"], order["payment"]["first"]["amount"]) == ("100", "25")
    assert orders.handler(event("POST", body(payment={"method": "cash"})), None)["statusCode"] == 400


def test_a_way_to_pay_not_on_offer_saves_nothing(orders_table, ways):
    over = body([line(quantity=3)], payment={"method": "cash"})
    assert orders.handler(event("POST", over), None)["statusCode"] == 400
    assert orders_table.items == []


# ---- When the shop has just changed its delivery ----

def priced_at(price, days=(1, 2), **more):
    return RULES | {"areas": [{"id": "near", "countries": ["FR"], "methods": {"express": {"price": price, "days": list(days)}}}]} | more


@pytest.mark.parametrize(("now", "before", "pays"), [(20, 15, 15), (10, 15, 10), (15, 15, 15)])
def test_the_lower_price_while_the_site_catches_up(now, before, pays):
    order = orders.build_order(body(), lookup, [priced_at(now), priced_at(before)])
    assert order["shippingCents"] == pays * 100


def test_a_way_that_was_offered_until_just_before():
    gone = RULES | {"areas": [{"id": "near", "countries": ["FR"], "methods": {"standard": {"price": 5, "days": [3, 5]}}}]}
    order = orders.build_order(body(), lookup, [gone, priced_at(15)])
    assert (order["shippingCents"], order["shipping"]["days"], order["shipping"]["label"]) == (1500, [1, 2], {"en": "Express"})


@pytest.mark.parametrize(("price", "shown", "status"), [(20, 1500, 409), (20, 0, 409), (15, 1500, 201), (10, 1500, 201), (20, None, 201)])
def test_nobody_pays_more_for_delivery_than_they_saw(orders_table, monkeypatch, price, shown, status):
    monkeypatch.setattr(orders, "selling", lambda _now: [priced_at(price)])
    result = orders.handler(event("POST", body(**({} if shown is None else {"shippingCents": shown}))), None)
    assert result["statusCode"] == status
    assert len(orders_table.items) == (status == 201)
    if status == 409:
        assert json.loads(result["body"])["code"] == "delivery"


def test_a_page_that_still_offers_what_is_gone(orders_table, monkeypatch):
    monkeypatch.setattr(orders, "selling", lambda _now: [priced_at(15)])
    result = orders.handler(event("POST", body(method="standard", shippingCents=600)), None)
    assert (result["statusCode"], json.loads(result["body"])["code"]) == (409, "delivery")


def test_a_way_to_pay_that_was_offered_until_just_before(orders_table, monkeypatch):
    cash = [{"id": "cash", "areas": ["near"]}]
    monkeypatch.setattr(orders, "selling", lambda _now: [RULES | {"payments": [{"id": "card", "provider": "stripe"}]}, RULES | {"payments": cash}])
    assert orders.handler(event("POST", body(payment={"method": "cash"})), None)["statusCode"] == 201
    monkeypatch.setattr(orders, "selling", lambda _now: [RULES | {"payments": [{"id": "card", "provider": "stripe"}]}])
    assert orders.handler(event("POST", body(payment={"method": "cash"})), None)["statusCode"] == 400
