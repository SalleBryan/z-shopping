"""Handing parcels over, against a simulated DynamoDB so its conditions and transactions are the real ones."""

import json
import sys
from datetime import UTC, datetime, timedelta

import pytest

import admin
import handover
from handover import CannotLeave, send_out
from scripts import dispatch
from test_stock import shop  # noqa: F401  (a fixture)


def ask(token, **extra):
    event = {"requestContext": {"http": {"method": "POST"}}, "body": json.dumps({"token": token, **extra})}
    result = handover.handler(event, None)
    return result["statusCode"], json.loads(result["body"])


def cash_order(shop):  # noqa: F811
    return shop.order(payment="cash")[1]


@pytest.fixture
def sent(shop):  # noqa: F811
    """A cash order on its way: the shop, the order as saved, the courier's secret."""
    order = cash_order(shop)
    token = send_out(shop.orders, shop.saved(order))
    return shop, shop.saved(order), token


def wrong(order):
    return f"{(int(order['handover']['code']) + 1) % 10_000:04}"


def wrongs(order):
    return [f"{(int(order['handover']['code']) + n) % 10_000:04}" for n in range(1, 6)]


def test_sending_out_gives_a_code_to_the_customer_and_a_link_to_the_courier(sent):
    shop, order, token = sent
    assert order["status"] == "SHIPPED"
    assert [h["status"] for h in order["history"]] == ["PENDING_PAYMENT", "CONFIRMED", "SHIPPED"]
    assert len(order["handover"]["code"]) == 4 and order["handover"]["code"].isdigit()
    # The secret itself is kept nowhere.
    assert token not in json.dumps(shop.orders.scan()["Items"], default=str)


def test_the_courier_sees_what_is_needed_and_never_the_code(sent):
    _, order, token = sent
    status, seen = ask(token)
    assert status == 200
    assert seen["address"] == order["shipping"]["address"]
    assert [(i["productId"], i["quantity"]) for i in seen["items"]] == [("polo", 1)]
    assert seen["collect"]["currency"] == "EUR" and float(seen["collect"]["amount"]) == order["totalCents"] / 100
    assert seen["triesLeft"] == 5
    assert set(seen) == {"orderId", "status", "address", "items", "collect", "triesLeft"}
    assert set(seen["items"][0]) == {"productId", "name", "size", "color", "quantity"}


def test_the_right_code_delivers_it_and_records_the_cash(sent):
    shop, order, token = sent
    status, seen = ask(token, code=order["handover"]["code"])
    saved = shop.saved(order)
    assert (status, saved["status"], saved["history"][-1]["status"]) == (200, "DELIVERED", "DELIVERED")
    assert saved["payment"]["paidAt"] == saved["handover"]["at"] == seen["deliveredAt"]
    assert "code" not in saved["handover"]
    # The customer's address is no longer shown to whoever still has the link.
    assert set(seen) == {"orderId", "status", "deliveredAt"}


def test_asking_again_after_a_lost_answer_changes_nothing(sent):
    shop, order, token = sent
    first = ask(token, code=order["handover"]["code"])
    saved = shop.saved(order)
    assert ask(token, code=order["handover"]["code"]) == ask(token) == first
    assert shop.saved(order) == saved


def test_an_order_paid_online_has_nothing_to_collect(shop):  # noqa: F811
    order = cash_order(shop)
    paid = shop.saved(order) | {"status": "PAID", "payment": {"method": "card", "provider": "stripe", "amount": "70", "currency": "EUR"}}
    shop.orders.put_item(Item=paid)
    token = send_out(shop.orders, paid)
    assert "collect" not in ask(token)[1]
    assert ask(token, code=shop.saved(order)["handover"]["code"])[0] == 200
    assert "paidAt" not in shop.saved(order)["payment"]


def test_wrong_codes_run_out(sent):
    shop, order, token = sent
    answers = [ask(token, code=code) for code in wrongs(order)]
    assert [a["triesLeft"] for _, a in answers] == [4, 3, 2, 1, 0]
    assert {s for s, _ in answers} == {409}
    assert [a["code"] for _, a in answers] == ["wrong"] * 4 + ["locked"]
    # Then even the right one is refused.
    assert ask(token, code=order["handover"]["code"])[1]["code"] == "locked"
    assert ask(token)[1]["triesLeft"] == 0
    assert shop.saved(order)["status"] == "SHIPPED"


def test_the_same_wrong_code_again_uses_no_try(sent):
    shop, order, token = sent
    # Its answer was lost on the way, so the courier taps again.
    assert [ask(token, code=wrong(order))[1]["triesLeft"] for _ in range(7)] == [4] * 7
    assert ask(token, code=wrongs(order)[1])[1]["triesLeft"] == 3
    assert ask(token, code=order["handover"]["code"])[0] == 200


def test_the_shop_reads_that_the_courier_is_locked_out(sent):
    shop, order, token = sent
    for code in wrongs(order)[:4]:
        ask(token, code=code)
    assert "problem" not in shop.saved(order)["handover"]
    ask(token, code=wrongs(order)[4])
    assert shop.saved(order)["handover"]["problem"]["why"] == "locked"
    send_out(shop.orders, shop.saved(order))
    assert "problem" not in shop.saved(order)["handover"]


# ---- Cancelled, or not delivered ----

def test_a_cancelled_order_says_so_to_its_courier(sent):
    shop, order, token = sent
    admin.cancel(shop.resource, order, {"reason": "asked"}, datetime.now(UTC))
    for extra in ({}, {"code": order["handover"]["code"]}, {"problem": "refused"}):
        status, answer = ask(token, **extra)
        assert (status, answer["code"], answer["orderId"]) == (409, "cancelled", order["orderId"])
        assert "address" not in answer and "collect" not in answer
    assert shop.saved(order)["status"] == "CANCELLED"


def test_the_first_courier_is_not_told_what_became_of_it(sent):
    shop, order, old = sent
    new = send_out(shop.orders, order)
    admin.cancel(shop.resource, shop.saved(order), {"reason": "asked"}, datetime.now(UTC))
    assert (ask(old)[0], ask(new)[0]) == (404, 409)


def test_cancelled_while_the_courier_types_the_code(sent, monkeypatch):
    shop, order, token = sent
    deliver = handover._deliver

    def too_late(table, link, seen, now):
        admin.cancel(shop.resource, order, {"reason": "asked"}, datetime.now(UTC))
        deliver(table, link, seen, now)

    monkeypatch.setattr(handover, "_deliver", too_late)
    assert ask(token, code=order["handover"]["code"])[1]["code"] == "cancelled"


def test_the_courier_says_why_it_was_not_delivered(sent):
    shop, order, token = sent
    status, seen = ask(token, problem="absent")
    assert (status, seen["problem"]["why"], seen["status"]) == (200, "absent", "SHIPPED")
    assert admin.seen(shop.saved(order))["handover"]["problem"] == seen["problem"]
    # They may try again later: the code still works, and nothing is left of it.
    assert ask(token, problem="silent")[1]["problem"]["why"] == "silent"
    assert ask(token, code=order["handover"]["code"])[1]["status"] == "DELIVERED"
    assert "problem" not in shop.saved(order)["handover"]
    assert ask(token, problem="absent")[1]["status"] == "DELIVERED"


@pytest.mark.parametrize("why", [None, "", "locked", "other", 5, ["absent"]])
def test_only_the_reasons_there_are(sent, why):
    shop, order, token = sent
    assert ask(token, problem=why)[0] == 400
    assert "problem" not in shop.saved(order)["handover"]


def test_reasons_to_cancel_that_a_problem_leads_to_exist():
    data = admin.rules()
    known = {r["id"]: r["when"] for r in data["cancelReasons"]}
    assert all("SHIPPED" in known[p["cancel"]] for p in data["courier"]["problems"] if "cancel" in p)


def test_where_to_collect_each_part(sent):
    shop, order, _ = sent
    piece = {k: order["items"][0][k] for k in ("productId", "color", "size")}
    shop.orders.put_item(Item=order | {"places": ["main", "w1"], "held": [piece | {"quantity": 1, "packed": True}, piece | {"quantity": 2, "place": "w1", "packed": True}]})
    token = send_out(shop.orders, shop.saved(order), places={"main": "", "w1": "Bonaberi"})
    assert ask(token)[1]["parts"] == [
        {"place": "main", "name": "", "items": [piece | {"quantity": 1}]}, {"place": "w1", "name": "Bonaberi", "items": [piece | {"quantity": 2}]},
    ]


@pytest.mark.parametrize("code", [None, 1234, "", "123", "12345", "12a4", "١٢٣٤", ["1234"]])
def test_what_is_not_a_code_is_refused_without_using_a_try(sent, code):
    _, _, token = sent
    assert ask(token, code=code)[0] == 400
    assert ask(token)[1]["triesLeft"] == 5


def test_sending_it_again_replaces_the_link_and_the_code(sent):
    shop, order, old = sent
    for code in wrongs(order):
        ask(old, code=code)
    new = send_out(shop.orders, order)
    assert ask(old)[0] == 404
    assert ask(new)[1]["triesLeft"] == 5
    saved = shop.saved(order)
    assert [h["status"] for h in saved["history"]].count("SHIPPED") == 1
    assert ask(new, code=saved["handover"]["code"])[0] == 200


def test_sent_again_while_the_first_courier_types_the_code(sent, monkeypatch):
    shop, order, token = sent
    deliver = handover._deliver

    def too_late(table, link, seen, now):
        send_out(shop.orders, order)
        deliver(table, link, seen, now)

    monkeypatch.setattr(handover, "_deliver", too_late)
    assert ask(token, code=order["handover"]["code"])[0] == 404
    assert shop.saved(order)["status"] == "SHIPPED"


def test_the_same_tap_sent_twice_delivers_once(sent, monkeypatch):
    shop, order, token = sent
    deliver = handover._deliver

    def twice(table, link, seen, now):
        deliver(table, link, seen, now)
        deliver(table, link, seen, now)

    monkeypatch.setattr(handover, "_deliver", twice)
    assert ask(token, code=order["handover"]["code"])[1]["status"] == "DELIVERED"
    assert [h["status"] for h in shop.saved(order)["history"]].count("DELIVERED") == 1


@pytest.mark.parametrize("status", ["PENDING_PAYMENT", "CANCELLED", "DELIVERED"])
def test_what_cannot_be_sent_out(shop, status):  # noqa: F811
    order = shop.saved(cash_order(shop)) | {"status": status}
    shop.orders.put_item(Item=order)
    with pytest.raises(CannotLeave):
        send_out(shop.orders, order)
    assert "handover" not in shop.saved(order)


def test_an_order_cancelled_meanwhile_stays(shop):  # noqa: F811
    seen = shop.saved(cash_order(shop))
    shop.orders.put_item(Item=seen | {"status": "CANCELLED"})
    with pytest.raises(CannotLeave):
        send_out(shop.orders, seen)
    assert shop.saved(seen)["status"] == "CANCELLED"
    assert shop.orders.scan()["Count"] == 1


def test_two_people_sending_it_at_once(sent):
    shop, order, _ = sent
    send_out(shop.orders, order)
    with pytest.raises(CannotLeave):
        send_out(shop.orders, order)


def test_a_link_runs_out(shop):  # noqa: F811
    order = shop.saved(cash_order(shop))
    token = send_out(shop.orders, order, datetime.now(UTC) - timedelta(days=14))
    assert ask(token)[0] == 404
    assert ask(token, code=shop.saved(order)["handover"]["code"])[0] == 404


@pytest.mark.parametrize("token", [None, 5, "", "x" * 32, "../" * 11, "a" * 5000])
def test_links_that_never_existed(sent, token):
    assert ask(token)[0] == 404


def test_odd_requests(sent):
    post = {"requestContext": {"http": {"method": "POST"}}}
    assert handover.handler(post | {"body": "[]"}, None)["statusCode"] == 400
    assert handover.handler(post | {"body": "{"}, None)["statusCode"] == 400
    assert handover.handler({"requestContext": {"http": {"method": "GET"}}}, None)["statusCode"] == 405


def test_the_dispatch_command_prints_a_link_that_works(shop, monkeypatch, capsys):  # noqa: F811
    order = cash_order(shop)
    number = order["orderId"].split("-")[1][:8].upper()
    monkeypatch.setattr(sys, "argv", ["dispatch", "--table", "orders", "--order", number, "--locale", "fr"])
    dispatch.main()
    printed = capsys.readouterr().out
    address, token = printed.split()[-1].split("#")
    assert address.endswith("/fr/courier/") and ask(token)[0] == 200
    assert shop.saved(order)["handover"]["code"] not in printed.replace(token, "").replace(number, "")
    monkeypatch.setattr(sys, "argv", ["dispatch", "--table", "orders", "--order", "00000000"])
    with pytest.raises(SystemExit):
        dispatch.main()


def test_every_shop_sets_its_handover():
    from scripts.seed_products import SHOPS, read
    for folder in SHOPS.iterdir():
        rules = read(folder.name, "shop.json")["handover"]
        # At most one chance in a thousand of guessing it.
        assert rules["digits"] >= 4 and rules["tries"] / 10 ** rules["digits"] <= 0.001 and rules["days"] >= 1
