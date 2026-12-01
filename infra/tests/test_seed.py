import json

from scripts.seed_products import CATALOGUE, to_item


def test_catalogue_items_map_to_table_items_in_cents():
    catalogue = json.loads(CATALOGUE.read_text(encoding="utf-8"))
    assert catalogue, "web/src/data/products.json should not be empty"
    ids = [p["id"] for p in catalogue]
    assert len(ids) == len(set(ids)), "product ids must be unique"
    for product in catalogue:
        item = to_item(product)
        assert item["price_cents"] == product["price"] * 100
        assert item["sizes"] and item["colors"]
