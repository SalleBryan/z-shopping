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

from message_channels import placeholders  # noqa: E402  (scripts.message put functions/ on the path)
from message_rules import Said, about_order, alert_kinds, alert_text, events  # noqa: E402
from common import shop_settings  # noqa: E402


def _alert(kind: str, locale: str) -> Said:
    shop = shop_settings()
    example = {"shop": shop["name"], "product": "Jordan 4", "variant": "Sail, 42", "price": f"180 {shop['currency']}", "was": f"200 {shop['currency']}",
               "link": f"{shop['url'].rstrip('/')}/{locale}/products/jordan-4-sail/"}
    return Said(f"alert_{kind}", locale, alert_text(kind, locale), example)


def _template(said: Said, category: str) -> dict[str, Any]:
    text, names = placeholders(said.template)
    return {
        "name": said.name, "language": said.locale, "category": category,
        "components": [{"type": "body", "text": text, "example": {"body_text": [[said.values[name] for name in names]]}}],
    }


def templates() -> list[dict[str, Any]]:
    locales = [locale["id"] for locale in shop_settings()["locales"]]
    return [
        *(_template(about_order(event, {"orderId": "20261223T101500-a1b2c3d4e5f6", "locale": locale}), "utility") for event in events() for locale in locales),
        # Meta counts news about products as marketing, also when somebody asked for it.
        *(_template(_alert(kind, locale), "marketing") for kind in alert_kinds() for locale in locales),
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--shop", default=DEFAULT_SHOP, choices=sorted(p.name for p in SHOPS.iterdir()), help="Folder in web/src/shops")
    rules_for(parser.parse_args().shop)
    sys.stdout.reconfigure(encoding="utf-8")
    for item in templates():
        print(json.dumps(item, ensure_ascii=False))


if __name__ == "__main__":
    main()
