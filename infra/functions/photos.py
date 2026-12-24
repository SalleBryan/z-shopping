"""The photos staff send, for their products (pieces.py) and for the shop's pages (settings.py).

They wait in a private bucket. Nobody sees one without an address signed for it,
and the site's build copies those that are published into the site.
"""

from __future__ import annotations

import os
import re
import secrets
from collections.abc import Iterable
from functools import cache
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from common import BadRequest, shared_rules

PHOTO = re.compile(r"^[0-9a-f]{32}$")
# How a JPEG and a WebP file begin.
STARTS = {"image/jpeg": re.compile(rb"^\xff\xd8\xff"), "image/webp": re.compile(rb"^RIFF....WEBP", re.S)}
URL_SECONDS = 3600


@cache
def _client(region: str | None) -> Any:
    return boto3.client("s3", region_name=region, config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}))


def _s3() -> Any:
    return _client(os.environ.get("AWS_REGION"))


def urls(photos: Iterable[str]) -> dict[str, str]:
    """Where to see each one, for an hour."""
    return {
        p: _s3().generate_presigned_url("get_object", Params={"Bucket": os.environ["PHOTOS_BUCKET"], "Key": f"photos/{p}"}, ExpiresIn=URL_SECONDS)
        for p in dict.fromkeys(photos)
    }


def new(kind: Any) -> dict[str, Any]:
    """An address that takes one photo of that kind, within the limits."""
    if kind not in STARTS:
        raise BadRequest(f"Send one of {', '.join(STARTS)}.")
    photo = secrets.token_hex(16)
    upload = _s3().generate_presigned_post(
        os.environ["PHOTOS_BUCKET"], f"photos/{photo}", Fields={"Content-Type": kind},
        Conditions=[{"Content-Type": kind}, ["content-length-range", 100, shared_rules("catalogue")["photoBytes"]]], ExpiresIn=600,
    )
    return {"photo": photo, "upload": upload, "url": urls([photo])[photo]}


def check(photos: Iterable[str]) -> None:
    """That each one arrived, and is a photo: the site's build stops at a file it cannot read."""
    for photo in dict.fromkeys(photos):
        try:
            found = _s3().get_object(Bucket=os.environ["PHOTOS_BUCKET"], Key=f"photos/{photo}", Range="bytes=0-15")
        except ClientError as exc:
            raise BadRequest("One of the photos did not arrive.") from exc
        start = STARTS.get(found["ContentType"])
        if start is None or not start.match(found["Body"].read()):
            raise BadRequest("One of the files is not a photo.")
