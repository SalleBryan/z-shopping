"""What a product is: its name, texts, photos, colours and sizes, for catalogue.py.

A change is first a draft that only the staff see. Publishing puts it on the
product's row of the Products table, in a new edition, and has the site built
again: the build asks for GET /catalogue and lays it over the shop's files
(web/published.mjs). A product that was never published is only a draft, so it
cannot be ordered.

In the Settings table:
  doc "product",       id <product>     the draft; `rev` is new at each change
  doc "product#<id>",  id "e#<number>"  the product as it was in an earlier edition

Photos are sent straight to a private bucket, to an address signed for one file.
"""

from __future__ import annotations

import os
import re
import secrets
import unicodedata
from datetime import datetime
from functools import cache
from typing import Any

import boto3
from boto3.dynamodb.conditions import Attr, Key
from botocore.config import Config
from botocore.exceptions import ClientError

import staff
from common import BadRequest, shared_rules, shop_file, shop_settings

SLUG = re.compile(r"^[a-z0-9-]{1,80}$")
PHOTO = re.compile(r"^[0-9a-f]{32}$")
HEX = re.compile(r"^#[0-9a-f]{6}$")
SIZE = re.compile(r"^[A-Za-z0-9-]{1,16}$")
DRAFTS = "product"
# The start of the id of a product nobody has published yet; it gets one from its name then.
NEW = "new-"
FIELDS = ("name", "description", "brand", "category", "subcategory", "colors", "sizes", "images", "tag")
# How a JPEG and a WebP file begin.
STARTS = {"image/jpeg": re.compile(rb"^\xff\xd8\xff"), "image/webp": re.compile(rb"^RIFF....WEBP", re.S)}
URL_SECONDS = 3600


class Changed(Exception):
    """Someone else changed it meanwhile."""


def rules() -> dict[str, Any]:
    return shared_rules("catalogue")


def languages() -> list[str]:
    return [locale["id"] for locale in shop_settings()["locales"]]


def plain(value: Any) -> Any:
    """Without DynamoDB's own numbers."""
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [plain(v) for v in value]
    return int(value) if hasattr(value, "to_integral_value") else value


# ---- Checking it ----

def _words(value: Any, most: int, lines: bool = False) -> dict[str, str]:
    """A text in each language of the shop; one that is not written yet is empty."""
    given = value if isinstance(value, dict) else dict.fromkeys(languages(), value)
    out = {}
    for language in languages():
        text = given.get(language, "")
        if not isinstance(text, str):
            raise BadRequest("Send texts as text.")
        text = "\n".join(" ".join(x.split()) for x in text.strip().splitlines()) if lines else " ".join(text.split())
        if len(text) > most:
            raise BadRequest(f"One of the texts is longer than {most}.")
        out[language] = text
    return out


def _list(value: Any, most: int) -> list[Any]:
    if not isinstance(value, list) or len(value) > most:
        raise BadRequest(f"Send a list of at most {most}.")
    return value


def _like(pattern: re.Pattern[str], value: Any) -> bool:
    return isinstance(value, str) and pattern.match(value.lower() if pattern is HEX else value) is not None


def _one_of(value: Any, ids: list[str]) -> str:
    if value and value not in ids:
        raise BadRequest(f"There is no '{value}' in this shop.")
    return value or ""


def tidy(given: Any, known: set[str]) -> dict[str, Any]:
    """A product as it is kept in a draft, where parts may still be missing. `known` are the photos in the shop's files it may show."""
    if not isinstance(given, dict) or not set(given) <= set(FIELDS):
        raise BadRequest("Send the 'content' of a product.")
    limits = rules()
    departments = {c["id"]: [s["id"] for s in c["subcategories"]] for c in shared_rules("taxonomy")}
    category = _one_of(given.get("category"), list(departments))
    colors, seen = [], set()
    for color in _list(given.get("colors", []), limits["colorsMost"]):
        if not isinstance(color, dict):
            raise BadRequest("Send colours as a list of objects.")
        label = _words(color.get("label"), limits["colorName"])
        if not all(label.values()) or not _like(SLUG, color.get("id")) or not _like(HEX, color.get("hex")) or color["id"] in seen:
            raise BadRequest("Each colour needs an id of its own, a name in every language and a colour like #a1b2c3.")
        seen.add(color["id"])
        colors.append({"id": color["id"], "label": label, "hex": color["hex"].lower()})
    sizes = _list(given.get("sizes", []), limits["sizesMost"])
    if not all(_like(SIZE, s) for s in sizes) or len(set(sizes)) != len(sizes):
        raise BadRequest("Send each size once.")
    images = []
    for image in _list(given.get("images", []), limits["photosMost"]):
        if not isinstance(image, dict):
            raise BadRequest("Send photos as a list of objects.")
        if _like(PHOTO, image.get("photo")):
            kept = {"photo": image["photo"]}
        elif isinstance(image.get("src"), str) and image["src"] in known:
            kept = {"src": image["src"]}
        else:
            raise BadRequest("One of the photos is not known.")
        # Without one, the build describes it by the product's name and colour.
        if all((alt := _words(image.get("alt", ""), limits["photoText"])).values()):
            kept["alt"] = alt
        if isinstance(image.get("color"), str) and image["color"] in seen:
            kept["color"] = image["color"]
        images.append(kept)
    return {
        "name": _words(given.get("name", ""), limits["name"]),
        "description": _words(given.get("description", ""), limits["description"], lines=True),
        "brand": _one_of(given.get("brand"), [b["id"] for b in shop_file("brands")]),
        "category": category,
        "subcategory": _one_of(given.get("subcategory"), departments.get(category, [])),
        "colors": colors, "sizes": sizes, "images": images,
        "tag": _one_of(given.get("tag"), limits["tags"]),
    }


def missing(content: dict[str, Any], price: int | None = None, new: bool = False) -> list[str]:
    """What it cannot be published without."""
    lacks = [f for f in ("name", "description") if any(len(text) < rules()[f"{f}Least"] for text in content[f].values())]
    lacks += [f for f in ("brand", "category", "subcategory", "colors", "sizes", "images") if not content[f]]
    return lacks + (["price"] if new and not price else [])


def content_of(row: dict[str, Any]) -> dict[str, Any]:
    """What a row of the Products table says, in the shape a draft has."""
    row = plain(row)
    return {
        "name": _spread(row.get("name")), "description": _spread(row.get("description")),
        **{f: row.get(f) or "" for f in ("brand", "category", "subcategory", "tag")},
        "colors": [c | {"label": _spread(c.get("label")), "hex": c.get("hex", "").lower()} for c in row.get("colors", [])],
        "sizes": row.get("sizes", []),
        "images": [i | ({"alt": _spread(i["alt"])} if "alt" in i else {}) for i in row.get("images", [])],
    }


def _spread(value: Any) -> dict[str, str]:
    return {language: (value.get(language, "") if isinstance(value, dict) else value or "") for language in languages()}


# ---- Photos ----

@cache
def _bucket_client(region: str | None) -> Any:
    return boto3.client("s3", region_name=region, config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}))


def _s3() -> Any:
    return _bucket_client(os.environ.get("AWS_REGION"))


def photo_urls(images: list[dict[str, Any]]) -> dict[str, str]:
    """Where to see each photo that was sent, for an hour."""
    return {
        p: _s3().generate_presigned_url("get_object", Params={"Bucket": os.environ["PHOTOS_BUCKET"], "Key": f"photos/{p}"}, ExpiresIn=URL_SECONDS)
        for p in dict.fromkeys(i["photo"] for i in images if "photo" in i)
    }


def new_photo(kind: Any) -> dict[str, Any]:
    """An address that takes one photo of that kind, within the limits."""
    if kind not in STARTS:
        raise BadRequest(f"Send one of {', '.join(STARTS)}.")
    photo = secrets.token_hex(16)
    upload = _s3().generate_presigned_post(
        os.environ["PHOTOS_BUCKET"], f"photos/{photo}", Fields={"Content-Type": kind},
        Conditions=[{"Content-Type": kind}, ["content-length-range", 100, rules()["photoBytes"]]], ExpiresIn=600,
    )
    return {"photo": photo, "upload": upload, "url": photo_urls([{"photo": photo}])[photo]}


def _check_photos(images: list[dict[str, Any]]) -> None:
    """That each one arrived, and is a photo: the site's build stops at a file it cannot read."""
    for photo in photo_urls(images):
        try:
            found = _s3().get_object(Bucket=os.environ["PHOTOS_BUCKET"], Key=f"photos/{photo}", Range="bytes=0-15")
        except ClientError as exc:
            raise BadRequest("One of the photos did not arrive.") from exc
        start = STARTS.get(found["ContentType"])
        if start is None or not start.match(found["Body"].read()):
            raise BadRequest("One of the files is not a photo.")


# ---- Drafts and editions ----

def _products() -> Any:
    return boto3.resource("dynamodb").Table(os.environ["PRODUCTS_TABLE"])


def _drafts() -> Any:
    return boto3.resource("dynamodb").Table(os.environ["SETTINGS_TABLE"])


def row_of(product: str) -> dict[str, Any] | None:
    return _products().get_item(Key={"id": product}, ConsistentRead=True).get("Item")


def _get(doc: str, name: str) -> dict[str, Any] | None:
    item = _drafts().get_item(Key={"doc": doc, "id": name}, ConsistentRead=True).get("Item")
    return plain(item) if item else None


def drafts() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    asked: dict[str, Any] = {"KeyConditionExpression": Key("doc").eq(DRAFTS), "ConsistentRead": True}
    while True:
        page = _drafts().query(**asked)
        rows += page["Items"]
        if "LastEvaluatedKey" not in page:
            return plain(rows)
        asked["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def card(content: dict[str, Any]) -> dict[str, Any]:
    """What a list shows of it, in place of what the page was built with."""
    return {k: content[k] for k in ("name", "brand", "category", "subcategory")} | ({"image": content["images"][0]} if content["images"] else {})


def draft_note(draft: dict[str, Any]) -> dict[str, Any]:
    return {k: draft[k] for k in ("at", "by")}


def unpublished(draft: dict[str, Any]) -> dict[str, Any]:
    """A product that is only a draft, as the list has the others."""
    return {"id": draft["id"], "price": draft.get("price", 0), "changes": [], "card": card(draft["content"]), "draft": draft_note(draft) | {"new": True}}


def piece(product: str) -> dict[str, Any] | None:
    """Everything the editor needs; None when there is no such product."""
    row, draft = row_of(product), _get(DRAFTS, product)
    if row is None and draft is None:
        return None
    live = content_of(row) if row else None
    images = [*(live["images"] if live else []), *(draft["content"]["images"] if draft else [])]
    return {
        "id": product, **({"live": live} if live else {}),
        **({"draft": {k: draft[k] for k in ("content", "price", "rev", "at", "by") if k in draft}} if draft else {}),
        "photos": photo_urls(images),
    }


def _sources(*contents: dict[str, Any] | None) -> set[str]:
    return {i["src"] for c in contents if c for i in c["images"] if "src" in i}


def _keep(product: str, content: dict[str, Any], price: int | None, before: dict[str, Any] | None, who: staff.Member, now: datetime) -> None:
    _write(before, Item={
        "doc": DRAFTS, "id": product, "content": content, **({"price": price} if price else {}),
        "rev": secrets.token_hex(6), "at": now.isoformat(), "by": who.name, "byId": who.id,
    })


def _write(before: dict[str, Any] | None, **what: Any) -> None:
    same = Attr("rev").eq(before["rev"]) if before else Attr("rev").not_exists()
    try:
        (_drafts().put_item if "Item" in what else _drafts().delete_item)(**what, ConditionExpression=same)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise Changed from exc
        raise


def save(who: staff.Member, body: dict[str, Any], now: datetime) -> str:
    """Keeps a product in its draft; without an id, the draft of a new one."""
    product = body.get("id")
    if product is None:
        if len([d for d in drafts() if d["id"].startswith(NEW)]) >= rules()["draftsMost"]:
            raise BadRequest("There are too many products that are not published. Finish or discard some.")
        product, row, draft = NEW + secrets.token_hex(5), None, None
    else:
        row, draft = row_of(product), _get(DRAFTS, product)
        if row is None and draft is None:
            raise Changed  # It was discarded, or published under its own name.
    if (draft or {}).get("rev") != body.get("rev"):
        raise Changed  # They were not looking at the draft as it is.
    live = content_of(row) if row else None
    content, price = tidy(body.get("content"), _sources(live, draft and draft["content"])), None
    if row is None and (price := body.get("price")) is not None:
        if isinstance(price, bool) or not isinstance(price, int) or not 1 <= price <= rules()["maxPrice"]:
            raise BadRequest(f"Send the price as a whole number from 1 to {rules()['maxPrice']}.")
    if content != live:
        _keep(product, content, price, draft, who, now)
    elif draft:
        _write(draft, Key={"doc": DRAFTS, "id": product})  # Back to how it is in the shop.
    return product


def discard(_who: staff.Member, body: dict[str, Any], _now: datetime) -> str:
    draft = _get(DRAFTS, body["id"])
    if draft:
        _write(draft, Key={"doc": DRAFTS, "id": body["id"]})
    return body["id"]


def restore(who: staff.Member, body: dict[str, Any], now: datetime) -> str:
    """Puts an earlier edition in the draft, to be looked at and published like any other change."""
    edition = body.get("edition")
    if isinstance(edition, bool) or not isinstance(edition, int) or edition < 0:
        raise BadRequest("Send an 'edition'.")
    row, old = row_of(body["id"]), _get(f"{DRAFTS}#{body['id']}", f"e#{edition:06d}")
    if row is None or old is None:
        raise BadRequest("There is no such edition.")
    draft = _get(DRAFTS, body["id"])
    if old["content"] != content_of(row):
        _keep(body["id"], old["content"], None, draft, who, now)
    elif draft:
        _write(draft, Key={"doc": DRAFTS, "id": body["id"]})
    return body["id"]


def _address(name: dict[str, str]) -> str:
    """The part of the product's address in the shop, from its name in the shop's first language."""
    bare = unicodedata.normalize("NFKD", name[languages()[0]]).encode("ascii", "ignore").decode().lower()
    slug = re.sub(r"[^a-z0-9]+", "-", bare).strip("-")[:60].strip("-") or "product"
    # "new-..." is for drafts.
    slug = f"product-{slug}" if slug.startswith(NEW) else slug
    return slug if row_of(slug) is None else f"{slug}-{secrets.token_hex(2)}"


def _last_of_its_department(product: str, category: str) -> bool:
    page = _products().scan(ProjectionExpression="id, category")
    rows = page["Items"]
    while "LastEvaluatedKey" in page:
        page = _products().scan(ProjectionExpression="id, category", ExclusiveStartKey=page["LastEvaluatedKey"])
        rows += page["Items"]
    return not any(r["category"] == category and r["id"] != product for r in rows)


def publish(who: staff.Member, body: dict[str, Any], now: datetime) -> str:
    row, draft = row_of(body["id"]), _get(DRAFTS, body["id"])
    if draft is None or draft["rev"] != body.get("rev"):
        raise Changed  # Only what they saw is published.
    content, price = draft["content"], draft.get("price")
    if lacks := missing(content, price, new=row is None):
        raise BadRequest(f"It still needs: {', '.join(lacks)}.")
    _check_photos(content["images"])
    kept = {k: v for k, v in content.items() if v != ""}
    names = {"products": os.environ["PRODUCTS_TABLE"], "drafts": os.environ["SETTINGS_TABLE"]}
    entry = {"at": now.isoformat(), "by": who.name, "byId": who.id}
    steps: list[dict[str, Any]] = [{"Delete": {
        "TableName": names["drafts"], "Key": {"doc": DRAFTS, "id": body["id"]}, "ConditionExpression": "rev = :rev", "ExpressionAttributeValues": {":rev": draft["rev"]},
    }}]
    if row is None:
        product = _address(content["name"])
        steps.append({"Put": {
            "TableName": names["products"], "ConditionExpression": "attribute_not_exists(id)",
            "Item": kept | {
                "id": product, "price_cents": price * 100, "currency": shop_settings()["currency"], "priced": True,
                "edition": 1, "rev": secrets.token_hex(6), "changes": [entry | {"what": "add", "now": price * 100}],
            },
        }})
    else:
        product, live, edition = body["id"], content_of(row), int(row.get("edition", 0))
        # The home page's own picks and the menu count on each department having something in it.
        if live["category"] != content["category"] and _last_of_its_department(product, live["category"]):
            raise BadRequest("It is the only product of its department.")
        line = entry | {"what": "edit", "edition": edition + 1, "fields": [f for f in FIELDS if content[f] != live[f]]}
        sets = kept | {"edition": edition + 1, "rev": secrets.token_hex(6), "changes": [line, *row.get("changes", [])][: rules()["historySize"]]}
        steps.append({"Update": {
            "TableName": names["products"], "Key": {"id": product},
            "UpdateExpression": "SET " + ", ".join(f"#{k} = :{k}" for k in sets) + ("" if "tag" in sets else " REMOVE #tag"),
            "ConditionExpression": "#rev = :before" if "rev" in row else "attribute_exists(id) AND attribute_not_exists(#rev)",
            "ExpressionAttributeNames": {f"#{k}": k for k in {*sets, "tag"}},
            "ExpressionAttributeValues": {f":{k}": v for k, v in sets.items()} | ({":before": row["rev"]} if "rev" in row else {}),
        }})
        steps.append({"Put": {"TableName": names["drafts"], "Item": {"doc": f"{DRAFTS}#{product}", "id": f"e#{edition:06d}", "content": live, "until": now.isoformat()}}})
    try:
        boto3.resource("dynamodb").meta.client.transact_write_items(TransactItems=steps)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            raise Changed from exc
        raise
    return product


ACTIONS = {"draft": save, "discard": discard, "restore": restore, "publish": publish}


def published(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """The products that are no longer as the shop's files say, for the build of the site."""
    changed = [r for r in rows if r.get("edition")]
    contents = [content_of(r) for r in changed]
    return {
        "products": [
            {k: v for k, v in c.items() if v != ""} | {"id": r["id"], "edition": plain(r["edition"]), "price": plain(r["price_cents"]) // 100}
            for r, c in zip(changed, contents, strict=True)
        ],
        "photos": photo_urls([i for c in contents for i in c["images"]]),
    }
