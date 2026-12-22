import json

import pytest

from scripts.seed_products import SHOPS, read, to_item

TAXONOMY = SHOPS.parent / "data" / "taxonomy.json"
SHOP_IDS = sorted(p.name for p in SHOPS.iterdir())


@pytest.mark.parametrize("shop", SHOP_IDS)
def test_catalogue_items_map_to_table_items_in_cents(shop):
    catalogue = read(shop, "products.json")
    currency = read(shop, "shop.json")["currency"]
    assert catalogue, "products.json should not be empty"
    ids = [p["id"] for p in catalogue]
    assert len(ids) == len(set(ids)), "product ids must be unique"
    for product in catalogue:
        item = to_item(product, currency)
        assert item["price_cents"] == product["price"] * 100
        assert item["sizes"] and item["colors"]
        assert item["subcategory"] == product["subcategory"]
        assert item["currency"] == currency
        assert all("id" in c for c in item["colors"]), "colours are keyed by id"


@pytest.mark.parametrize("shop", SHOP_IDS)
def test_every_product_sits_in_a_real_subcategory(shop):
    taxonomy = {c["id"]: {s["id"] for s in c["subcategories"]} for c in json.loads(TAXONOMY.read_text(encoding="utf-8"))}
    for product in read(shop, "products.json"):
        assert product["subcategory"] in taxonomy[product["category"]], product["id"]


@pytest.mark.parametrize("shop", SHOP_IDS)
def test_every_product_has_a_known_brand(shop):
    brands = {b["id"] for b in read(shop, "brands.json")}
    for product in read(shop, "products.json"):
        assert product["brand"] in brands, product["id"]
