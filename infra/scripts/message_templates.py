"""Print the WhatsApp templates Meta has to approve before a shop can send messages by itself.

Usage (from the repo root):
    pnpm message:templates -- [--shop maison-sanaga]

One JSON object a line, each the body of a request to
https://graph.facebook.com/<version>/<WhatsApp Business account id>/message_templates
or to copy into WhatsApp Manager by hand.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from scripts.message import rules_for
from scripts.seed_products import DEFAULT_SHOP, SHOPS

from message_channels import placeholders, template_name  # noqa: E402  (scripts.message put functions/ on the path)
from message_rules import events, template, values  # noqa: E402
from common import shop_settings  # noqa: E402


def templates() -> list[dict[str, Any]]:
    out = []
    for event in events():
        for locale in shop_settings()["locales"]:
            text, names = placeholders(template(event, locale["id"]))
            example = values({"orderId": "20261223T101500-a1b2c3d4e5f6", "locale": locale["id"]})
            out.append({
                "name": template_name(event), "language": locale["id"], "category": "utility",
                "components": [{"type": "body", "text": text, "example": {"body_text": [[example[name] for name in names]]}}],
            })
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--shop", default=DEFAULT_SHOP, choices=sorted(p.name for p in SHOPS.iterdir()), help="Folder in web/src/shops")
    rules_for(parser.parse_args().shop)
    sys.stdout.reconfigure(encoding="utf-8")
    for item in templates():
        print(json.dumps(item, ensure_ascii=False))


if __name__ == "__main__":
    main()
