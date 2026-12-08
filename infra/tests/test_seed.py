import json

from scripts.seed_products import CATALOGUE, to_item

TAXONOMY = CATALOGUE.with_name("taxonomy.json")
BRANDS = CATALOGUE.with_name("brands.json")


def test_catalogue_items_map_to_table_items_in_cents():
    catalogue = json.loads(CATALOGUE.read_text(encoding="utf-8"))
    assert catalogue, "web/src/data/products.json should not be empty"
    ids = [p["id"] for p in catalogue]
    assert len(ids) == len(set(ids)), "product ids must be unique"
    for product in catalogue:
        item = to_item(product)
        assert item["price_cents"] == product["price"] * 100
        assert item["sizes"] and item["colors"]
        assert item["subcategory"] == product["subcategory"]
        assert item["currency"] == "EUR"
        assert all("id" in c for c in item["colors"]), "colours are keyed by id"


def test_every_product_sits_in_a_real_subcategory():
    taxonomy = {c["id"]: {s["id"] for s in c["subcategories"]} for c in json.loads(TAXONOMY.read_text(encoding="utf-8"))}
    for product in json.loads(CATALOGUE.read_text(encoding="utf-8")):
        assert product["subcategory"] in taxonomy[product["category"]], product["id"]


def test_every_product_has_a_known_brand():
    brands = {b["id"] for b in json.loads(BRANDS.read_text(encoding="utf-8"))}
    for product in json.loads(CATALOGUE.read_text(encoding="utf-8")):
        assert product["brand"] in brands, product["id"]
