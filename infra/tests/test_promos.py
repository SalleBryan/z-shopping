"""Promo codes, against a simulated DynamoDB so its conditions and transactions are the real ones."""

import json
from datetime import UTC, datetime, timedelta

import pytest

import admin
import guest
import holds
import orders
import people as folk
import promo_rules
import promos
import return_rules
import staff
import terms
from conftest import DATA
from test_orders import ADDRESS, body, event, line
from test_stock import shop  # noqa: F401  (a fixture)

CASES = json.loads((DATA.parent / "lib" / "promos.cases.json").read_text(encoding="utf-8"))
NOW = datetime.now(UTC)
TODAY = promo_rules.today("FR", NOW)
PHONE = ADDRESS | {"phone": "+33612345678"}


def day(n):
    return (datetime.fromisoformat(TODAY) + timedelta(days=n)).date().isoformat()


class Promos:
    """The shop of test_stock: a polo costs 55, express delivery 15, and three are left in black, M."""

    def __init__(self, shop):  # noqa: F811
        self.shop, self.table = shop, shop.resource.Table("promos")

    def staff(self, do=None, sub="cleo", method="POST", **more):
        asked = event(method, {"do": do} | more if do else None, sub=sub)
        asked["requestContext"]["http"]["path"] = "/admin/promos"
        result = promos.handler(asked, None)
        return result["statusCode"], json.loads(result["body"])

    def make(self, code="NOEL10", **more):
        status, answer = self.staff("make", code=code, **({"gives": "percent", "value": 10, "who": "all"} | more))
        assert status == 200, answer
        return self.see(code)

    def see(self, code="NOEL10"):
        return next(p for p in self.staff(method="GET")[1]["promos"] if p["code"] == code)

    def type(self, code):
        result = promos.handler({"requestContext": {"http": {"method": "POST", "path": "/promo"}}, "body": json.dumps({"code": code})}, None)
        return result["statusCode"], json.loads(result["body"])

    def order(self, code="NOEL10", off=600, sub="user-1", lines=None, address=ADDRESS, payment="card", **more):
        extra = {"promo": code, "offCents": off} if code else {}
        asked = body(lines or [line(quantity=1)], address=address, payment={"method": payment}, **extra, **more)
        asked_by = event("POST", asked, sub=sub)
        if sub is None:
            asked_by["routeKey"] = "POST /guest/orders"
        result = orders.handler(asked_by, None)
        return result["statusCode"], json.loads(result["body"])


@pytest.fixture
def on(shop, monkeypatch):  # noqa: F811
    for key, value in (("PROMOS_TABLE", "promos"), ("STAFF_TABLE", "staff"), ("SHOP", "z-shopping")):
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(staff, "has_two_step", lambda _who: True)
    team = folk.staff_table(shop.resource)
    folk.works(team, "cleo", "catalogue"), folk.works(team, "grace", "orders"), folk.works(team, "paul", "accounts")
    shop.resource.create_table(
        TableName="promos", BillingMode="PAY_PER_REQUEST",
        KeySchema=[{"AttributeName": "shelf", "KeyType": "HASH"}, {"AttributeName": "id", "KeyType": "RANGE"}],
        AttributeDefinitions=[{"AttributeName": n, "AttributeType": "S"} for n in ("shelf", "id")],
    )
    return Promos(shop)


# The rules

@pytest.mark.parametrize("case", CASES["codes"], ids=lambda c: c["typed"] or "nothing")
def test_a_code_is_the_same_however_it_is_typed(case):
    assert promo_rules.clean(case["typed"]) == case["code"]


@pytest.mark.parametrize("case", CASES["worth"], ids=lambda c: c["why"])
def test_what_a_code_takes_off(case):
    assert promo_rules.worth(case, case["items"], case["delivery"]) == case["cents"]


@pytest.mark.parametrize("case", CASES["shares"])
def test_each_line_has_its_part(case):
    assert promo_rules.shares(case["totals"], case["off"]) == case["shares"]


@pytest.mark.parametrize("case", CASES["parts"], ids=lambda c: c["why"])
def test_what_goes_back_with_a_piece(case):
    assert promo_rules.part(case["off"], case["of"], case["gone"], case["back"]) == case["cents"]


@pytest.mark.parametrize("case", CASES["states"], ids=lambda c: c["why"])
def test_when_a_code_can_be_used(case):
    assert (promo_rules.state(case["promo"], case["today"]), promo_rules.over(case["promo"], case["today"])) == (case["state"], case.get("because"))


def test_days_are_those_of_the_shop():
    late = datetime(2026, 12, 31, 23, 30, tzinfo=UTC)
    assert (promo_rules.today("CM", late), promo_rules.today("FR", late), promo_rules.today("US", late)) == ("2027-01-01", "2027-01-01", "2026-12-31")


# What a shopper types

def test_a_shopper_is_told_what_a_code_gives_and_nothing_of_how_it_goes(on):
    on.make(value=10, atLeast=50, most=5, ends=day(3))
    assert on.type(" noël-10 ") == (200, {"promo": {"code": "NOEL10", "gives": "percent", "value": 10, "atLeast": 50, "who": "all", "ends": day(3)}})


def test_why_a_code_cannot_be_used(on):
    on.make("LATER", starts=day(2))
    on.make("GONE")
    on.staff("stop", code="GONE")
    on.table.update_item(Key={"shelf": "codes", "id": "LATER"}, UpdateExpression="SET x = :x", ExpressionAttributeValues={":x": 1})
    assert on.type("LATER")[1]["why"] == "early" and on.type("LATER")[1]["starts"] == day(2)
    assert on.type("GONE") == on.type("GONE") and on.type("GONE")[1]["why"] == "ended"
    for typed in ("NEVER", "x", None, 5):
        status, answer = on.type(typed)
        assert (status, answer["code"], answer["why"]) == (409, "promo", "unknown")


def test_a_plan_without_codes_takes_none(on, monkeypatch):
    on.make()
    monkeypatch.setattr(terms, "has", lambda _feature: False)
    assert on.type("NOEL10")[1]["why"] == "unknown"
    assert on.order()[1]["why"] == "unknown"
    assert on.staff("make", code="OTHER", gives="delivery", who="all")[0] == 400
    # What runs can still be stopped.
    assert on.staff("stop", code="NOEL10")[1]["promos"][0]["stopped"] is True


# Orders

def test_an_order_pays_less_and_counts_the_use(on):
    on.make()
    status, order = on.order(off=1100, lines=[line(quantity=2)])
    assert status == 201
    assert (order["itemsCents"], order["shippingCents"], order["totalCents"]) == (11000, 1500, 11400)
    assert order["promo"] == {"code": "NOEL10", "gives": "percent", "cents": 1100}
    assert order["items"][0]["unitPriceCents"] == 5500 and order["items"][0]["offCents"] == 1100
    assert order["payment"]["amount"] == "114"
    seen = on.see()
    assert (seen["used"], seen["off"], seen["sold"]) == (1, 11, 99)


def test_a_code_can_pay_for_delivery(on):
    on.make("LIVRE", gives="delivery")
    status, order = on.order("LIVRE", off=1500)
    assert status == 201 and (order["shippingCents"], order["totalCents"]) == (0, 5500)
    assert order["promo"] == {"code": "LIVRE", "gives": "delivery", "cents": 1500}
    assert "offCents" not in order["items"][0]
    assert (on.see("LIVRE")["off"], on.see("LIVRE")["sold"]) == (15, 55)


def test_free_delivery_is_reached_by_what_the_pieces_cost_without_the_code(on):
    on.shop.stock.put_item(Item={"id": "polo", "left": {"black|M": 9}})
    on.make()
    order = on.order(off=1700, lines=[line(quantity=3)], shippingCents=0)
    assert order[0] == 409  # Express is never free here: they are told, not charged.
    asked = body([line(quantity=3)], method="standard", promo="NOEL10", offCents=1700, payment={"method": "card"})
    result = orders.handler(event("POST", asked), None)
    assert json.loads(result["body"])["shippingCents"] == 0


def test_nobody_pays_something_else_than_they_saw(on):
    on.make()
    for shown in (500, 700, None):
        status, answer = on.order(off=shown)
        assert (status, answer["code"], answer["why"]) == (409, "promo", "changed")
        assert answer["promo"]["value"] == 10
    assert on.see()["used"] == 0 and on.shop.left() == 3


def test_a_bag_that_is_too_small_is_told_how_much_it_takes(on):
    on.make(atLeast=100)
    status, answer = on.order()
    assert (status, answer["why"], answer["promo"]["atLeast"]) == (409, "atLeast", 100)
    assert on.order(off=1100, lines=[line(quantity=2)])[0] == 201


def test_the_last_use_is_had_once(on, monkeypatch):
    on.make(most=1)
    read = promos._read

    def read_then_lose(*args):
        found = read(*args)
        monkeypatch.setattr(promos, "_read", read)
        assert on.order(sub="user-2")[0] == 201
        return found

    monkeypatch.setattr(promos, "_read", read_then_lose)
    status, answer = on.order()
    assert (status, answer["why"]) == (409, "used")
    assert on.see()["used"] == 1 and on.shop.left() == 2
    assert on.type("NOEL10")[1]["why"] == "used"


def test_a_change_at_the_same_moment_is_seen(on, monkeypatch):
    on.make()
    read = promos._read

    def read_then_change(*args):
        found = read(*args)
        monkeypatch.setattr(promos, "_read", read)
        on.staff("edit", code="NOEL10", rev=on.see()["rev"], gives="percent", value=5, who="all")
        return found

    monkeypatch.setattr(promos, "_read", read_then_change)
    assert on.order()[1]["why"] == "changed"


def test_once_for_each_person_by_account_and_phone(on):
    on.make(who="once")
    assert on.order(address=PHONE)[0] == 201
    assert on.order(address=PHONE)[1]["why"] == "once"
    assert on.order(address=ADDRESS)[1]["why"] == "once"  # The account.
    assert on.order(sub="user-2", address=PHONE)[1]["why"] == "once"  # The phone.
    assert on.order(sub="user-3")[0] == 201
    # Nobody's number can be read from what is kept.
    assert "+33612345678" not in json.dumps(on.table.scan()["Items"], default=str)


def test_twice_at_the_same_moment_is_once(on, monkeypatch):
    on.make(who="once")
    real, asked = promos._used, []

    def look(resource, code, person):
        found = real(resource, code, person)
        if not asked:
            asked.append(person)
            assert on.order()[0] == 201
        return found

    monkeypatch.setattr(promos, "_used", look)
    assert on.order()[1]["why"] == "once"
    assert on.see()["used"] == 1


def test_only_a_first_order(on):
    on.make(who="new")
    assert on.order(None, sub="user-1", address=PHONE)[0] == 201
    assert on.order(sub="user-1")[1]["why"] == "new"
    assert on.order(sub="user-2")[0] == 201
    # Someone who ordered without an account is known by their phone.
    assert on.shop.orders.scan()["Count"] == 2
    saved = on.shop.orders.scan()["Items"][0]
    on.shop.orders.put_item(Item=saved | {"userId": guest.customer_of("+33699999999"), "orderId": "20260101T000000-000000000001"})
    assert on.order(sub="user-3", address=ADDRESS | {"phone": "+33699999999"})[1]["why"] == "new"


def test_an_order_without_an_account_can_use_one(on):
    on.make(who="once")
    status, order = on.order(sub=None, address=PHONE)
    assert status == 201 and order["totalCents"] == 5500 + 1500 - 600
    assert on.order(sub=None, address=PHONE)[1]["why"] == "once"


def test_a_cancelled_order_gives_its_use_back(on):
    on.make(who="once", most=1)
    _, order = on.order()
    on.shop.later(order, 60)
    assert holds.handler({}, None)["cancelled"] == 1
    assert (on.see()["used"], on.see()["off"], on.see()["sold"]) == (0, 0, 0)
    assert on.shop.left() == 3
    assert on.order()[0] == 201


def test_staff_who_cancel_an_order_give_it_back_too(on):
    on.make()
    _, order = on.order(payment="cash")
    reason = next(r for r in admin.rules()["cancelReasons"] if order["status"] in r["when"] and not r.get("resell", True)) if any(
        order["status"] in r["when"] and not r.get("resell", True) for r in admin.rules()["cancelReasons"]) else next(r for r in admin.rules()["cancelReasons"] if order["status"] in r["when"])
    admin.cancel(on.shop.resource, on.shop.saved(order), {"reason": reason["id"]}, NOW)
    assert on.see()["used"] == 0
    assert on.shop.left() == (3 if reason.get("resell", True) else 2)


def test_pieces_come_back_for_what_was_paid_for_them(on):
    on.make(gives="amount", value=10)
    _, order = on.order(off=1000, lines=[line(quantity=3)])
    back = [{"productId": "polo", "color": "black", "size": "M", "quantity": 1, "reason": "too_big"}]
    first = return_rules.refund_of(order, back)
    assert first["cents"] == 5500 - 300
    order["returns"] = [{"status": "REQUESTED", "outcome": "refund", "items": back, "refund": first}]
    rest = return_rules.refund_of(order, [back[0] | {"quantity": 2}])
    assert first["cents"] + rest["cents"] == 3 * 5500 - 1000 + rest.get("delivery", 0) + (order["shippingCents"] if rest["cents"] > 11000 else 0)


# What the staff do

def test_who_may(on):
    assert on.staff(method="GET")[0] == 200
    for sub in ("grace", "paul", "nobody"):
        assert on.staff(method="GET", sub=sub)[0] == 403
        assert on.staff("make", sub=sub, code="NOEL10", gives="delivery", who="all")[0] == 403


@pytest.mark.parametrize("wrong", [
    {"code": "abc"}, {"code": "A B C"}, {"code": None}, {"gives": "half"}, {"gives": None}, {"who": "friends"},
    {"value": 0}, {"value": 91}, {"value": 10.5}, {"value": True}, {"value": None}, {"gives": "amount", "value": -5}, {"atLeast": 0}, {"atLeast": "50"},
    {"most": 0}, {"most": 100001}, {"ends": "tomorrow"}, {"ends": day(-1)}, {"starts": day(5), "ends": day(4)}, {"starts": "20261231"},
])
def test_codes_that_make_no_sense_are_refused(on, wrong):
    assert on.staff("make", **({"code": "NOEL10", "gives": "percent", "value": 10, "who": "all"} | wrong))[0] == 400
    assert on.table.scan()["Count"] == 0


def test_a_code_is_made_once(on):
    on.make()
    status, answer = on.staff("make", code="noel 10", gives="delivery", who="all")
    assert (status, answer["why"]) == (409, "taken")


def test_a_code_is_changed_by_someone_who_saw_it(on):
    first = on.make(atLeast=50, ends=day(3))
    given = {"code": "NOEL10", "gives": "percent", "value": 20, "who": "once"}
    assert on.staff("edit", rev="old", **given) == (409, {"error": "Someone changed this meanwhile.", "code": "changed"})
    status, _ = on.staff("edit", rev=first["rev"], **given)
    after = on.see()
    assert status == 200 and (after["value"], after["who"]) == (20, "once") and "atLeast" not in after and "ends" not in after
    assert after["rev"] != first["rev"] and [c["what"] for c in after["changes"]] == ["edit", "make"]
    assert after["changes"][0]["by"] == "Cleo" and "byId" not in after["changes"][0]
    # Nothing to change is no change.
    on.staff("edit", rev=after["rev"], **given)
    assert on.see() == after


def test_a_code_is_stopped_and_started_again(on):
    on.make()
    on.staff("stop", code="NOEL10")
    assert on.see()["stopped"] and on.order()[1]["why"] == "ended"
    on.staff("start", code="NOEL10")
    assert "stopped" not in on.see() and on.order()[0] == 201


def test_only_a_code_nobody_used_can_be_deleted(on):
    on.make(), on.make("TYPO")
    on.order()
    assert on.staff("delete", code="NOEL10")[0] == 409
    status, answer = on.staff("delete", code="TYPO")
    assert status == 200 and [p["code"] for p in answer["promos"]] == ["NOEL10"]


def test_a_shop_keeps_so_many(on, monkeypatch):
    monkeypatch.setitem(promo_rules.rules(), "codes", 1)
    on.make()
    assert on.staff("make", code="OTHER", gives="delivery", who="all")[1]["why"] == "many"
