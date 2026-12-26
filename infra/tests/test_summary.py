"""The daily summary, the cash couriers still have, and what products cost, against a simulated DynamoDB."""

import json
from datetime import UTC, datetime, timedelta

import pytest

import admin
import cash
import catalogue
import handover
import returns
import staff
import summary
import summary_rules
from conftest import DATA
from people import staff_table, works
from test_orders import event, line, lookup
from test_stock import shop  # noqa: F401  (a fixture)

CASES = json.loads((DATA.parent / "lib" / "summary.cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES["costs"], ids=lambda c: c["why"])
def test_what_a_piece_cost(case):
    assert summary_rules.cost_at(case["costs"], case["at"]) == case["cents"]


@pytest.mark.parametrize("case", CASES["days"], ids=lambda c: c["why"])
def test_what_each_day_brought(case):
    first = case["today"]
    assert summary_rules.days_of(case["orders"], case["costs"], first, case["country"]) == case["days"]
    assert summary_rules.uncosted(case["orders"], case["costs"]) == case["uncosted"]
    assert summary_rules.sold(case["orders"]) == case["sold"]


class Day:
    def __init__(self, shop):  # noqa: F811
        self.shop, self.staff = shop, staff_table(shop.resource)

    def see(self, sub="sam"):
        result = summary.handler(event("GET", sub=sub), None)
        return result["statusCode"], json.loads(result["body"])

    def order(self, by="cash", quantity=1):
        return self.shop.saved(self.shop.order([line(quantity=quantity)], payment=by)[1])

    def do(self, order, what, sub="sam", **more):
        result = admin.handler(event("POST", {"customer": order["userId"], "do": what} | more, sub=sub, order_id=order["orderId"]), None)
        return result["statusCode"], json.loads(result["body"])

    def done(self, order):
        return json.loads(admin.handler(event("GET", sub="sam", order_id=order["orderId"]), None)["body"])

    def product(self, sub="sam", **body):
        result = catalogue.handler(event("POST", {"id": "polo"} | body, sub=sub), None)
        return result["statusCode"], json.loads(result["body"])

    def products(self, sub="sam"):
        return json.loads(catalogue.handler(event("GET", sub=sub), None)["body"])["products"][0]


@pytest.fixture
def day(shop, monkeypatch):  # noqa: F811
    for key, value in (("STAFF_TABLE", "staff"), ("SHOP", "z-shopping"), ("PHOTOS_BUCKET", "photos"), ("TERMS_TABLE", "staff")):
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(staff, "has_two_step", lambda _who: True)
    monkeypatch.setattr(returns, "_lookup", lambda _resource, ids: lookup(ids))
    monkeypatch.setattr("orders._unpaid", lambda *_: 0)
    shop.stock.put_item(Item={"id": "polo", "left": {"black|M": 90, "black|S": 1}})
    shop.resource.Table("products").put_item(Item={"id": "polo", "name": "Polo", "price_cents": 5500})
    room = Day(shop)
    for person, role in (("sam", "manager"), ("grace", "orders"), ("paul", "accounts"), ("cleo", "catalogue")):
        works(room.staff, person, role)
    works(room.staff, "bryan", "platform", shop="*")
    room.staff.put_item(Item={"shop": "z-shopping", "id": "support", "until": "2999-01-01"})
    return room


def plan(day, name):
    day.staff.put_item(Item={"shop": "terms#z-shopping", "id": "terms", "plan": name})


def test_only_who_may_see_the_money_does(day):
    assert [day.see(who)[0] for who in ("sam", "paul", "grace", "cleo", "bryan", "stranger")] == [200, 200, 403, 403, 403, 403]


def test_it_needs_a_plan_that_has_it(day):
    plan(day, "essential")
    assert day.see()[0] == 403


def test_a_new_shop_has_nothing_to_sum_up(day):
    answer = day.see()[1]
    assert (answer["days"], answer["cash"], answer["uncosted"], answer["sold"]) == ([], [], [], {})


def test_todays_orders_and_what_they_leave(day):
    day.order(quantity=2)
    assert day.product(do="cost", cost=20)[0] == 200
    [today] = day.see()[1]["days"]
    assert {k: today[k] for k in ("orders", "pieces", "sales", "costed", "cost")} == {"orders": 1, "pieces": 2, "sales": 11000, "costed": 11000, "cost": 4000}
    assert day.see()[1]["today"] == today["day"]


def test_cash_is_owed_from_the_door_until_it_reaches_the_shop(day):
    order = day.order()
    token = day.do(order, "send", by="courier", name="  Paul   Etame ")[1]["courier"]
    assert day.see()[1]["cash"] == []
    code = day.shop.saved(order)["handover"]["code"]
    assert handover.handler({"requestContext": {"http": {"method": "POST"}}, "body": json.dumps({"token": token, "code": code})}, None)["statusCode"] == 200
    [owed] = day.see()[1]["cash"]
    assert (owed["orderId"], owed["customer"], owed["who"], owed["carrier"]) == (order["orderId"], order["userId"], "Paul Etame", False)
    assert float(owed["amount"]) == order["totalCents"] / 100 and owed["currency"] == "EUR"
    # The customer gets their order as it is stored, and never who has the money.
    assert "Paul" not in json.dumps(day.shop.saved(order), default=str)
    # Who only packs cannot say that money came in.
    assert day.do(order, "cash", sub="grace")[0] == 403
    assert day.done(order)["cash"]["who"] == "Paul Etame"
    assert day.do(order, "cash")[0] == 200
    assert day.see()[1]["cash"] == [] and "cash" not in day.done(order)
    assert [d["do"] for d in day.done(order)["done"]] == ["send", "cash"] and day.done(order)["done"][0]["with"] == "Paul Etame"
    # Twice is once.
    assert day.do(order, "cash")[0] == 409


def test_a_carrier_owes_it_too(day):
    order = day.order()
    day.do(order, "send", by="carrier", carrier="General Express")
    assert day.do(order, "deliver")[0] == 200
    [owed] = day.see()[1]["cash"]
    assert (owed["who"], owed["carrier"]) == ("General Express", True)


def test_a_courier_without_a_name(day):
    order = day.order()
    day.do(order, "send", by="courier")
    assert day.do(order, "deliver")[0] == 200
    assert "who" not in day.see()[1]["cash"][0]
    assert day.do(day.order(), "send", by="courier", name="<b>")[0] == 400


def test_what_was_paid_online_is_owed_by_nobody(day):
    order = day.order("card")
    paid = {"method": "card", "provider": "stripe", "amount": "70", "currency": "EUR"}
    day.shop.orders.put_item(Item=order | {"status": "PAID", "payment": paid, "history": [{"status": "PAID", "at": order["createdAt"]}]})
    day.do(order, "send", by="courier"), day.do(order, "deliver")
    assert day.shop.saved(order)["status"] == "DELIVERED" and day.see()[1]["cash"] == []


def test_a_plan_without_it_keeps_no_cash_book(day):
    plan(day, "essential")
    order = day.order()
    day.do(order, "send", by="courier"), day.do(order, "deliver")
    plan(day, "pro")
    assert day.see()[1]["cash"] == []


def test_an_order_is_delivered_once(day):
    order = day.order()
    day.do(order, "send", by="courier")
    assert [day.do(order, "deliver")[0] for _ in range(2)] == [200, 409]
    assert len(day.see()[1]["cash"]) == 1


# What products cost

def test_a_cost_is_kept_with_the_day_it_began(day):
    status, answer = day.product(do="cost", cost=20)
    assert (status, answer["product"]["cost"], answer["product"]["changes"][0]["what"]) == (200, 20, "cost")
    # Set again at once, it was a slip.
    assert day.product(do="cost", cost=22, was=20)[1]["product"]["cost"] == 22
    table = day.shop.resource.Table("products")
    row = table.get_item(Key={"id": "polo"})["Item"]
    assert [int(c["cents"]) for c in row["costs"]] == [2200]
    old = (datetime.now(UTC) - timedelta(days=9)).isoformat()
    table.put_item(Item=row | {"costs": [{"from": old, "cents": 2200}]})
    day.product(do="cost", cost=25, was=22)
    assert [int(c["cents"]) for c in table.get_item(Key={"id": "polo"})["Item"]["costs"]] == [2200, 2500]


def test_a_cost_someone_else_changed_is_not_overwritten(day):
    day.product(do="cost", cost=20)
    assert [day.product(do="cost", cost=30)[0], day.product(do="cost", cost=30, was=19)[0]] == [409, 409]
    assert day.product(do="cost", cost=0, was=20)[0] == 400


def test_who_may_not_see_earnings_sees_no_cost(day):
    day.product(do="cost", cost=20), day.product(do="hide")
    assert day.product("cleo", do="cost", cost=30, was=20)[0] == 403
    theirs = day.products("cleo")
    assert "cost" not in theirs and [c["what"] for c in theirs["changes"]] == ["hide"]
    assert [c["what"] for c in day.products()["changes"]] == ["hide", "cost"]
    # And what the site is built from has none either.
    asked = event("GET", sub=None)
    asked["requestContext"]["http"]["path"] = "/catalogue"
    assert "cost" not in catalogue.handler(asked, None)["body"]


def test_the_cash_shelf_is_nobodys_order(day):
    order = day.order()
    day.do(order, "send", by="courier"), day.do(order, "deliver")
    assert day.do({"userId": cash.SHELF, "orderId": order["orderId"]}, "pack")[0] == 404
