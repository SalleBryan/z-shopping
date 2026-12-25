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
