import json
import re
import time
from datetime import UTC, datetime, timedelta

import pytest
from botocore.exceptions import ClientError

import orders
import payment_providers
import payments
from payment_providers import PawaPay, ProviderError, Started, State, Stripe

METHODS = [{"id": "mobile_money", "provider": "pawapay"}, {"id": "card", "provider": "stripe"}, {"id": "cash", "areas": ["town"]}]
ORDER_ID = "20261222T100000-aaaabbbbcccc"


class Table:
    """The orders table, as far as payments use it."""

    def __init__(self, *items):
        self.items = {(i["userId"], i["orderId"]): i for i in items}

    def get_item(self, Key, ConsistentRead=False):
        item = self.items.get((Key["userId"], Key["orderId"]))
        return {"Item": item} if item else {}

    def put_item(self, Item):
        self.items[Item["userId"], Item["orderId"]] = Item

    def query(self, KeyConditionExpression, Limit):
        wanted = KeyConditionExpression.get_expression()["values"][1]
        return {"Items": [i for (user, _), i in self.items.items() if user == wanted]}

    def update_item(self, Key, UpdateExpression, ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues):
        assert ConditionExpression == "#status = :unpaid"
        item = self.items[Key["userId"], Key["orderId"]]
        if item["status"] != ExpressionAttributeValues[":unpaid"]:
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "UpdateItem")
        changes = {ExpressionAttributeNames[n]: ExpressionAttributeValues[v] for n, v in re.findall(r"(#\w+) = (:\w+)", UpdateExpression)}
        dropped = [ExpressionAttributeNames[n] for n in re.findall(r"#\w+", UpdateExpression.partition(" REMOVE ")[2])]
        self.items[Key["userId"], Key["orderId"]] = {k: v for k, v in item.items() if k not in dropped} | changes


class Fake:
    """A provider whose payments the test decides."""

    page_minutes = 15

    def __init__(self, name):
        self.name, self.states, self.returned_to = name, {}, []

    def start(self, order, payment, return_url):
        self.returned_to.append(return_url)
        started = Started(f"{self.name}-{len(self.states) + 1}", f"https://pay.example/{self.name}/{len(self.states) + 1}")
        self.states[started.id] = State("open")
        return started

    def state(self, payment_id):
        return self.states[payment_id]

    def id_in(self, notice):
        return notice.get("id")


@pytest.fixture
def world(monkeypatch):
    table = Table({
        "userId": "user-1", "orderId": ORDER_ID, "status": "PENDING_PAYMENT", "createdAt": "2026-12-22T10:00:00+00:00",
        "history": [{"status": "PENDING_PAYMENT", "at": "2026-12-22T10:00:00+00:00"}],
        "totalCents": 33000, "currency": "EUR", "locale": "fr",
        "shipping": {"method": "express", "area": "town", "address": {"country": "CM", "city": "Douala"}},
    })
    table.fakes = {"pawapay": Fake("pawapay"), "stripe": Fake("stripe")}
    monkeypatch.setattr(payments, "_table", lambda: table)
    monkeypatch.setattr(payments, "provider", lambda name: table.fakes[name])
    monkeypatch.setattr(payments, "selling", lambda _now: [{"payments": METHODS}])
    monkeypatch.setenv("SITE_ORIGINS", "https://shop.example,https://www.shop.example")
    monkeypatch.setenv("DEFAULT_LOCALE", "en")
    monkeypatch.setenv("PAYMENT_PROVIDERS", '{"pawapay":"sandbox","stripe":"sandbox"}')
    return table


def call(method, body=None, sub="user-1", order_id=ORDER_ID, provider=None, origin="https://www.shop.example"):
    result = payments.handler({
        "requestContext": {"http": {"method": method}, "authorizer": {"jwt": {"claims": {"sub": sub} if sub else {}}}},
        "pathParameters": {"provider": provider} if provider else {"orderId": order_id},
        "headers": {"origin": origin},
        "body": json.dumps(body) if body is not None else None,
    }, None)
    return result["statusCode"], json.loads(result["body"])


def pay(method="mobile_money", **choice):
    return call("POST", {"payment": {"method": method, **choice}})


def saved(world):
    return world.items["user-1", ORDER_ID]


def test_starting_gives_the_providers_page_for_the_right_amount(world):
    status, body = pay()
    assert (status, body["url"]) == (200, "https://pay.example/pawapay/1")
    assert body["order"]["status"] == "PENDING_PAYMENT"
    # 330 euros at the official parity, whatever the browser says.
    assert {k: saved(world)["payment"][k] for k in ("method", "country", "amount", "currency")} == {
        "method": "mobile_money", "country": "CM", "amount": "216466", "currency": "XAF"}
    assert world.fakes["pawapay"].returned_to == [f"https://www.shop.example/fr/account/order/?id={ORDER_ID}&paid=1"]


def test_comes_back_only_to_the_shops_own_site(world):
    call("POST", {"payment": {"method": "card"}}, origin="https://evil.example")
    assert world.fakes["stripe"].returned_to[0].startswith("https://shop.example/")


def test_an_order_is_paid_only_when_the_provider_says_so(world):
    pay()
    assert call("GET")[1]["order"]["status"] == "PENDING_PAYMENT"
    world.fakes["pawapay"].states["pawapay-1"] = State("paid", "216466.00", "XAF")
    order = call("GET")[1]["order"]
    assert order["status"] == "PAID"
    assert [h["status"] for h in order["history"]] == ["PENDING_PAYMENT", "PAID"]
    assert order["payment"]["method"] == "mobile_money"
    # Asking again changes nothing.
    assert call("GET")[1]["order"] == order


@pytest.mark.parametrize("state", [State("paid", "100", "XAF"), State("paid", "216466", "EUR"), State("paid", None, None)])
def test_the_wrong_amount_is_not_a_payment(world, state):
    pay()
    world.fakes["pawapay"].states["pawapay-1"] = state
    assert call("GET")[1]["order"]["status"] == "PENDING_PAYMENT"


def test_a_notification_is_only_a_reason_to_ask(world):
    pay()
    lie = {"id": "pawapay-1", "status": "COMPLETED", "amount": "216466"}
    assert call("POST", lie, sub=None, provider="pawapay")[0] == 200
    assert saved(world)["status"] == "PENDING_PAYMENT"
    world.fakes["pawapay"].states["pawapay-1"] = State("paid", "216466", "XAF")
    assert call("POST", {"id": "pawapay-1"}, sub=None, provider="pawapay")[0] == 200
    assert saved(world)["status"] == "PAID"


@pytest.mark.parametrize(("provider", "notice", "status"), [
    ("pawapay", {"id": "someone-elses"}, 200), ("pawapay", {}, 200), ("pawapay", {"id": 5}, 200), ("paypal", {"id": "x"}, 404),
])
def test_a_notification_about_nothing_we_know_changes_nothing(world, provider, notice, status):
    before = dict(world.items)
    assert call("POST", notice, sub=None, provider=provider)[0] == status
    assert world.items == before


def test_a_page_is_used_again_while_it_lasts(world):
    first = pay()[1]["url"]
    assert pay()[1]["url"] == first
    attempt = saved(world)["payment"]["attempts"][0]
    # Not given again when it is about to close.
    attempt["until"] = (datetime.now(UTC) + timedelta(minutes=1)).isoformat()
    assert pay()[1]["url"] != first


def test_no_new_page_once_a_payment_is_on_its_way(world):
    pay()
    world.fakes["pawapay"].states["pawapay-1"] = State("processing", "216466", "XAF")
    body = pay("card")[1]
    assert "url" not in body
    assert body["order"]["payment"]["attempts"][0]["state"] == "processing"
    assert world.fakes["stripe"].states == {}


def test_after_a_failure_another_way_can_be_used(world):
    pay()
    world.fakes["pawapay"].states["pawapay-1"] = State("failed", "216466", "XAF", "balance")
    order = call("GET")[1]["order"]
    assert order["status"] == "PENDING_PAYMENT"
    assert order["payment"]["attempts"][0]["reason"] == "balance"
    assert pay("card")[1]["url"] == "https://pay.example/stripe/1"
    world.fakes["stripe"].states["stripe-1"] = State("paid", "330.0", "EUR")
    order = call("GET")[1]["order"]
    assert (order["status"], order["payment"]["method"], order["payment"]["currency"]) == ("PAID", "card", "EUR")


def test_a_payment_the_order_lost_track_of_still_counts(world):
    pay()
    del saved(world)["payment"]
    pay("card")
    world.fakes["pawapay"].states["pawapay-1"] = State("paid", "216466", "XAF")
    call("POST", {"id": "pawapay-1"}, sub=None, provider="pawapay")
    assert (saved(world)["status"], saved(world)["payment"]["method"]) == ("PAID", "mobile_money")
    assert len(saved(world)["payment"]["attempts"]) == 2


def test_paying_twice_is_noticed(world, caplog):
    pay()
    pay("card")
    world.fakes["stripe"].states["stripe-1"] = State("paid", "330", "EUR")
    call("GET")
    world.fakes["pawapay"].states["pawapay-1"] = State("paid", "216466", "XAF")
    call("POST", {"id": "pawapay-1"}, sub=None, provider="pawapay")
    assert "refund pawapay-1" in caplog.text
    assert saved(world)["payment"]["method"] == "card"


def test_cash_confirms_the_order_and_needs_no_provider(world):
    status, body = pay("cash")
    assert status == 200 and "url" not in body
    assert body["order"]["status"] == "CONFIRMED"
    assert (body["order"]["payment"]["amount"], body["order"]["payment"]["currency"]) == ("216475", "XAF")
    # Nothing more to pay online.
    assert "url" not in pay()[1]


@pytest.fixture
def first(world, monkeypatch):
    """A shop that asks for what delivery costs before a parcel paid on delivery leaves."""
    monkeypatch.setattr(payments, "selling", lambda _now: [{"payments": [*METHODS[:2], METHODS[2] | {"first": "delivery"}]}])
    saved(world)["shippingCents"] = 1000
    return world


def deposit(method="mobile_money", **more):
    return pay("cash", first={"method": method, "cents": 1000}, **more)


def test_the_first_part_opens_a_page_for_that_part_only(first):
    body = deposit()[1]
    assert (body["url"], body["order"]["status"]) == ("https://pay.example/pawapay/1", "PENDING_PAYMENT")
    kept = saved(first)["payment"]
    assert (kept["method"], kept["amount"], kept["first"]["amount"], kept["attempts"][0]["amount"]) == ("cash", "209900", "6560", "6560")
    # The same page while it lasts.
    assert deposit()[1]["url"] == body["url"] and len(saved(first)["payment"]["attempts"]) == 1


def test_an_order_is_confirmed_once_its_first_part_is_in(first):
    deposit()
    first.fakes["pawapay"].states["pawapay-1"] = State("paid", "209900", "XAF")
    assert call("GET")[1]["order"]["status"] == "PENDING_PAYMENT"
    saved(first)["payment"]["attempts"][0]["state"] = "open"
    first.fakes["pawapay"].states["pawapay-1"] = State("paid", "6560", "XAF")
    order = call("GET")[1]["order"]
    assert order["status"] == "CONFIRMED" and [h["status"] for h in order["history"]] == ["PENDING_PAYMENT", "CONFIRMED"]
    # The courier collects the rest: a payment without a provider.
    assert {k: v for k, v in order["payment"].items() if k != "attempts"} == {
        "method": "cash", "currency": "XAF", "amount": "209900",
        "first": {"method": "mobile_money", "provider": "pawapay", "country": "CM", "currency": "XAF", "amount": "6560", "cents": 1000},
    }


def test_the_page_that_was_paid_decides_whatever_was_picked_since(first):
    deposit()
    pay("card")
    first.fakes["pawapay"].states["pawapay-1"] = State("paid", "6560", "XAF")
    order = call("GET")[1]["order"]
    assert (order["status"], order["payment"]["method"], order["payment"]["first"]["method"]) == ("CONFIRMED", "cash", "mobile_money")


def test_all_of_it_can_still_be_paid_online(first):
    deposit("card")
    pay("card")
    assert len(saved(first)["payment"]["attempts"]) == 2 and "first" not in saved(first)["payment"]
    first.fakes["stripe"].states["stripe-2"] = State("paid", "330", "EUR")
    order = call("GET")[1]["order"]
    assert (order["status"], order["payment"]["amount"]) == ("PAID", "330") and "first" not in order["payment"]


def test_paying_the_first_part_again_without_a_choice(first):
    deposit("card")
    first.fakes["stripe"].states["stripe-1"] = State("failed", None, None)
    assert call("POST")[1]["url"] == "https://pay.example/stripe/2"
    assert saved(first)["payment"]["attempts"][1]["amount"] == "10"


def test_cash_is_not_confirmed_without_its_first_part(first):
    assert pay("cash")[0] == 400
    assert saved(first)["status"] == "PENDING_PAYMENT"


def test_paying_again_without_a_choice_keeps_the_last_one(world):
    saved(world)["payment"] = {"method": "card", "provider": "stripe", "currency": "EUR", "amount": "330"}
    assert call("POST")[1]["url"] == "https://pay.example/stripe/1"


def test_someone_elses_order_cannot_be_seen_or_paid(world):
    assert call("GET", sub="user-2")[0] == 404
    assert call("POST", {"payment": {"method": "card"}}, sub="user-2")[0] == 404
    assert call("GET", sub=None)[0] == 401
    assert call("GET", order_id="../etc")[0] == 404


@pytest.mark.parametrize("choice", [{"method": "gold"}, {"method": 5}, "card"])
def test_refuses_a_way_not_on_offer(world, choice):
    assert call("POST", {"payment": choice})[0] == 400


def test_a_silent_provider_changes_nothing(world, monkeypatch):
    def down(*_):
        raise ProviderError("no answer")
    monkeypatch.setattr(world.fakes["pawapay"], "start", down)
    status, body = pay()
    assert status == 502 and "Try again" in body["error"]
    assert "payment" not in saved(world)


# The real providers, against the answers their documentation gives.

class Wire:
    def __init__(self, *answers):
        self.answers, self.sent = list(answers), []

    def __call__(self, request):
        self.sent.append(request)
        return self.answers.pop(0)


ORDER = {"orderId": ORDER_ID, "locale": "fr"}


def test_pawapay_opens_its_page():
    wire = Wire({"redirectUrl": "https://sandbox.paywith.pawapay.io/?token=x"})
    started = PawaPay("sandbox", lambda: "test-token", wire).start(ORDER, {"country": "CM", "amount": "216466", "currency": "XAF"}, "https://shop.example/r")
    request = wire.sent[0]
    body = json.loads(request.data)
    assert request.full_url == "https://api.sandbox.pawapay.io/v2/paymentpage"
    assert request.get_header("Authorization") == "Bearer test-token"
    assert body["depositId"] == started.id and len(started.id) == 36
    assert (body["country"], body["language"], body["amountDetails"]) == ("CMR", "FR", {"amount": "216466", "currency": "XAF"})
    assert len(body["reason"]) <= 50


@pytest.mark.parametrize(("answer", "state"), [
    ({"status": "NOT_FOUND"}, State("open")),
    ({"status": "FOUND", "data": {"status": "COMPLETED", "amount": "123.00", "currency": "ZMW"}}, State("paid", "123.00", "ZMW")),
    ({"status": "FOUND", "data": {"status": "PROCESSING", "amount": "123.00", "currency": "ZMW"}}, State("processing", "123.00", "ZMW")),
    ({"status": "FOUND", "data": {"status": "IN_RECONCILIATION", "amount": "123.00", "currency": "ZMW"}}, State("processing", "123.00", "ZMW")),
    ({"status": "FOUND", "data": {"status": "FAILED", "amount": "1", "currency": "XAF", "failureReason": {"failureCode": "INSUFFICIENT_BALANCE"}}}, State("failed", "1", "XAF", "balance")),
    ({"status": "FOUND", "data": {"status": "FAILED", "amount": "1", "currency": "XAF", "failureReason": {"failureCode": "NEW_ONE"}}}, State("failed", "1", "XAF")),
])
def test_pawapay_states(answer, state):
    assert PawaPay("live", lambda: "k", Wire(answer)).state("abc") == state


def test_pawapay_refusal_is_an_error():
    with pytest.raises(ProviderError, match="AMOUNT_OUT_OF_BOUNDS"):
        PawaPay("sandbox", lambda: "k", Wire({"status": "REJECTED", "failureReason": {"failureCode": "AMOUNT_OUT_OF_BOUNDS"}})).start(
            ORDER, {"country": "CM", "amount": "1", "currency": "XAF"}, "https://shop.example/r")


@pytest.mark.parametrize(("amount", "currency", "units"), [("330", "EUR", "33000"), ("300.01", "EUR", "30001"), ("18500", "XAF", "18500"), ("12.5", "KWD", "12500")])
def test_stripe_opens_its_page_in_its_own_units(amount, currency, units):
    wire = Wire({"id": "cs_test_1", "url": "https://checkout.stripe.com/c/pay/cs_test_1"})
    assert Stripe("sandbox", lambda: "sk_test_x", wire).start(ORDER, {"amount": amount, "currency": currency}, "https://shop.example/r").id == "cs_test_1"
    sent = wire.sent[0].data.decode()
    assert f"unit_amount%5D={units}&" in sent
    # Closes before the order gives its pieces back, and no sooner than Stripe allows.
    assert 30 * 60 < int(re.search(r"expires_at=(\d+)", sent)[1]) - time.time() <= 31 * 60


@pytest.mark.parametrize(("status", "paid", "state"), [("complete", "paid", "paid"), ("open", "unpaid", "open"), ("expired", "unpaid", "failed"), ("complete", "unpaid", "processing")])
def test_stripe_states(status, paid, state):
    answer = {"status": status, "payment_status": paid, "amount_total": 33000, "currency": "eur"}
    assert Stripe("live", lambda: "k", Wire(answer)).state("cs_1") == State(state, "330.0", "EUR")


def test_a_live_key_is_refused_in_test_mode():
    with pytest.raises(ProviderError, match="live"):
        Stripe("sandbox", lambda: "sk_live_x", Wire()).state("cs_1")


def test_notices_name_their_payment():
    assert PawaPay("live", str).id_in({"depositId": "d1"}) == "d1"
    assert Stripe("live", str).id_in({"data": {"object": {"id": "cs_1"}}}) == "cs_1"
    for junk in (None, [], {}, {"data": 5}, "x"):
        assert PawaPay("live", str).id_in(junk) is None
        assert Stripe("live", str).id_in(junk) is None


def test_a_provider_that_is_off_cannot_be_used(monkeypatch):
    monkeypatch.setenv("PAYMENT_PROVIDERS", "{}")
    with pytest.raises(ProviderError, match="not set up"):
        payment_providers.provider("stripe")
