"""Sets up a shop that was made from the console: its backend, then its site.

    pnpm shop:setup <shop>

The platform's stack runs this by itself for every new shop when it was
deployed with `-c github=...` (z_shopping/platform_stack.py). Without that, or
to try again, run it with your own AWS access. What comes after the shop goes
to `cdk deploy`, such as `-c pawapay=sandbox`.

The shop's folder is written from its answers for as long as this takes, and
taken away again: it is not to be kept in Git. How far it is is written down
for the console, which looks at the site itself from there.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import boto3

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "infra" / "functions"))
sys.path.insert(0, str(ROOT / "infra"))
os.environ.setdefault("SHARED_RULES", str(ROOT / "web" / "src" / "data"))

import new_shop  # noqa: E402

SHOPS = ROOT / "web" / "src" / "shops"
TABLE_PARAMETER = "/shops/staff/table"


def run(command: list[str], where: Path, **env: str) -> str:
    """Runs one of the project's own commands, and stops when it fails. Gives what it printed, when that is not shown."""
    found = shutil.which(command[0])
    if not found:
        raise SystemExit(f"{command[0]} is not installed.")
    return subprocess.run([found, *command[1:]], cwd=where, env=os.environ | env, check=True).stdout or ""


def code_address() -> str:
    """Where the code is on GitHub: as given, or as this copy of it says."""
    if given := os.environ.get("GITHUB_REPO"):
        return given
    said = subprocess.run(["git", "remote", "get-url", "origin"], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()
    return re.sub(r"^git@github\.com:", "https://github.com/", said).removesuffix(".git")


def deploy(shop: str, options: list[str]) -> dict[str, str]:
    """The shop's own stack, and what it says of itself once it is there."""
    from z_shopping.backend_stack import stack_name  # Takes a while to load, so only once it is needed.

    with tempfile.TemporaryDirectory() as folder:
        said = Path(folder) / "outputs.json"
        run(["pnpm", "exec", "cdk", "deploy", "--require-approval", "never", "--outputs-file", str(said), "-c", f"shop={shop}", "-c", f"github={code_address()}", *options], ROOT / "infra")
        return json.loads(said.read_text(encoding="utf-8"))[stack_name(shop)]


def set_up(shop: str, table: str, options: list[str], *, deploy: Any = deploy, run: Any = run) -> str:
    """Gives the address of its site. If anything goes wrong, that is written down before it is raised."""
    row = new_shop.row(table, shop)
    if row is None:
        raise SystemExit(f"No shop called '{shop}' was made from the console.")
    answers = new_shop.checked(row)
    folder = SHOPS / shop
    if folder.exists() and not (folder / "answers.json").exists():
        raise SystemExit(f"{shop} has a folder of its own in the code: deploy it with pnpm infra:deploy.")
    new_shop.note(table, shop, new_shop.WORKING, datetime.now(UTC))
    try:
        run(["node", "scripts/shop-made.mjs"], ROOT / "web", SHOP=shop, SHOP_ANSWERS=json.dumps(answers), SHOP_URL=row.get("url", ""))
        made = deploy(shop, options)
        boto3.client("amplify").start_job(appId=made["SiteApp"], branchName="main", jobType="RELEASE", jobReason="The shop was set up")
        new_shop.note(table, shop, new_shop.DONE, datetime.now(UTC), made["SiteUrl"])
    except BaseException:
        new_shop.note(table, shop, new_shop.FAILED, datetime.now(UTC))
        raise
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    return made["SiteUrl"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("shop", help="Its short name")
    args, options = parser.parse_known_args()
    table = os.environ.get("STAFF_TABLE") or boto3.client("ssm").get_parameter(Name=TABLE_PARAMETER)["Parameter"]["Value"]
    url = set_up(args.shop, table, [o for o in options if o != "--"])
    print(f"{args.shop} is set up. Its site is being built, and answers in a few minutes at {url}")


if __name__ == "__main__":
    main()
