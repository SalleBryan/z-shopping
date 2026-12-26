"""New products, and new texts and photos, against a simulated DynamoDB and S3."""

import json
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

import catalogue
import orders
import photos
import pieces
import products
import staff as people
from people import settings_table, staff_table, works
from scripts.seed_products import load
from stock import OutOfStock
from test_orders import RULES, body as order_body, event, line

FILE = "../../assets/products/clothing/polo-1.webp"
BLACK = {"id": "black", "label": {"en": "Black", "fr": "Noir"}, "hex": "#1c1b1a"}
POLO = {
    "id": "polo", "name": "Polo", "brand": "lacoste", "category": "clothing", "subcategory": "t-shirts-polos", "price": 55,
    "description": {"en": "A polo in cotton pique.", "fr": "Un polo en piqué de coton."}, "colors": [BLACK], "sizes": ["M"], "images": [{"src": FILE, "alt": {"en": "A polo", "fr": "Un polo"}}],
}
CAP = POLO | {"id": "cap", "name": "Cap", "category": "headwear", "subcategory": "caps", "sizes": ["one-size"]}
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 200


@pytest.fixture
def shop(monkeypatch):
    with mock_aws():
        resource = boto3.resource("dynamodb")
        for name, value in (("PRODUCTS_TABLE", "products"), ("STOCK_TABLE", "stock"), ("STAFF_TABLE", "staff"), ("SETTINGS_TABLE", "settings"), ("PHOTOS_BUCKET", "photos"), ("SHOP", "z-shopping")):
            monkeypatch.setenv(name, value)
        monkeypatch.delenv("AMPLIFY_APP", raising=False)
        monkeypatch.setattr(people, "has_two_step", lambda _who: True)
        monkeypatch.setattr(products, "_table", None)
        photos._client.cache_clear()
        team = staff_table(resource)
        works(team, "sam", "manager"), works(team, "cleo", "catalogue"), works(team, "grace", "orders")
        settings_table(resource)
        for name in ("products", "stock"):
            resource.create_table(
                TableName=name, BillingMode="PAY_PER_REQUEST", KeySchema=[{"AttributeName": "id", "KeyType": "HASH"}], AttributeDefinitions=[{"AttributeName": "id", "AttributeType": "S"}],
            )
        boto3.client("s3").create_bucket(Bucket="photos", CreateBucketConfiguration={"LocationConstraint": boto3.session.Session().region_name})
        load(resource.Table("products"), [POLO, CAP], "EUR")
        yield resource


def call(method, body=None, sub="cleo", product=None):
    asked = event(method, body, sub=sub) | ({"pathParameters": {"id": product}} if product else {})
    result = catalogue.handler(asked, None)
    return result["statusCode"], json.loads(result["body"])


def do(what, sub="cleo", **more):
    return call("POST", {"do": what} | more, sub=sub)


def built():
    asked = {"requestContext": {"http": {"method": "GET", "path": "/catalogue"}}}
    return json.loads(catalogue.handler(asked, None)["body"])


def listed(product):
    return next((p for p in call("GET")[1]["products"] if p["id"] == product), None)


def editing(product="polo"):
    return call("GET", product=product)[1]["piece"]


def photo(data=WEBP, kind="image/webp"):
    sent = do("photo", type=kind)[1]
    boto3.client("s3").put_object(Bucket="photos", Key=f"photos/{sent['photo']}", Body=data, ContentType=kind)
    return sent["photo"]


def full(**changes):
    return {
        "name": {"en": "Linen Shirt", "fr": "Chemise en lin"}, "description": {"en": "Light linen, loosely woven.", "fr": "Un lin léger au tissage souple."}, "brand": "zara", "category": "clothing",
        "subcategory": "shirts", "colors": [BLACK], "sizes": ["S", "M"], "images": [{"photo": photo(), "color": "black"}], "tag": "new",
    } | changes


def drafted(content, **more):
    status, answer = do("draft", content=content, **more)
    assert status == 200, answer
    return answer["piece"]


def test_a_draft_is_only_for_the_staff(shop):
    live = editing()["live"]
    piece = drafted(live | {"name": {"en": "Pique polo", "fr": "Polo piqué"}}, id="polo")
    assert piece["live"]["name"] == {"en": "Polo", "fr": "Polo"} and piece["draft"]["content"]["name"]["fr"] == "Polo piqué" and piece["draft"]["by"] == "Cleo"
    assert listed("polo")["draft"]["by"] == "Cleo" and "card" not in listed("polo")
    assert built() == {"products": [], "photos": {}}
    assert shop.Table("products").get_item(Key={"id": "polo"})["Item"]["name"] == "Polo"


def test_publishing_changes_the_product_and_keeps_how_it_was(shop):
    piece = drafted(editing()["live"] | {"name": {"en": "Pique polo", "fr": "Polo piqué"}, "sizes": ["M", "L"]}, id="polo")
    status, answer = do("publish", id="polo", rev=piece["draft"]["rev"])
    assert status == 200 and "draft" not in answer["piece"] and answer["started"] is False
    [made] = built()["products"]
    assert (made["id"], made["edition"], made["price"], made["name"]["en"], made["sizes"]) == ("polo", 1, 55, "Pique polo", ["M", "L"]) and "tag" not in made
    row = listed("polo")
    assert row["edition"] == 1 and row["card"]["name"]["fr"] == "Polo piqué" and row["card"]["image"]["src"] == FILE
    assert {k: row["changes"][0][k] for k in ("what", "fields", "edition", "by")} == {"what": "edit", "fields": ["name", "sizes"], "edition": 1, "by": "Cleo"}
    # And back to how it was.
    back = do("restore", id="polo", edition=0)[1]["piece"]
    assert back["draft"]["content"]["name"]["en"] == "Polo" and back["draft"]["content"]["sizes"] == ["M"]
    assert do("publish", id="polo", rev=back["draft"]["rev"])[0] == 200 and built()["products"][0]["edition"] == 2
    assert do("restore", id="polo", edition=7)[0] == 400


CASES = json.loads((Path(__file__).resolve().parents[2] / "web/src/lib/measures.cases.json").read_text(encoding="utf-8"))["cases"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_measurements_are_checked_as_the_site_checks_them(shop, case):
    given = full(images=[]) | {k: case[k] for k in ("category", "subcategory", "sizes", "measures")}
    status, answer = do("draft", content=given)
    if case.get("refused"):
        assert status == 400 and "millimetres" in answer["error"]
    else:
        assert status == 200 and answer["piece"]["draft"]["content"].get("measures") == case.get("kept")


def test_measurements_are_published_and_taken_out_again(shop):
    own = {"M": {"chest": 540, "length": 720}}
    live = editing()["live"]
    assert "measures" not in live
    piece = drafted(live | {"measures": own}, id="polo")
    assert do("publish", id="polo", rev=piece["draft"]["rev"])[0] == 200
    assert built()["products"][0]["measures"] == own and listed("polo")["changes"][0]["fields"] == ["measures"]
    piece = drafted(live, id="polo")
    assert do("publish", id="polo", rev=piece["draft"]["rev"])[0] == 200
    assert "measures" not in built()["products"][0] and "measures" not in shop.Table("products").get_item(Key={"id": "polo"})["Item"]
    for wrong in ([], {"M": 540}, {"M": {"chest": True}}, {"M": {"chest": "540"}}):
        assert do("draft", id="polo", content=live | {"measures": wrong})[0] == 400


def test_the_shops_own_file_can_have_measurements(shop):
    table, own = shop.Table("products"), {"M": {"chest": 540}}
    load(table, [POLO | {"measures": own}], "EUR")
    assert editing()["live"]["measures"] == own
    # Loaded again without them, once staff set a price.
    assert do("price", id="polo", price=60, was=55)[0] == 200
    load(table, [POLO], "EUR")
    assert "measures" not in editing()["live"] and listed("polo")["price"] == 60


def test_a_price_set_meanwhile_stays(shop):
    piece = drafted(editing()["live"] | {"sizes": ["L"]}, id="polo")
    assert do("price", id="polo", price=60, was=55)[0] == 200
    assert do("publish", id="polo", rev=piece["draft"]["rev"])[0] == 200
    assert listed("polo")["price"] == 60 and [c["what"] for c in listed("polo")["changes"]] == ["edit", "price"]


def test_a_draft_that_says_the_same_as_the_shop_goes_away(shop):
    live = editing()["live"]
    piece = drafted(live | {"sizes": ["L"]}, id="polo")
    assert "draft" not in drafted(live, id="polo", rev=piece["draft"]["rev"]) and "draft" not in listed("polo")


def test_two_people_do_not_overwrite_each_other(shop):
    live = editing()["live"]
    mine = drafted(live | {"sizes": ["L"]}, id="polo")
    assert do("draft", sub="sam", id="polo", content=live | {"sizes": ["S"]})[0] == 409  # They had not seen the draft.
    theirs = do("draft", sub="sam", id="polo", rev=mine["draft"]["rev"], content=live | {"sizes": ["S"]})[1]["piece"]
    assert do("publish", id="polo", rev=mine["draft"]["rev"])[0] == 409
    assert do("publish", id="polo", rev=theirs["draft"]["rev"])[0] == 200
    assert do("draft", id="polo", rev=theirs["draft"]["rev"], content=live)[0] == 409  # Published meanwhile.


def test_a_text_that_says_nothing_is_not_published(shop):
    for short in ({"name": {"en": "Linen Shirt", "fr": "Li"}}, {"description": {"en": "Light.", "fr": "Un lin léger au tissage souple."}}):
        piece = drafted(full(**short), price=45)
        assert do("publish", id=piece["id"], rev=piece["draft"]["rev"])[0] == 400


def test_a_new_product_is_sold_once_it_is_published(shop):
    piece = drafted({"name": {"en": "Linen Shirt", "fr": ""}})
    row = listed(piece["id"])
    assert row["draft"]["new"] and row["card"]["name"]["en"] == "Linen Shirt" and row["price"] == 0
    assert do("publish", id=piece["id"], rev=piece["draft"]["rev"])[0] == 400  # Much is still missing.
    with pytest.raises(Exception, match="Unknown product"):
        orders.build_order(order_body([line(productId=piece["id"], size="M", color="black", quantity=1)]), orders._lookup_products, [RULES])
    piece = drafted(full(), id=piece["id"], rev=piece["draft"]["rev"], price=45)
    answer = do("publish", id=piece["id"], rev=piece["draft"]["rev"])[1]
    assert answer["product"]["id"] == "linen-shirt" and answer["product"]["price"] == 45 and answer["product"]["priced"]
    assert listed(piece["id"]) is None and [c["what"] for c in answer["product"]["changes"]] == ["add"]
    order = orders.build_order(order_body([line(productId="linen-shirt", size="M", color="black", quantity=2)]), orders._lookup_products, [RULES])
    assert order["itemsCents"] == 9000 and order["currency"] == "EUR"
    out = built()
    assert out["products"][0]["tag"] == "new" and list(out["photos"]) == [out["products"][0]["images"][0]["photo"]]
    assert "X-Amz-Signature" in next(iter(out["photos"].values()))


def test_two_products_of_one_name_get_their_own_address(shop):
    for _ in range(2):
        piece = drafted(full(), price=45)
        assert do("publish", id=piece["id"], rev=piece["draft"]["rev"])[0] == 200
    ids = [p["id"] for p in call("GET")[1]["products"] if p["id"].startswith("linen-shirt")]
    assert len(set(ids)) == 2


@pytest.mark.parametrize(("name", "address"), [("Été à Kribi", "ete-a-kribi"), ("New- in", "product-new-in"), ("帽子", "product")])
def test_the_address_comes_from_the_name(shop, name, address):
    assert pieces._address({"en": name, "fr": name}) == address


def test_discarding(shop):
    drafted(editing()["live"] | {"sizes": ["L"]}, id="polo")
    assert "draft" not in do("discard", id="polo")[1]["piece"]
    new = drafted({"name": {"en": "Never", "fr": "Jamais"}})
    assert do("discard", id=new["id"]) == (200, {}) and listed(new["id"]) is None
    assert call("GET", product=new["id"])[0] == 404


@pytest.mark.parametrize("changes", [
    {"brand": "nobody"}, {"category": "cars"}, {"subcategory": "boots"}, {"sizes": ["M", "M"]}, {"sizes": ["<b>"]}, {"sizes": "M"}, {"name": {"en": "x" * 81}}, {"name": {"en": 5}},
    {"colors": [BLACK, BLACK]}, {"colors": [BLACK | {"hex": "red"}]}, {"colors": [BLACK | {"label": {"en": "Black"}}]}, {"colors": ["black"]}, {"colors": 5}, {"brand": ["zara"]}, {"images": [{"src": [FILE]}]}, {"images": ["x"]},
    {"images": [{"src": "../../../../.env"}]}, {"images": [{"photo": "../x"}]}, {"images": [{"photo": "0" * 32}] * 11}, {"tag": "sale"}, {"price_cents": 1}, {"hidden": True},
])
def test_what_a_product_cannot_be(shop, changes):
    assert do("draft", id="polo", content=editing()["live"] | changes)[0] == 400 and "draft" not in listed("polo")


@pytest.mark.parametrize("body", [{"do": "draft"}, {"do": "draft", "id": "../x", "content": {}}, {"do": "publish"}, {"do": "restore", "id": "polo", "edition": True}, {"do": "photo", "type": "image/svg+xml"}, {"do": "photo"}, {"do": "draft", "content": {}, "price": -1}])
def test_what_cannot_be_done(shop, body):
    assert call("POST", body)[0] == 400


def test_what_is_not_a_photo_is_not_published(shop):
    for image in (photo(b"<script>" + b" " * 200), "0" * 32):
        piece = drafted(full(images=[{"photo": image}]), price=45)
        assert do("publish", id=piece["id"], rev=piece["draft"]["rev"])[0] == 400
    sent = do("photo", type="image/jpeg")[1]
    assert sent["upload"]["fields"]["Content-Type"] == "image/jpeg" and sent["upload"]["fields"]["key"] == f"photos/{sent['photo']}"


def test_a_photo_loses_a_colour_the_product_no_longer_has(shop):
    navy = {"id": "navy", "label": {"en": "Navy", "fr": "Marine"}, "hex": "#1F2A44"}
    piece = drafted(full(colors=[navy]), price=45)
    assert "color" not in piece["draft"]["content"]["images"][0] and piece["draft"]["content"]["colors"][0]["hex"] == "#1f2a44"


def test_a_size_taken_away_reads_as_sold_out_on_a_page_from_before(shop):
    piece = drafted(editing()["live"] | {"sizes": ["L"]}, id="polo")
    do("publish", id="polo", rev=piece["draft"]["rev"])
    with pytest.raises(OutOfStock) as refused:
        orders.build_order(order_body([line(productId="polo", size="M", color="black", quantity=1)]), orders._lookup_products, [RULES])
    assert refused.value.levels == {"polo": {"black|M": 0}}


def test_a_department_is_never_left_empty(shop):
    piece = drafted(editing("cap")["live"] | {"category": "bags", "subcategory": "totes"}, id="cap")
    assert do("publish", id="cap", rev=piece["draft"]["rev"])[0] == 400


def test_loading_the_catalogue_again_keeps_what_was_published(shop):
    piece = drafted(editing()["live"] | {"name": {"en": "Mine", "fr": "Le mien"}}, id="polo")
    do("publish", id="polo", rev=piece["draft"]["rev"])
    assert load(shop.Table("products"), [POLO, CAP], "EUR") == 1
    assert editing()["live"]["name"]["en"] == "Mine"


def test_who_may(shop):
    assert do("photo", sub="grace", type="image/webp")[0] == do("draft", sub="grace", content={})[0] == call("GET", sub="grace", product="polo")[0] == 403
    assert do("draft", sub="sam", content={})[0] == 200
