"""Customers cancelling their own orders, against a simulated DynamoDB so its conditions are the real ones."""

import json
from datetime import UTC, datetime

import pytest

import cancel
import guest
import holds
from conftest import DATA
from payment_providers import ProviderError, State
from test_guest import ask, find, place
from test_orders import event, line
from test_stock import shop  # noqa: F401  (a fixture)

CASES = json.loads((DATA.parent / "lib" / "cancel.cases.json").read_text(encoding="utf-8"))


def call(order, wanted=True, sub="user-1", **body):
    result = cancel.handler(event("POST", body or {"cancel": wanted}, sub=sub, order_id=order["orderId"]), None)
    return result["statusCode"], json.loads(result["body"])


def put(shop, status, **more):  # noqa: F811
    order = shop.saved(shop.order([line(quantity=2)], payment="card")[1])
    order.pop("hold", None), order.pop("holdUntil", None)
    order |= {"status": status, "history": [{"status": "PENDING_PAYMENT", "at": "2026-12-01T10:00:00+00:00"}, {"status": status, "at": "2026-12-01T10:05:00+00:00"}]} | more
    shop.orders.put_item(Item=order)
    return order


@pytest.mark.parametrize("case", CASES, ids=[c["why"] for c in CASES])
def test_how_an_order_can_be_cancelled(case):
    payment = {"method": "cash"} | ({"first": {}} if case.get("first") else {}) | ({"attempts": [{"state": "open", "until": "2026-12-01T10:30:00+00:00"} if s == "closed" else {"state": s, "until": "2026-12-01T11:30:00+00:00"} for s in case["attempts"]]} if "attempts" in case else {})
    order = {"status": case["steps"][-1], "history": [{"status": s} for s in case["steps"]], "payment": payment, "held": [{"packed": True} if case.get("packed") else {}]}
    assert cancel.way(order, datetime(2026, 12, 1, 11, tzinfo=UTC)) == case["how"]


def test_an_unpaid_order_is_cancelled_at_once(shop):  # noqa: F811
    order = shop.order([line(quantity=2)], payment="card")[1]
    assert shop.left() == 1
    status, answer = call(order)
    assert (status, answer["order"]["status"], answer["order"]["cancelledBecause"]) == (200, "CANCELLED", "asked")
    # It waits for nothing any more, and its pieces are for sale.
    assert not {"hold", "holdUntil"} & set(shop.saved(order)) and shop.left() == 3
    # Once only.
    assert call(order)[0] == 409 and call(order, False)[0] == 409 and shop.left() == 3


def test_one_that_was_just_paid_is_not(shop):  # noqa: F811
    order = shop.order([line(quantity=1)], payment="card")[1]
    shop.pay(order)
    [paying] = shop.saved(order)["payment"]["attempts"]
    shop.provider.states[paying["id"]] = State("processing")
    assert call(order)[1]["code"] == "cancel" and shop.saved(order)["status"] == "PENDING_PAYMENT"
    shop.provider.states[paying["id"]] = State("paid", paying["amount"], paying["currency"])
    answer = call(order)[1]["order"]
    assert answer["status"] == "PAID" and "cancelAsked" in answer and shop.left() == 2


def test_it_waits_for_an_open_payment_page_to_close(shop):  # noqa: F811
    order = shop.order([line(quantity=2)], payment="card")[1]
    shop.pay(order)
    asked = call(order)[1]["order"]
    assert asked["status"] == "PENDING_PAYMENT" and "cancelAsked" in asked and shop.left() == 1
    # No other page opens meanwhile, unless they want it after all.
    assert "url" not in shop.pay(order)
    assert "cancelAsked" not in call(order, False)[1]["order"] and "url" in shop.pay(order)
    call(order)
    shop.later(order, 90)
    assert holds.handler({}, None)["cancelled"] == 1
    saved = shop.saved(order)
    assert (saved["status"], saved["cancelledBecause"]) == ("CANCELLED", "asked") and shop.left() == 3


def test_paying_on_that_page_after_all_leaves_it_to_the_shop(shop):  # noqa: F811
    order = shop.order([line(quantity=1)], payment="card")[1]
    shop.pay(order)
    call(order)
    [paying] = shop.saved(order)["payment"]["attempts"]
    shop.provider.states[paying["id"]] = State("paid", paying["amount"], paying["currency"])
    shop.later(order, 90)
    assert holds.handler({}, None)["paid"] == 1
    assert shop.saved(order)["status"] == "PAID" and "cancelAsked" in shop.saved(order)


def test_nothing_happens_while_the_provider_does_not_answer(shop, monkeypatch):  # noqa: F811
    order = shop.order([line(quantity=1)], payment="card")[1]
    shop.pay(order)

    def silent(_id):
        raise ProviderError("no answer")

    monkeypatch.setattr(shop.provider, "state", silent)
    assert call(order)[0] == 502 and shop.saved(order)["status"] == "PENDING_PAYMENT"


def test_the_shop_is_asked_to_cancel_what_was_paid(shop):  # noqa: F811
    order = put(shop, "PAID")
    asked = call(order)[1]["order"]
    assert asked["status"] == "PAID" and shop.left() == 1
    # Asking again changes nothing, and it can be taken back.
    assert call(order)[1]["order"]["cancelAsked"] == asked["cancelAsked"]
    assert "cancelAsked" not in call(order, False)[1]["order"] and call(order, False)[0] == 200


def test_not_once_it_left(shop):  # noqa: F811
    order = put(shop, "SHIPPED")
    assert call(order)[0] == 409 and "cancelAsked" not in shop.saved(order)


def test_only_its_customer_may(shop):  # noqa: F811
    order = put(shop, "PAID")
    assert call(order, sub="user-2")[0] == 404 and call(order, sub=None)[0] == 401
    for wrong in ({"cancel": "yes"}, {"cancel": 1}, {"other": True}):
        assert call(order, **wrong)[0] == 400


def test_a_guest_needs_the_key_of_the_order(shop):  # noqa: F811
    order = place()[1]
    found = find(order)[1]["order"]
    assert guest.KEY.match(found["guest"]["key"])
    send = lambda key: ask(cancel.handler, "POST", "/{orderId}/cancel", order["orderId"], key, {"cancel": True})  # noqa: E731
    assert send(found["guest"]["key"])[0] == 404 and shop.saved(order)["status"] == "CONFIRMED"
    status, answer = send(order["guest"]["key"])
    assert (status, answer["order"]["status"]) == (200, "CANCELLED") and shop.left() == 3
