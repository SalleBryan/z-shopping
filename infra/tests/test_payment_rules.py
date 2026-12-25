import json
from pathlib import Path

import pytest

import payment_rules
from common import BadRequest

WEB = Path(__file__).resolve().parents[2] / "web" / "src"
EXAMPLES = json.loads((WEB / "lib" / "payments.cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", EXAMPLES["cases"], ids=lambda c: c["why"])
def test_offers_the_same_ways_as_the_site(case):
    ways = payment_rules.ways_to_pay(
        EXAMPLES["methods"], payer=case["from"], receiver=case["to"], area=case["area"],
        cents=round(case["total"] * 100), currency=case["currency"],
    )
    assert [[w["method"], w["amount"], w["currency"]] for w in ways] == case["ways"]


def ways_with(first, case=None):
    return [m | ({"first": first} if m["id"] == "cash" else {}) for m in EXAMPLES["methods"] if m["id"] in (case or {}).get("with", [m["id"]])]


@pytest.mark.parametrize("case", EXAMPLES["firsts"], ids=lambda c: c["why"])
def test_asks_for_the_same_money_first_as_the_site(case):
    ways = payment_rules.ways_to_pay(
        ways_with(case["first"], case), payer=case["from"], receiver=case["to"], area="town",
        cents=round(case["total"] * 100), currency=case["currency"], delivery=case["delivery"] * 100,
    )
    cash = next((w for w in ways if w["method"] == "cash"), None)
    assert (cash is not None) == case.get("offered", True)
    if cash:
        first = cash.get("first", {"cents": 0, "ways": []})
        assert (first["cents"], cash["amount"]) == (case["cents"], case["amount"])
        assert [[w["method"], w["amount"], w["currency"]] for w in first["ways"]] == case.get("ways", [])


ORDER = {"receiver": "CM", "area": "town", "cents": 28500, "currency": "EUR", "delivery": 500}


def test_the_first_part_is_kept_with_how_it_is_paid():
    way = payment_rules.choose({"method": "cash", "first": {"method": "card", "cents": 500, "amount": "1"}}, ways_with("delivery"), **ORDER)
    assert way == {"method": "cash", "currency": "XAF", "amount": "183675", "first": {"method": "card", "provider": "stripe", "currency": "EUR", "amount": "5", "cents": 500}}
    # What was kept can be chosen again as it is, and paying more than is asked is no reason to refuse.
    assert payment_rules.choose(way, ways_with("delivery"), **ORDER) == way
    assert payment_rules.choose({"method": "cash", "first": {"method": "card", "cents": 9900}}, ways_with("delivery"), **ORDER) == way


@pytest.mark.parametrize("first", [None, "card", {}, {"method": "card"}, {"method": "card", "cents": 499}, {"method": "card", "cents": True}, {"method": "cash", "cents": 500}, {"method": "card", "cents": "500"}])
def test_nobody_pays_first_what_they_were_not_shown(first):
    with pytest.raises(BadRequest):
        payment_rules.choose({"method": "cash", "first": first}, ways_with("delivery"), **ORDER)


def test_a_page_from_before_the_shop_asked_for_it_still_works_for_a_while():
    choice = {"method": "cash"}
    assert "first" not in payment_rules.choose_from(choice, [ways_with("delivery"), EXAMPLES["methods"]], **ORDER)
    # And one that shows it when the shop just stopped asking pays nothing first.
    assert "first" not in payment_rules.choose({"method": "cash", "first": {"method": "card", "cents": 500}}, EXAMPLES["methods"], **ORDER)


@pytest.mark.parametrize("case", EXAMPLES["guests"], ids=lambda c: c["why"])
def test_lets_guests_pay_as_the_site_does(case):
    left = payment_rules.for_guests([m for m in EXAMPLES["methods"] if m["id"] in case["from"]], case.get("rule"))
    assert (left and [m["id"] for m in left]) == case["left"]


@pytest.mark.parametrize("choice", [None, "card", {}, {"method": "gold"}, {"method": "cash"}, {"method": ["card"]}, {"method": "card", "country": 5}])
def test_refuses_a_way_that_is_not_on_offer(choice):
    with pytest.raises(BadRequest):
        payment_rules.choose(choice, EXAMPLES["methods"], receiver="FR", area="home", cents=1000, currency="EUR")


def test_what_the_shopper_sends_never_sets_the_amount():
    way = payment_rules.choose(
        {"method": "card", "amount": "1", "currency": "XAF"}, EXAMPLES["methods"], receiver="FR", area="home", cents=1000, currency="EUR"
    )
    assert way == {"method": "card", "provider": "stripe", "currency": "EUR", "amount": "10"}
