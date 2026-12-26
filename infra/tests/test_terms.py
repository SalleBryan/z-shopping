"""What the platform settles with a shop, and that the shop follows it at once: against a simulated DynamoDB."""

import json

import pytest
from botocore.exceptions import ClientError

import common
import console
import settings
import stock
import terms
import updates
from common import BadRequest
from people import staff_table, works
from test_console import OTHER, SHOP, call as team, do, overview, room, sites  # noqa: F401  (fixtures too)
from test_orders import ADDRESS, event, line
from test_stock import shop  # noqa: F401  (a fixture)

SMS = {"channel": "sms", "phone": "+33612345678"}


# ---- On the platform's side ----

class Bus:
    def __init__(self):
        self.told, self.fails = [], False

    def put_events(self, Entries):  # noqa: N803 - as boto3 calls it
        if self.fails:
            raise ClientError({"Error": {"Code": "Throttling"}}, "PutEvents")
        self.told += Entries
        return {"FailedEntryCount": 0}


@pytest.fixture
def bus(room, sites, monkeypatch):  # noqa: F811
    bus, real = Bus(), console.boto3.client
    monkeypatch.setattr(console.boto3, "client", lambda name, **k: bus if name == "events" else real(name, **k))
    return bus


def one(body=None, sub="bryan", shop=OTHER):  # noqa: F811
    asked = event("POST" if body else "GET", body, sub=sub) | {"pathParameters": {"shop": shop}, "routeKey": f"{'POST' if body else 'GET'} /shops/{{shop}}"}
    result = console.handler(asked, None)
    return result["statusCode"], json.loads(result["body"])


def settle(what, sub="bryan", **more):
    rev = one()[1]["shop"]["rev"]
    return one({"do": what, "rev": rev} | more, sub)


def test_a_shop_starts_on_the_plan_it_was_set_up_with(bus):
    status, answer = one()
    assert status == 200 and answer["log"] == []
    assert (answer["shop"]["plan"], answer["shop"]["rev"]) == ("essential", "") and not {"suspended", "behind"} & set(answer["shop"])


def test_another_plan_and_who_gave_it(bus):
    status, answer = settle("plan", plan="pro")
    assert status == 200 and answer["told"] is True and answer["shop"]["plan"] == "pro"
    assert {k: answer["log"][0][k] for k in ("what", "plan", "planWas", "by", "platform")} == {"what": "plan", "plan": "pro", "planWas": "essential", "by": "Bryan", "platform": True}
    assert [(e["Source"], json.loads(e["Detail"])) for e in bus.told] == [(terms.SOURCE, {"shop": OTHER})]
    # It is the shop's plan everywhere, and no other shop's.
    assert overview()[1][OTHER]["plan"] == "pro" and overview()[1][SHOP]["plan"] == "prestige"


def test_closing_and_opening_again(bus):
    status, answer = settle("suspend", why="unpaid")
    assert status == 200 and answer["shop"]["suspended"]["why"] == "unpaid" and answer["log"][0]["what"] == "suspend"
    # Its team is told on every page, and the plan it had stays.
    works(console.boto3.resource("dynamodb").Table("staff"), "lina", "owner", shop=OTHER)
    [mine] = team("GET", sub="lina", shop=None)[1]["shops"]
    assert mine["suspended"]["why"] == "unpaid"
    assert settle("suspend", why="rules")[0] == 409
    status, answer = settle("reopen")
    assert status == 200 and "suspended" not in answer["shop"] and answer["shop"]["plan"] == "essential"
    assert [e["what"] for e in answer["log"]] == ["reopen", "suspend"]
    assert settle("reopen")[0] == 409


@pytest.mark.parametrize("body", [{"do": "plan"}, {"do": "plan", "plan": "gold"}, {"do": "plan", "plan": "essential"}, {"do": "plan", "plan": ["pro"]}, {"do": "suspend"}, {"do": "suspend", "why": "mood"}, {"do": "close"}, {"do": 3}, ["plan"]])
def test_terms_that_make_no_sense(bus, body):
    assert one(body)[0] == 400 and one()[1]["shop"]["rev"] == "" and not bus.told


def test_two_people_of_the_platform_do_not_undo_each_other(bus):
    settle("plan", plan="pro")
    assert one({"do": "plan", "plan": "prestige", "rev": ""})[0] == 409
    assert one({"do": "suspend", "why": "check", "rev": "old"})[0] == 409
    assert one()[1]["shop"]["plan"] == "pro"


def test_only_the_platform_settles_a_shops_terms(bus):
    works(console.boto3.resource("dynamodb").Table("staff"), "careless", "platform", shop="*")
    for sub, code in (("sam", "role"), ("grace", "role"), ("nobody", "role"), ("careless", "two-step")):
        for body in (None, {"do": "plan", "plan": "essential", "rev": ""}):
            status, answer = one(body, sub, SHOP)
            assert status == 403 and answer["code"] == code
    assert one(sub=None)[0] == 401 and one(shop="nowhere")[0] == 404
    assert not bus.told


def test_what_was_settled_is_kept_when_the_shop_cannot_be_told(bus):
    bus.fails = True
    answer = settle("plan", plan="pro")[1]
    assert answer["told"] is False and answer["shop"]["plan"] == "pro"
    bus.fails = False
    answer = one({"do": "tell"})[1]
    assert answer["told"] is True and len(answer["log"]) == 1


def test_whether_its_site_has_followed(bus, sites):  # noqa: F811
    sites[OTHER] = {"products": 3}
    settle("plan", plan="pro")
    # A site from before it said so is not called behind.
    assert "behind" not in one()[1]["shop"]
    sites[OTHER] = {"products": 3, "plan": "essential", "suspended": False}
    found = one()[1]["shop"]
    assert found["behind"] is True and found["plan"] == "pro"
    sites[OTHER]["plan"] = "pro"
    assert "behind" not in one()[1]["shop"]
    settle("suspend", why="asked")
    assert one()[1]["shop"]["behind"] is True
    sites[OTHER]["suspended"] = True
    assert "behind" not in one()[1]["shop"]


def test_the_platform_reads_only_its_own_part_of_the_log(bus):
    do("invite", name="Nadia", email="nadia@example.test", role="orders")
    do("support", days=3)
    assert [e["what"] for e in one(shop=SHOP)[1]["log"]] == ["support"]
    # The owner reads all of it.
    one({"do": "plan", "plan": "pro", "rev": ""}, shop=SHOP)
    assert [e["what"] for e in team("GET")[1]["log"]] == ["plan", "support", "invite"]


# ---- On the shop's side ----

@pytest.fixture
def settled(shop, monkeypatch):  # noqa: F811
    """The shop from test_stock, with terms the platform can change: settled(plan=..., suspended=...)."""
    staff_table(shop.resource)
    monkeypatch.setenv("TERMS_TABLE", "staff"), monkeypatch.setenv("SHOP", SHOP)

    def settle_it(**row):
        shop.resource.Table("staff").put_item(Item=terms.key(SHOP) | row)

    return settle_it


def closed():
    return {"since": "2026-12-25T10:00:00+00:00", "why": "unpaid"}


def test_without_a_record_a_shop_is_as_it_was_set_up(settled):
    assert terms.now() == {"plan": "prestige", "suspended": False} and terms.has("loyalty")
    terms.need_open()


@pytest.mark.parametrize(("plan", "has"), [("essential", set()), ("pro", {"autoMessages", "alerts", "promos", "summary", "warehouses"}), ("prestige", {"autoMessages", "alerts", "promos", "summary", "warehouses", "loyalty"}), ("gone", set())])
def test_what_each_plan_has(settled, plan, has):
    settled(plan=plan)
    assert {f for f in common.shared_rules("plans")["features"] if terms.has(f)} == has


def test_a_feature_given_on_its_own_stays(settled, monkeypatch):
    settled(plan="essential")
    monkeypatch.setitem(common.shop_settings(), "extras", ["warehouses"])
    assert terms.has("warehouses") and not terms.has("autoMessages")


def test_a_suspended_shop_takes_no_order_and_no_payment(shop, settled):  # noqa: F811
    status, waiting = shop.order()
    assert status == 201 and waiting["status"] == "PENDING_PAYMENT"
    _, paid = shop.order(payment="cash")
    settled(suspended=closed())
    status, answer = shop.order()
    assert (status, answer["code"]) == (409, "suspended")
    assert shop.pay(waiting)["code"] == "suspended"
    # What was ordered can still be looked at, also where its payment stands, and what is paid goes on.
    assert shop.pay(waiting, method="GET")["order"]["status"] == "PENDING_PAYMENT"
    assert shop.pay(paid)["order"]["status"] == "CONFIRMED"
    settled()
    assert shop.order()[0] == 201 and shop.pay(waiting)["url"]


def test_pages_that_are_open_are_told(shop, settled):  # noqa: F811
    asked = {"queryStringParameters": {"ids": "polo"}}
    assert "closed" not in json.loads(stock.handler(asked, None)["body"])
    settled(suspended=closed())
    assert json.loads(stock.handler(asked, None)["body"])["closed"] is True


def test_messages_stop_with_the_plan_and_the_order_goes_through(shop, settled, monkeypatch):  # noqa: F811
    monkeypatch.setenv("MESSAGE_CHANNELS", '{"sms":"ZSHOP"}')
    from test_orders import body

    import orders

    order = lambda: json.loads(orders.handler(event("POST", body([line(quantity=1)], payment={"method": "cash"}, updates=SMS), sub="user-1"), None)["body"])  # noqa: E731
    assert order()["updates"] == SMS
    settled(plan="essential")
    assert "updates" not in order()
    with pytest.raises(BadRequest):
        updates.check_updates(SMS, ADDRESS["country"])


def test_the_site_is_built_again_with_the_new_terms(settled, monkeypatch):
    reasons = []
    monkeypatch.setattr(settings, "start_update", lambda why: reasons.append(why) or True)
    assert settings.handler({"source": terms.SOURCE, "detail-type": "Terms changed", "detail": {"shop": SHOP}}, None) == {"started": True}
    assert len(reasons) == 1
    settled(plan="pro", suspended=closed())
    public = settings.handler(event("GET") | {"requestContext": {"http": {"path": "/settings", "method": "GET"}}}, None)
    answer = json.loads(public["body"])
    # The plan and that it is closed; never why.
    assert (answer["plan"], answer["suspended"]) == ("pro", True) and "unpaid" not in public["body"]
