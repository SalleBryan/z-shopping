"""Orders without an account: placing them, what their key opens, and what knowing the number and phone does not."""

import json

import pytest

import admin
import guest
import message_rules
import orders
import payments
import returns
import updates
from handover import send_out
from test_messages import GSM
from test_orders import ADDRESS, RULES, body, event, line
from test_stock import METHODS, shop  # noqa: F401

PHONE = "+33612345678"
WITH_PHONE = ADDRESS | {"phone": "06 12 34 56 78"}


def ask(handler, method, path="", order=None, key=None, payload=None):
    """A request from someone who is not signed in."""
    route = f"{method} /guest/orders{path}"
    return_value = handler({
        "routeKey": route, "requestContext": {"http": {"method": method}}, "headers": {"x-order-key": key} if key else {},
        "pathParameters": {"orderId": order} if order else {}, "body": json.dumps(payload) if payload is not None else None,
    }, None)
    return return_value["statusCode"], json.loads(return_value["body"])


def place(lines=None, payment="cash", address=WITH_PHONE, **extra):
    return ask(orders.handler, "POST", payload=body(lines or [line(quantity=1)], address=address, **({"payment": {"method": payment}} if payment else {}), **extra))


def look(order, key=None):
    return ask(orders.handler, "GET", "/{orderId}", order["orderId"], key or order["guest"]["key"])


def find(order, phone="0612345678", country="FR", number=None):
    return ask(orders.handler, "POST", "/find", payload={"number": number or message_rules.number(order), "phone": phone, "country": country})


@pytest.fixture
def rule(monkeypatch):
    def set_to(*rules):
        for module in (orders, payments):
            monkeypatch.setattr(module, "selling", lambda _now: [RULES | {"payments": METHODS, "guests": r} for r in rules])
    return set_to


@pytest.fixture
def sent(shop):  # noqa: F811
    """A guest's order on its way: with the shop's courier, who has a code to ask for."""
    order = place()[1]
    send_out(shop.orders, shop.saved(order))
    return shop, order


def test_an_order_without_an_account(shop):  # noqa: F811
    status, order = place()
    assert (status, order["status"], order["shipping"]["address"]["phone"]) == (201, "CONFIRMED", PHONE)
    assert order["userId"] == guest.customer_of(PHONE) and guest.KEY.match(order["guest"]["key"])
    assert look(order) == (200, order)
    assert shop.left() == 2


@pytest.mark.parametrize("address", [ADDRESS, ADDRESS | {"phone": "12"}, ADDRESS | {"phone": ""}, None, "Paris"])
def test_it_needs_a_phone_number(shop, address):  # noqa: F811
    payload = body([line(quantity=1)])
    payload["shipping"]["address"] = address
    assert ask(orders.handler, "POST", payload=payload)[0] == 400
    assert ask(orders.handler, "POST", payload=[])[0] == ask(orders.handler, "POST", payload={"shipping": 5})[0] == 400
    assert shop.orders.scan()["Count"] == 0


def test_only_its_key_opens_it(shop):  # noqa: F811
    order, other = place()[1], place(address=ADDRESS | {"phone": "+33687654321"})[1]
    key = order["guest"]["key"]
    assert look(order, other["guest"]["key"])[0] == 404
    # Someone who knows the phone number still has to guess the secret.
    for wrong in (key[:12] + "A" * 16, key[:-1] + ("A" if key[-1] != "A" else "B")):
        assert look(order, wrong)[0] == 404
    for odd in ("x", key + "A", "user-1", "guest#" + key):
        assert look(order, odd)[0] == 401
    assert ask(orders.handler, "GET", "/{orderId}", "../x", key)[0] == 404


def test_the_routes_of_accounts_stay_closed(shop):  # noqa: F811
    order = place()[1]
    # What API Gateway refuses first, since these need a token; and an account is never someone's phone number.
    assert orders.handler(event("GET", sub=None), None)["statusCode"] == 401
    assert orders.handler(event("GET", sub="user-1", order_id=order["orderId"]), None)["statusCode"] == 404
    mine = shop.order()[1]
    assert look(mine, order["guest"]["key"])[0] == 404
    assert "guest" not in mine


def test_unpaid_orders_are_limited_by_phone_number(shop, monkeypatch):  # noqa: F811
    monkeypatch.setattr(orders, "hold_rules", lambda: {"unpaidOrders": 2, "minutes": 60})
    assert place()[0] == place(address=ADDRESS | {"phone": PHONE, "name": "Someone Else"})[0] == 201
    status, answer = place()
    assert (status, answer["code"]) == (409, "unpaid")
    assert place(address=ADDRESS | {"phone": "+33687654321"})[0] == 201


# ---- Finding it again ----

@pytest.mark.parametrize("phone", ["0612345678", "+33 6 12 34 56 78", "0033612345678"])
def test_its_number_and_phone_find_it(shop, phone):  # noqa: F811
    order = place()[1]
    status, answer = find(order, phone)
    assert (status, answer["order"]["orderId"]) == (200, order["orderId"])
    assert find(order, number=f" #{message_rules.number(order).lower()} ")[0] == 200
    key = answer["order"]["guest"]["key"]
    assert key != order["guest"]["key"] and look(order, key) == (200, answer["order"])


def test_nothing_is_said_of_an_order_that_does_not_match(shop):  # noqa: F811
    order, mine = place()[1], shop.order()[1]
    never = find(order, number="00000000")
    assert never[0] == 404
    assert find(order, "0687654321") == find(mine) == never


@pytest.mark.parametrize("payload", [None, [], {}, {"number": "ABCD1234"}, {"number": 5, "phone": PHONE, "country": "FR"}, {"number": "xyz", "phone": PHONE, "country": "FR"}, {"number": "ABCD1234", "phone": "12", "country": "FR"}, {"number": "A" * 50, "phone": PHONE, "country": "FR"}])
def test_odd_questions_are_refused(shop, payload):  # noqa: F811
    assert ask(orders.handler, "POST", "/find", payload=payload)[0] == 400


def test_what_a_courier_knows_never_gives_the_code(sent):
    shop, order = sent  # noqa: F811
    assert len(look(order)[1]["handover"]["code"]) == 4
    found = find(order)[1]["order"]
    assert found["guest"]["found"] is True and "code" not in found["handover"]
    key = found["guest"]["key"]
    for handler, method, path, payload in (
        (orders.handler, "GET", "/{orderId}", None), (payments.handler, "GET", "/{orderId}/payment", None), (payments.handler, "POST", "/{orderId}/payment", {}),
    ):
        status, answer = ask(handler, method, path, order["orderId"], key, payload)
        assert status == 200
        assert answer.get("order", answer)["shipping"]["address"] == {"country": "FR"}
        assert "Cents" not in json.dumps(answer) and "payment" not in answer.get("order", answer)
        assert "code" not in answer.get("order", answer)["handover"] and order["guest"]["key"] not in json.dumps(answer)


def test_staff_never_get_the_key(sent):
    shop, order = sent  # noqa: F811
    shown = admin.seen(shop.saved(order))
    assert shown["guest"] == {} and order["guest"]["key"] not in json.dumps(shown, default=str)


# ---- Paying, messages and returns ----

def test_it_is_paid_like_any_other(shop):  # noqa: F811
    order = place(payment="card")[1]
    status, answer = ask(payments.handler, "POST", "/{orderId}/payment", order["orderId"], order["guest"]["key"], {})
    assert (status, answer["url"]) == (200, "https://pay.example/pay-1")
    assert payments._return_url({}, order).endswith("&paid=1&guest=1")
    assert ask(payments.handler, "GET", "/{orderId}/payment", order["orderId"])[0] == 401


def test_messages_carry_the_key_and_what_staff_send_does_not(shop):  # noqa: F811
    order = shop.saved(place()[1])
    link = message_rules.values(order)["link"]
    assert link.endswith(f"/account/order/?id={order['orderId']}#k={order['guest']['key']}")
    assert message_rules.values(order, by_hand=True)["link"].endswith(f"?id={order['orderId']}&guest=1")
    for name in message_rules.events():
        for locale in ("en", "fr"):
            text = message_rules.compose(name, order | {"locale": locale})
            assert set(text) <= GSM and len(text) <= 306, (name, locale, len(text))
            assert order["guest"]["key"] not in message_rules.compose(name, order | {"locale": locale}, by_hand=True)


def test_only_the_key_decides_where_messages_go(shop, monkeypatch):  # noqa: F811
    monkeypatch.setenv("MESSAGE_CHANNELS", '{"sms":"ZSHOP"}')
    order, wanted = place()[1], {"channel": "sms", "phone": PHONE}
    found = find(order)[1]["order"]["guest"]["key"]
    assert ask(updates.handler, "POST", "/{orderId}/updates", order["orderId"], found, {"updates": wanted})[0] == 404
    status, answer = ask(updates.handler, "POST", "/{orderId}/updates", order["orderId"], order["guest"]["key"], {"updates": wanted})
    assert (status, answer["order"]["updates"]) == (200, wanted)
    assert "updates" not in find(order)[1]["order"]
    assert ask(updates.handler, "POST", "/{orderId}/updates", order["orderId"], None, {"updates": None})[0] == 401


def test_it_can_be_sent_back(sent):
    shop, order = sent  # noqa: F811
    admin.deliver(shop.resource, shop.saved(order), {}, admin.datetime.now(admin.UTC))
    wanted = {"outcome": "refund", "items": [{"productId": "polo", "size": "M", "color": "black", "quantity": 1, "reason": "damaged"}]}
    assert ask(returns.handler, "POST", "/{orderId}/returns", order["orderId"], None, wanted)[0] == 401
    found = find(order)[1]["order"]["guest"]["key"]
    assert ask(returns.handler, "POST", "/{orderId}/returns", order["orderId"], found, wanted)[0] == 404
    status, answer = ask(returns.handler, "POST", "/{orderId}/returns", order["orderId"], order["guest"]["key"], wanted)
    assert (status, answer["order"]["returns"][0]["status"]) == (201, "REQUESTED")


# ---- The shop's rule ----

def test_only_paid_online_when_the_shop_says_so(shop, rule):  # noqa: F811
    rule("online")
    assert place(payment="cash")[0] == 400
    order = place(payment="card")[1]
    # Nor afterwards.
    assert ask(payments.handler, "POST", "/{orderId}/payment", order["orderId"], order["guest"]["key"], {"payment": {"method": "cash"}})[0] == 400
    assert shop.order(payment="cash")[0] == 201


def test_a_shop_that_wants_an_account(shop, rule):  # noqa: F811
    rule("account")
    status, answer = place()
    assert (status, answer["code"]) == (409, "account")
    assert shop.order()[0] == 201
    # Its page still offers it for a while after the change.
    rule("account", "anyone")
    assert place()[0] == 201
