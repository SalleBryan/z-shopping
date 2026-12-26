"""Returns, against a simulated DynamoDB so its conditions and transactions are the real ones."""

import json
import sys
from datetime import UTC, date, datetime, timedelta

import pytest

import return_rules
import returns
from conftest import DATA
from scripts import returns as command
from test_orders import event, line, lookup
from test_stock import shop  # noqa: F401  (a fixture)

CASES = json.loads((DATA.parent / "lib" / "returns.cases.json").read_text(encoding="utf-8"))


def names(cases):
    return [c["why"] for c in cases]


def ten(day):
    return datetime.fromisoformat(f"{day}T10:00:00+00:00")


@pytest.mark.parametrize("case", CASES["terms"], ids=names(CASES["terms"]))
def test_the_kinder_of_the_shop_and_the_law(case):
    own = {"days": case["own"], "refundDays": case["ownRefund"], "sendBack": "customer"}
    found = return_rules.terms(case["to"], ten(case["on"]), own, case["home"])
    assert return_rules.period_end(ten(case["on"]), found["within"], case["to"]) == date.fromisoformat(case["last"])
    assert return_rules.period_end(ten(case["on"]), found["refund"], case["to"]) == date.fromisoformat(case["paid"])
    assert (found["sendBack"], found["delivery"]) == (case["sendBack"], case["delivery"])


@pytest.mark.parametrize("case", CASES["refunds"], ids=names(CASES["refunds"]))
def test_what_comes_back(case):
    def back(rows):
        return [{"productId": p, "quantity": q, "reason": r, "size": "M", "color": "black"} for p, q, r in rows]

    items = [{"productId": p, "size": "M", "color": "black", "quantity": q, "unitPriceCents": cents, "offCents": sum(off)} for p, cents, q, *off in case["items"]]
    total = sum(i["unitPriceCents"] * i["quantity"] - i["offCents"] for i in items) + case["delivery"]
    order = {
        "status": "DELIVERED", "items": items, "shippingCents": case["delivery"], "totalCents": total, "currency": "EUR",
        "shipping": {"address": {"country": case["to"]}},
        "payment": {"method": case.get("method", "card"), "currency": case.get("currency", "EUR"), "amount": case.get("paid", return_rules.plain(total)), "country": case.get("country"), **({"first": case["first"]} if "first" in case else {})},
    }
    if "before" in case:
        earlier = back(case["before"])
        order["returns"] = [{"status": "REQUESTED", "outcome": "refund", "items": earlier, "refund": return_rules.refund_of(order, earlier)}]
    assert return_rules.refund_of(order, back(case["back"])) == {"cents": case["cents"], "amount": case["amount"], "currency": case.get("currency", "EUR")}


def test_every_law_named_is_one_that_is_written_down():
    rights = json.loads((DATA / "return-rights.json").read_text(encoding="utf-8"))
    assert set(rights["countries"].values()) == set(rights["rules"])


def test_the_last_day_is_the_one_where_the_order_went():
    order = {"status": "DELIVERED", "shipping": {"address": {"country": "KR"}}, "history": [{"status": "DELIVERED", "at": "2026-12-01T20:00:00+00:00"}]}
    # Already the 2nd in Seoul; France gives 14 days, so the 16th there.
    assert return_rules.ask_by(order) == date(2026, 12, 16)
    assert return_rules.is_open(order, datetime(2026, 12, 16, 14, 59, tzinfo=UTC))
    assert not return_rules.is_open(order, datetime(2026, 12, 16, 15, 0, tzinfo=UTC))


@pytest.fixture
def home(shop, monkeypatch):  # noqa: F811
    """The shop, and an order of two polos that arrived yesterday."""
    monkeypatch.setattr(returns, "_lookup", lambda _resource, ids: lookup(ids))
    return shop, arrived(shop)


def arrived(shop, days_ago=1, **more):  # noqa: F811
    order = shop.saved(shop.order([line(quantity=2)])[1])
    order |= {"status": "DELIVERED", "history": [{"status": "DELIVERED", "at": (datetime.now(UTC) - timedelta(days=days_ago)).isoformat()}]} | more
    order.pop("hold"), order.pop("holdUntil")
    shop.orders.put_item(Item=order)
    return order


def piece(**more):
    return {"productId": "polo", "color": "black", "size": "M", "quantity": 1, "reason": "too_big"} | more


def post(order, body, sub="user-1"):
    result = returns.handler(event("POST", body, sub=sub, order_id=order["orderId"]), None)
    return result["statusCode"], json.loads(result["body"])


def refund(order, *items, **more):
    return post(order, {"outcome": "refund", "items": list(items) or [piece()]} | more)


def test_a_customer_asks_for_the_money_of_one_piece(home):
    shop, order = home  # noqa: F811
    status, answer = refund(order, note="  A little   wide ")
    saved = shop.saved(order)["returns"]
    assert status == 201 and answer["order"]["returns"][0]["id"] == saved[0]["id"] == "1"
    assert (saved[0]["status"], saved[0]["sendBack"], saved[0]["note"]) == ("REQUESTED", "customer", "A little wide")
    assert saved[0]["refund"] == {"cents": 5500, "amount": "55", "currency": "EUR"}
    assert "held" not in saved[0] and shop.left() == 1
    # The order itself stays delivered.
    assert shop.saved(order)["status"] == "DELIVERED"


def test_the_price_and_who_pays_are_never_taken_from_the_request(home):
    _, order = home
    _, answer = refund(order, piece(unitPriceCents=1), refund={"cents": 999999}, sendBack="shop", status="REFUNDED")
    ret = answer["order"]["returns"][0]
    assert (ret["refund"]["cents"], ret["sendBack"], ret["status"]) == (5500, "customer", "REQUESTED")


def test_the_shop_pays_for_the_way_back_when_it_is_at_fault(home):
    _, order = home
    assert refund(order, piece(reason="damaged"))[1]["order"]["returns"][0]["sendBack"] == "shop"


def test_a_piece_comes_back_once(home):
    _, order = home
    assert refund(order)[0] == refund(order)[0] == 201
    status, answer = refund(order)
    assert (status, answer["code"]) == (409, "return")
    # Calling one off frees its piece again.
    assert post(order, {"cancel": "1"})[1]["order"]["returns"][0]["status"] == "CANCELLED"
    assert refund(order)[1]["order"]["returns"][-1]["id"] == "3"


def test_only_what_arrived_and_only_in_time(home):
    shop, _ = home  # noqa: F811
    shop.stock.put_item(Item={"id": "polo", "left": {"black|M": 5}})
    assert refund(arrived(shop, days_ago=60))[0] == 409
    on_its_way = shop.saved(shop.order()[1])
    assert refund(on_its_way)[1]["error"] == "This order has not arrived yet."


def test_an_order_keeps_the_terms_it_was_placed_under(home):
    # The shop's own terms give 14 days here, and either outcome.
    kept = {"days": 60, "refundDays": 3, "sendBack": "shop", "outcomes": ["refund"]}
    shop, order = home  # noqa: F811
    order |= {"returnTerms": kept, "history": [{"status": "DELIVERED", "at": (datetime.now(UTC) - timedelta(days=40)).isoformat()}]}
    shop.orders.put_item(Item=order)
    assert post(order, {"outcome": "exchange", "items": [piece(to={"color": "black", "size": "S"})]})[0] == 400
    status, answer = post(order, {"outcome": "refund", "items": [piece()]})
    assert (status, answer["order"]["returns"][0]["sendBack"]) == (201, "shop")
    received = {"outcome": "refund", "history": [{"status": "RECEIVED", "at": "2026-12-01T10:00:00+00:00"}]}
    assert return_rules.refund_by(shop.saved(order), received) == date(2026, 12, 4)


@pytest.mark.parametrize("body", [
    [], {}, {"outcome": "refund"}, {"outcome": "gift", "items": [piece()]}, {"outcome": "refund", "items": []},
    {"outcome": "refund", "items": [piece(), piece()]}, {"outcome": "refund", "items": [piece(size="S")]}, {"outcome": "refund", "items": ["polo"]},
    {"outcome": "refund", "items": [piece(quantity=0)]}, {"outcome": "refund", "items": [piece(quantity=True)]}, {"outcome": "refund", "items": [piece(quantity="1")]},
    {"outcome": "refund", "items": [piece(reason="because")]}, {"outcome": "refund", "items": [piece(reason=["too_big"])]},
    {"outcome": "refund", "items": [piece()], "note": "x" * 301}, {"outcome": "refund", "items": [piece()], "note": 5},
    {"outcome": "exchange", "items": [piece()]}, {"outcome": "exchange", "items": [piece(to={"color": "black", "size": "XL"})]},
    {"outcome": "exchange", "items": [piece(to={"color": "black", "size": "M"})]}, {"outcome": "exchange", "items": [piece(to={"color": ["black"], "size": "S"})]},
])
def test_what_makes_no_sense_is_refused(home, body):
    shop, order = home  # noqa: F811
    assert post(order, body)[0] == 400
    assert "returns" not in shop.saved(order)


def test_nobody_returns_another_customers_order(home):
    _, order = home
    assert post(order, {"outcome": "refund", "items": [piece()]}, sub="user-2")[0] == 404
    assert post(order | {"orderId": "nonsense"}, {"cancel": "1"})[0] == 404


def exchange(shop, order, size="S", **more):  # noqa: F811
    return post(order, {"outcome": "exchange", "items": [piece(to={"color": "black", "size": size}, **more)]})


def test_an_exchange_sets_the_new_piece_aside(home):
    shop, order = home  # noqa: F811
    status, answer = exchange(shop, order)
    assert (status, answer["code"], answer["availability"]["polo"]["black|S"]) == (409, "stock", 0)
    assert "returns" not in shop.saved(order)

    shop.stock.put_item(Item={"id": "polo", "left": {"black|M": 1, "black|S": 1}})
    assert exchange(shop, order)[0] == 201
    assert shop.left("black|S") == 0
    assert shop.saved(order)["returns"][0]["held"] == [{"productId": "polo", "color": "black", "size": "S", "quantity": 1}]
    assert "refund" not in shop.saved(order)["returns"][0]
    # Called off, it goes back on sale.
    post(order, {"cancel": "1"})
    assert shop.left("black|S") == 1 and "held" not in shop.saved(order)["returns"][0]


def test_a_faulty_piece_can_be_exchanged_for_the_same(home):
    shop, order = home  # noqa: F811
    assert exchange(shop, order, size="M", reason="damaged")[0] == 201
    assert shop.left() == 0


def test_two_requests_at_the_same_moment(home, monkeypatch):
    shop, order = home  # noqa: F811
    check, others = returns.check_return, [1]

    def check_then_lose(*args):
        if others.pop() if others else False:
            assert refund(order)[0] == 201
        return check(*args)

    monkeypatch.setattr(returns, "check_return", check_then_lose)
    assert refund(order, piece(quantity=2))[0] == 409
    assert len(shop.saved(order)["returns"]) == 1


def run(monkeypatch, *args):
    monkeypatch.setattr(sys, "argv", ["returns", "--table", "orders", "--stock", "stock", *args])
    command.main()


def test_the_shop_takes_a_return_to_its_end(home, monkeypatch, capsys):
    shop, order = home  # noqa: F811
    order["payment"] = {"method": "cash", "amount": "110", "currency": "EUR", "paidAt": order["history"][0]["at"]}
    shop.orders.put_item(Item=order)
    refund(order, piece(quantity=1), note="Too wide")
    code = ["--order", order["orderId"].split("-")[-1][:8]]

    run(monkeypatch)
    said = capsys.readouterr().out
    assert "REQUESTED" in said and "Too wide" in said and "55 EUR (cash)" in said
    run(monkeypatch, *code, "--accept", "Bring it to the shop")
    assert "To tell the customer" in capsys.readouterr().out
    assert shop.saved(order)["returns"][0]["history"][-1]["note"] == "Bring it to the shop"
    run(monkeypatch, *code, "--received")
    assert ", by 20" in capsys.readouterr().out and shop.left() == 1
    assert post(order, {"cancel": "1"})[0] == 409  # Too late: the shop has it.
    with pytest.raises(SystemExit):
        run(monkeypatch, *code, "--exchanged")
    capsys.readouterr()
    run(monkeypatch, *code, "--refunded")
    capsys.readouterr()
    assert shop.saved(order)["returns"][0]["status"] == "REFUNDED" and shop.left() == 2
    with pytest.raises(SystemExit):
        run(monkeypatch, *code, "--refunded")
    capsys.readouterr()
    run(monkeypatch)
    assert capsys.readouterr().out.strip() == "No returns."


@pytest.mark.parametrize(("reason", "extra", "left"), [("too_big", [], 2), ("damaged", [], 1), ("too_big", ["--not-for-sale"], 1)])
def test_only_what_can_be_sold_again_goes_back_on_sale(home, monkeypatch, capsys, reason, extra, left):
    shop, order = home  # noqa: F811
    refund(order, piece(reason=reason))
    code = ["--order", order["orderId"].split("-")[-1][:8]]
    run(monkeypatch, *code, "--received")
    run(monkeypatch, *code, "--refunded", *extra)
    capsys.readouterr()
    assert shop.left() == left


def test_a_refused_exchange_gives_its_piece_back(home, monkeypatch, capsys):
    shop, order = home  # noqa: F811
    shop.stock.put_item(Item={"id": "polo", "left": {"black|M": 1, "black|S": 1}})
    exchange(shop, order)
    run(monkeypatch, "--order", order["orderId"].split("-")[-1][:8], "--refuse", "It was worn")
    capsys.readouterr()
    assert shop.left("black|S") == 1 and shop.left() == 1
    # Its piece can be asked for again.
    assert refund(order, piece(quantity=2))[0] == 201


def test_a_finished_exchange_swaps_the_stock(home, monkeypatch, capsys):
    shop, order = home  # noqa: F811
    shop.stock.put_item(Item={"id": "polo", "left": {"black|M": 1, "black|S": 1}})
    exchange(shop, order)
    code = ["--order", order["orderId"].split("-")[-1][:8]]
    run(monkeypatch, *code, "--received")
    run(monkeypatch, *code, "--exchanged")
    capsys.readouterr()
    assert (shop.left("black|S"), shop.left()) == (0, 2)
