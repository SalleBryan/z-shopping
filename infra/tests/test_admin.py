"""The shop's own side of its orders, against a simulated DynamoDB so its conditions and indexes are the real ones."""

import json
from datetime import UTC, datetime, timedelta

import pytest

import admin
import handover
import returns
import staff as people
from conftest import DATA
from people import staff_table, works
from test_handover import ask
from test_orders import event, line, lookup
from test_stock import shop  # noqa: F401  (a fixture)

CASES = json.loads((DATA.parent / "lib" / "admin.cases.json").read_text(encoding="utf-8"))
MINE = "user-1"


def staff(method, body=None, order=None, sub="sam", **asked):
    call = event(method, body, sub=sub, order_id=order and order["orderId"])
    result = admin.handler(call | {"queryStringParameters": asked or None}, None)
    return result["statusCode"], json.loads(result["body"])


def do(order, what, sub="sam", **more):
    return staff("POST", {"customer": order["userId"], "do": what} | more, order, sub=sub)


def numbers(answer):
    return [o["orderId"] for o in answer["orders"]]


def put(shop, status, **more):  # noqa: F811
    """An order of one polo, at a step it reached a while ago."""
    order = shop.saved(shop.order([line(quantity=1)], payment=more.pop("by", "card"))[1])
    order.pop("hold", None), order.pop("holdUntil", None)
    way = {"PAID": ["PENDING_PAYMENT", "PAID"], "CONFIRMED": ["PENDING_PAYMENT", "CONFIRMED"], "PENDING_PAYMENT": ["PENDING_PAYMENT"]}.get(status, ["PENDING_PAYMENT", "PAID", status])
    order |= {"status": status, "history": [{"status": s, "at": f"2026-12-0{i + 1}T10:00:00+00:00"} for i, s in enumerate(way)]} | more
    shop.orders.put_item(Item=order)
    return order


@pytest.fixture(autouse=True)
def room(shop, monkeypatch):  # noqa: F811
    monkeypatch.setattr(returns, "_lookup", lambda _resource, ids: lookup(ids))
    # Several orders of one customer in a test are not what is tested here.
    monkeypatch.setattr("orders._unpaid", lambda *_: 0)
    shop.stock.put_item(Item={"id": "polo", "left": {"black|M": 90, "black|S": 1}})
    monkeypatch.setenv("STAFF_TABLE", "staff"), monkeypatch.setenv("SHOP", "z-shopping")
    monkeypatch.setattr(people, "has_two_step", lambda who: who != "careless")
    shop.staff = staff_table(shop.resource)
    works(shop.staff, "sam", "manager"), works(shop.staff, "grace", "orders"), works(shop.staff, "paul", "accounts"), works(shop.staff, "careless", "owner")
    works(shop.staff, "aicha", "owner", shop="maison-sanaga"), works(shop.staff, "bryan", "platform", shop="*")


# ---- Who gets in ----

@pytest.mark.parametrize(("sub", "code"), [("user-1", "staff"), ("person#sam", "staff"), ("aicha", "staff"), ("careless", "two-step"), ("bryan", "role")])
def test_nobody_else_gets_in(shop, sub, code):  # noqa: F811
    order = put(shop, "PAID")
    for status, answer in (staff("GET", sub=sub, view="send"), staff("GET", order=order, sub=sub), do(order, "pack", sub=sub)):
        assert (status, answer["code"]) == (403, code)
    assert shop.saved(order)["status"] == "PAID"


def test_someone_removed_is_out_at_once(shop):  # noqa: F811
    assert staff("GET", view="send")[0] == 200
    shop.staff.delete_item(Key={"shop": "z-shopping", "id": "person#sam"})
    assert staff("GET", view="send")[0] == 403


def test_support_looks_only_while_an_owner_lets_it(shop):  # noqa: F811
    order, now = put(shop, "PAID"), datetime.now(UTC)
    until = lambda days: shop.staff.put_item(Item={"shop": "z-shopping", "id": "support", "until": (now + timedelta(days=days)).isoformat()})  # noqa: E731
    until(1)
    assert staff("GET", sub="bryan", view="send")[0] == 200
    assert do(order, "pack", sub="bryan")[0] == 403
    until(-1)
    assert staff("GET", sub="bryan", view="send")[0] == 403


def test_each_role_stays_within_its_own(shop):  # noqa: F811
    paid, cash = put(shop, "PAID"), put(shop, "CONFIRMED", by="cash")
    assert staff("GET", sub="paul", view="send")[0] == 200 and do(paid, "pack", sub="paul")[0] == 403
    assert do(paid, "cancel", sub="grace", reason="asked", refunded=True)[0] == 403
    assert do(paid, "pack", sub="grace")[0] == 200 and do(cash, "cancel", sub="grace", reason="asked")[0] == 200
    works(shop.staff, "grace", "orders", extra=["orders.refund"])
    assert do(paid, "cancel", sub="grace", reason="asked", refunded=True)[0] == 200


def test_who_did_what_is_kept_where_the_customer_never_sees_it(shop):  # noqa: F811
    order = put(shop, "PAID")
    do(order, "pack", sub="grace"), do(order, "send", by="courier")
    did = staff("GET", order=order, sub="paul")[1]["done"]
    assert [(d["do"], d["by"]) for d in did] == [("pack", "Grace"), ("send", "Sam")]
    saved = shop.saved(order)
    assert [d["at"] for d in did] == [h["at"] for h in saved["history"][-2:]] and "Grace" not in json.dumps(saved, default=str)
    assert do(order | {"userId": f"done#{order['orderId']}"}, "pack")[0] == 404


# ---- The lists ----

def test_each_order_is_in_one_list(shop):  # noqa: F811
    made = {s: put(shop, s)["orderId"] for s in ("PAID", "PACKED", "SHIPPED", "PENDING_PAYMENT", "DELIVERED", "CANCELLED")}
    assert set(numbers(staff("GET", view="send")[1])) == {made["PAID"], made["PACKED"]}
    assert numbers(staff("GET", view="way")[1]) == [made["SHIPPED"]]
    assert numbers(staff("GET", view="unpaid")[1]) == [made["PENDING_PAYMENT"]]
    assert set(numbers(staff("GET", view="done")[1])) == {made["DELIVERED"], made["CANCELLED"]}
    status, answer = staff("GET", view="returns")
    assert (status, answer["orders"]) == (200, [])
    assert answer["counts"] == {"send": 2, "way": 1, "returns": 0, "unpaid": 1}


def test_a_list_goes_on_where_it_stopped(shop, monkeypatch):  # noqa: F811
    monkeypatch.setitem(admin.rules(), "pageSize", 2)
    made = [put(shop, s, createdAt=f"2026-12-0{i + 1}T10:00:00+00:00")["orderId"] for i, s in enumerate(["PAID", "PACKED", "CONFIRMED", "PAID", "PACKED"])]
    seen, after = [], None
    while True:
        _, page = staff("GET", view="send", **({"after": after} if after else {}))
        assert len(page["orders"]) <= 2 and ("counts" in page) == (after is None)
        seen += numbers(page)
        after = page.get("next")
        if not after:
            break
    assert seen == made  # The longest wait first, whatever its status.


def test_finished_orders_come_newest_first(shop):  # noqa: F811
    old, new = put(shop, "DELIVERED", createdAt="2026-12-01T10:00:00+00:00"), put(shop, "CANCELLED", createdAt="2026-12-05T10:00:00+00:00")
    assert numbers(staff("GET", view="done")[1]) == [new["orderId"], old["orderId"]]


def test_payments_and_couriers_links_are_never_listed(shop):  # noqa: F811
    order = put(shop, "PACKED")
    do(order, "send", by="courier")
    shop.orders.put_item(Item={"userId": "payment#stripe#1", "orderId": order["orderId"], "customer": MINE})
    assert numbers(staff("GET", view="way")[1]) == [order["orderId"]]
    assert do(order | {"userId": "payment#stripe#1"}, "deliver")[0] == 404
    assert staff("GET", q=order["orderId"].split("-")[1][:8])[1]["orders"][0]["userId"] == MINE


@pytest.mark.parametrize("asked", [{}, {"view": "all"}, {"view": "send", "after": "x" * 41}, {"q": ""}, {"q": "  "}, {"q": "x" * 81}])
def test_a_list_that_does_not_exist(shop, asked):  # noqa: F811
    assert staff("GET", **asked)[0] == 400


# ---- Search ----

@pytest.mark.parametrize("case", CASES["searches"], ids=[c["why"] for c in CASES["searches"]])
def test_what_a_search_means(case):
    assert admin.matches(CASES["order"], case["asked"]) is case["found"]


def test_search_looks_through_every_list(shop):  # noqa: F811
    made = [put(shop, s)["orderId"] for s in ("PAID", "SHIPPED", "DELIVERED")]
    _, answer = staff("GET", q="camille")
    assert set(numbers(answer)) == set(made) and answer["cut"] is False


def test_search_says_when_it_did_not_look_at_everything(shop, monkeypatch):  # noqa: F811
    monkeypatch.setitem(admin.rules(), "searchDepth", 1)
    put(shop, "PAID"), put(shop, "PAID")
    _, answer = staff("GET", q="camille")
    assert len(answer["orders"]) == 1 and answer["cut"] is True


# ---- Packing and sending ----

def test_an_order_goes_step_by_step(shop):  # noqa: F811
    order = put(shop, "PAID")
    status, answer = do(order, "pack")
    assert (status, answer["order"]["status"]) == (200, "PACKED")
    assert [h["status"] for h in shop.saved(order)["history"]] == ["PENDING_PAYMENT", "PAID", "PACKED"]
    # A second person with the same order open changes nothing.
    assert do(order, "pack")[1]["code"] == "changed"


def test_packed_by_mistake_can_be_taken_back(shop):  # noqa: F811
    for before in ("PAID", "CONFIRMED"):
        order = put(shop, before)
        was = shop.saved(order)
        assert do(order, "unpack")[1]["code"] == "changed"
        do(order, "pack")
        status, answer = do(order, "unpack", sub="grace")
        assert (status, answer["order"]["status"]) == (200, before) and shop.saved(order)["history"] == was["history"]
        # Who did both is kept, and it can be packed again.
        assert [d["do"] for d in staff("GET", order=order)[1]["done"]] == ["pack", "unpack"]
        assert do(order, "pack")[1]["order"]["status"] == "PACKED"
        do(order, "send", by="courier")
        assert do(order, "unpack")[1]["code"] == "changed"


def test_an_unpaid_order_cannot_be_moved_on(shop):  # noqa: F811
    order = put(shop, "PENDING_PAYMENT")
    for call in ({"what": "pack"}, {"what": "send", "by": "courier"}, {"what": "send", "by": "carrier", "carrier": "DHL"}, {"what": "deliver"}):
        assert do(order, **call)[0] == 409
    assert shop.saved(order)["status"] == "PENDING_PAYMENT"


def test_the_courier_gets_a_link_and_the_shop_never_sees_the_code(shop):  # noqa: F811
    order = put(shop, "PACKED")
    status, answer = do(order, "send", by="courier")
    code = shop.saved(order)["handover"]["code"]
    assert status == 200 and handover.TOKEN.match(answer["courier"])
    assert "code" not in answer["order"]["handover"] and code not in json.dumps(answer["order"]["handover"])
    for listed in (staff("GET", view="way")[1], staff("GET", q="camille")[1]):
        assert "code" not in listed["orders"][0]["handover"]
    assert ask(answer["courier"], code=code)[1]["status"] == "DELIVERED"


def test_a_new_courier_ends_the_first_ones_link(shop):  # noqa: F811
    order = put(shop, "PACKED")
    first, second = (do(order, "send", by="courier")[1]["courier"] for _ in range(2))
    assert (ask(first)[0], ask(second)[0]) == (404, 200)
    assert [h["status"] for h in shop.saved(order)["history"]].count("SHIPPED") == 1


def test_a_carrier_has_a_number_that_can_be_put_right(shop):  # noqa: F811
    order = put(shop, "PACKED")
    _, answer = do(order, "send", by="carrier", carrier="  La   Poste ", number="6A123", url="https://www.laposte.fr/suivi?code=6A123")
    assert answer["order"]["tracking"] == {"carrier": "La Poste", "number": "6A123", "url": "https://www.laposte.fr/suivi?code=6A123"}
    _, answer = do(order, "send", by="carrier", carrier="La Poste", number="6A124")
    assert answer["order"]["tracking"] == {"carrier": "La Poste", "number": "6A124"}
    assert [h["status"] for h in answer["order"]["history"]].count("SHIPPED") == 1
    assert do(order, "send", by="courier")[0] == 409


@pytest.mark.parametrize("more", [
    {}, {"by": "drone"}, {"by": "carrier"}, {"by": "carrier", "carrier": "x"}, {"by": "carrier", "carrier": ["DHL"]}, {"by": "carrier", "carrier": "<b>DHL</b>"},
    {"by": "carrier", "carrier": "DHL", "number": "a;b"}, {"by": "carrier", "carrier": "DHL", "url": "http://dhl.example"},
    {"by": "carrier", "carrier": "DHL", "url": "javascript:alert(1)"}, {"by": "carrier", "carrier": "DHL", "url": 'https://dhl.example/"onclick='},
])
def test_a_carrier_that_makes_no_sense(shop, more):  # noqa: F811
    order = put(shop, "PACKED")
    assert do(order, "send", **more)[0] == 400
    assert shop.saved(order)["status"] == "PACKED"


# ---- Arrived ----

def test_the_shops_own_word_is_marked_as_such(shop):  # noqa: F811
    order = put(shop, "PACKED")
    do(order, "send", by="courier")
    _, answer = do(order, "deliver")
    assert answer["order"]["status"] == "DELIVERED" and answer["order"]["handover"]["by"] == "shop"
    assert "code" not in shop.saved(order)["handover"]


def test_cash_is_marked_as_taken_when_it_arrives(shop):  # noqa: F811
    order = put(shop, "CONFIRMED", by="cash")
    do(order, "send", by="carrier", carrier="Buca Voyages")
    _, answer = do(order, "deliver")
    assert answer["order"]["payment"]["paidAt"] == answer["order"]["history"][-1]["at"]
    online = put(shop, "SHIPPED", payment={"method": "card", "provider": "stripe", "currency": "EUR", "amount": "61"})
    assert "paidAt" not in do(online, "deliver")[1]["order"]["payment"]


# ---- Cancelling ----

def test_a_refused_parcel_goes_back_on_sale(shop):  # noqa: F811
    order = put(shop, "CONFIRMED", by="cash")
    do(order, "send", by="courier")
    before = shop.left()
    status, answer = do(order, "cancel", reason="refused")
    assert (status, answer["order"]["status"], answer["order"]["cancelledBecause"]) == (200, "CANCELLED", "refused")
    assert shop.left() == before + 1 and "handover" not in shop.saved(order) and "refundedAt" not in answer["order"]
    # Once only.
    assert do(order, "cancel", reason="asked")[0] == 409 and shop.left() == before + 1


def test_a_missing_piece_does_not(shop):  # noqa: F811
    order = put(shop, "PACKED", by="cash", history=[{"status": "CONFIRMED", "at": "2026-12-01T10:00:00+00:00"}])
    before = shop.left()
    assert do(order, "cancel", reason="stock")[0] == 200
    assert shop.left() == before


def test_a_paid_order_needs_its_money_given_back_first(shop):  # noqa: F811
    order = put(shop, "PAID")
    for wrong in ({}, {"refunded": False}, {"refunded": "yes"}, {"refunded": 1}):
        assert do(order, "cancel", reason="asked", **wrong)[0] == 400
    assert shop.saved(order)["status"] == "PAID"
    assert "refundedAt" in do(order, "cancel", reason="asked", refunded=True)[1]["order"]


def with_deposit(shop, status):  # noqa: F811
    """An order whose customer paid delivery first and gives the courier the rest."""
    order = put(shop, "CONFIRMED", by="cash")
    order["payment"]["first"] = {"method": "card", "provider": "stripe", "currency": "EUR", "amount": "5", "cents": 500}
    order["status"] = status
    shop.orders.put_item(Item=order)
    return order


@pytest.mark.parametrize(("status", "reason"), [("CONFIRMED", "asked"), ("PACKED", "unreachable"), ("PACKED", "stock"), ("SHIPPED", "asked")])
def test_what_was_paid_first_goes_back(shop, status, reason):  # noqa: F811
    # Before the parcel leaves, and where the law lets a customer change their mind and gives delivery back.
    order = with_deposit(shop, status)
    for wrong in ({}, {"refunded": False}):
        assert do(order, "cancel", reason=reason, **wrong)[0] == 400
    answer = do(order, "cancel", reason=reason, refunded=True)[1]["order"]
    assert "refundedAt" in answer and "depositKept" not in answer


def test_what_was_paid_first_may_pay_for_a_trip_made_for_nothing(shop):  # noqa: F811
    order = with_deposit(shop, "SHIPPED")
    # The shop has to say which.
    assert do(order, "cancel", reason="refused")[0] == 400
    answer = do(order, "cancel", reason="refused", refunded=False)[1]["order"]
    assert answer["depositKept"] is True and "refundedAt" not in answer
    # It can still go back later, once.
    status, answer = do(order, "refund")
    assert status == 200 and "refundedAt" in answer["order"] and "depositKept" not in answer["order"]
    assert do(order, "refund")[0] == 409


def test_where_no_law_gives_delivery_back(shop, monkeypatch):  # noqa: F811
    monkeypatch.setattr(admin, "terms", lambda _country, _now: {"delivery": False})
    order = with_deposit(shop, "SHIPPED")
    assert do(order, "cancel", reason="asked", refunded=False)[1]["order"]["depositKept"] is True
    # Only a part paid first can be kept, never the price of the pieces.
    assert do(put(shop, "PAID") | {"status": "SHIPPED"}, "cancel", reason="asked", refunded=False)[0] == 400


def test_only_who_confirms_refunds_decides_about_it(shop):  # noqa: F811
    works(shop.staff, "grace", "orders")
    order = with_deposit(shop, "SHIPPED")
    assert do(order, "cancel", sub="grace", reason="refused", refunded=False)[0] == 403
    do(order, "cancel", reason="refused", refunded=False)
    assert do(order, "refund", sub="grace")[0] == 403


def test_an_order_being_paid_is_left_alone(shop):  # noqa: F811
    order = shop.saved(shop.order()[1])
    assert "holdUntil" in order and do(order, "cancel", reason="asked")[0] == 409
    tried = put(shop, "PENDING_PAYMENT", payment={"method": "card", "attempts": [{"id": "1", "state": "failed"}]})
    assert do(tried, "cancel", reason="asked")[0] == 409
    assert do(put(shop, "PENDING_PAYMENT"), "cancel", reason="asked")[0] == 200


@pytest.mark.parametrize(("status", "reason", "code"), [("PAID", "refused", 409), ("DELIVERED", "asked", 409), ("PAID", "bored", 400), ("PAID", None, 400), ("PAID", ["asked"], 400)])
def test_a_reason_must_fit(shop, status, reason, code):  # noqa: F811
    assert do(put(shop, status), "cancel", reason=reason, refunded=True)[0] == code


# ---- Returns ----

@pytest.fixture
def back(shop):  # noqa: F811
    """An arrived order whose customer asked for the money of its polo."""
    order = put(shop, "DELIVERED")
    order["history"][-1]["at"] = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    shop.orders.put_item(Item=order)
    result = returns.handler(event("POST", {"outcome": "refund", "items": [{"productId": "polo", "color": "black", "size": "M", "quantity": 1, "reason": "too_big"}]}, sub=MINE, order_id=order["orderId"]), None)
    assert result["statusCode"] == 201
    return order


def test_a_return_waits_in_its_list_until_it_is_settled(shop, back):  # noqa: F811
    assert numbers(staff("GET", view="returns")[1]) == [back["orderId"]]
    before = shop.left()
    for status, note in (("ACCEPTED", "Bring it to the shop."), ("RECEIVED", ""), ("REFUNDED", "")):
        assert staff("GET", view="returns")[1]["counts"]["returns"] == 1
        code, answer = do(back, "return", status=status, note=note, **{"return": "1"})
        assert code == 200 and answer["order"]["returns"][0]["status"] == status
    after = staff("GET", view="returns")[1]
    assert after["orders"] == [] and after["counts"]["returns"] == 0
    assert shop.left() == before + 1 and "returnsOpen" not in shop.saved(back)


def test_damaged_pieces_can_be_kept_out(shop, back):  # noqa: F811
    before = shop.left()
    do(back, "return", status="ACCEPTED", note="Bring it.", **{"return": "1"}), do(back, "return", status="RECEIVED", **{"return": "1"})
    assert do(back, "return", status="REFUNDED", resell=False, **{"return": "1"})[0] == 200
    assert shop.left() == before


@pytest.mark.parametrize(("more", "code"), [
    ({"status": "ACCEPTED"}, 400), ({"status": "REFUSED", "note": "  "}, 400), ({"status": "RECEIVED", "note": 5}, 400), ({"note": "x"}, 400),
    ({"status": "ACCEPTED", "note": "x" * 301}, 400), ({"status": "CANCELLED"}, 409), ({"status": "REFUNDED"}, 409), ({"status": "RECEIVED", "return": "9"}, 409),
])
def test_a_return_step_that_cannot_be(back, more, code):
    assert do(back, "return", **({"return": "1"} | more))[0] == code


def test_a_return_called_off_leaves_the_list(shop, back):  # noqa: F811
    returns.handler(event("POST", {"cancel": "1"}, sub=MINE, order_id=back["orderId"]), None)
    assert staff("GET", view="returns")[1]["orders"] == []


# ---- Requests ----

@pytest.mark.parametrize("body", [[], {}, {"do": "pack"}, {"do": ["pack"], "customer": MINE}, {"do": "repay", "customer": MINE}, {"do": "pack", "customer": 5}])
def test_what_makes_no_sense_is_refused(shop, body):  # noqa: F811
    order = put(shop, "PAID")
    assert staff("POST", body, order)[0] == 400
    assert shop.saved(order)["status"] == "PAID"


def test_an_order_that_is_not_there(shop):  # noqa: F811
    order = put(shop, "PAID")
    assert do(order | {"userId": "someone-else"}, "pack")[0] == 404
    assert do(order | {"userId": ""}, "pack")[0] == 404
    assert do(order | {"orderId": "link"}, "pack")[0] == 404


def test_every_order_status_is_in_exactly_one_list():
    statuses = [s["id"] for s in json.loads((DATA / "order-statuses.json").read_text(encoding="utf-8"))]
    assert sorted(s for v in admin.rules()["views"] for s in v["statuses"]) == sorted(statuses)
