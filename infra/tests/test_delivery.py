import json
from pathlib import Path

import pytest

import delivery
from common import BadRequest

WEB = Path(__file__).resolve().parents[2] / "web" / "src"
EXAMPLES = json.loads((WEB / "lib" / "delivery-areas.cases.json").read_text(encoding="utf-8"))
SHOPS = sorted(p.parent.name for p in (WEB / "shops").glob("*/shipping.json"))


@pytest.mark.parametrize("case", EXAMPLES["cases"], ids=lambda c: c["why"])
def test_prices_delivery_as_the_site_does(case):
    args = case["method"], case["address"], case["items"] * 100, EXAMPLES["rules"]
    if case["quote"] is None:
        with pytest.raises(BadRequest):
            delivery.quote(*args)
        return
    area, price, days = case["quote"]
    assert delivery.quote(*args) == {"area": area, "days": days, "cents": round(price * 100)}


@pytest.mark.parametrize("method", [None, 3, ["home"], "constructor"])
def test_refuses_a_method_that_is_not_one(method):
    with pytest.raises(BadRequest):
        delivery.quote(method, {"country": "JP", "city": "Osaka"}, 100, EXAMPLES["rules"])


@pytest.mark.parametrize("shop", SHOPS)
def test_every_shop_delivers_at_home(shop):
    folder = WEB / "shops" / shop
    rules = json.loads((folder / "shipping.json").read_text(encoding="utf-8"))
    home = json.loads((folder / "shop.json").read_text(encoding="utf-8"))["country"]
    assert delivery.find_area({"country": home, "city": "Anywhere"}, rules["areas"])
