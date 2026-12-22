"""The order API must judge an address exactly as the site does, so both run the same examples."""

import json
from pathlib import Path

import pytest

import address
from common import BadRequest

CASES = json.loads((Path(__file__).resolve().parents[2] / "web/src/lib/address.cases.json").read_text(encoding="utf-8"))
FORMATS = address._formats()


@pytest.mark.parametrize("case", CASES["good"], ids=lambda c: c["name"])
def test_keeps(case):
    kept = address.check_address(case["address"], set())
    assert kept == case["clean"]
    assert address.check_address(kept, set()) == kept


@pytest.mark.parametrize("case", CASES["bad"], ids=lambda c: c["name"])
def test_refuses(case):
    with pytest.raises(BadRequest) as refusal:
        address.check_address(case["address"], set())
    assert any(f"'{field}'" in str(refusal.value) for field in case["problems"])


@pytest.mark.parametrize("country", sorted(FORMATS))
def test_every_country_can_be_delivered_to(country):
    rules = FORMATS[country]
    filled = {"name": "Test Person", "country": country}
    for field in rules["fields"]:
        key = field.removesuffix("?")
        filled[key] = {
            "postalCode": rules.get("postcode", {}).get("example", "12345"),
            "phone": rules.get("phone", {}).get("example", "+237671234567"),
        }.get(key, f"My {key}")
    kept = address.check_address(filled, {country})
    assert kept.keys() == filled.keys()
    assert kept["phone"].startswith("+" + rules.get("phone", {}).get("code", "237"))
    with pytest.raises(BadRequest, match="do not deliver"):
        address.check_address(filled, {"ZZ"})


@pytest.mark.parametrize(("typed", "country", "kept"), [
    ("011 15-2345-6789", "AR", "+5491123456789"),
    ("464-1234", "AG", "+12684641234"),
    ("237 671 23 45 67", "CM", "+237671234567"),
    ("671234567890123", "CM", None),
    ("+999 123 456 789", "CM", None),
])
def test_phone_numbers(typed, country, kept):
    assert address.parse_phone(typed, country) == kept
