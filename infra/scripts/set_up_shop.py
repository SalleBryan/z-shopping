"""Sets up a shop that was made from the console, or brings any shop to another version: its backend, then its site.

    pnpm shop:setup <shop>
    pnpm shop:update <shop> [<shop> ...]

The platform's stack runs this by itself for whatever the console asks for when
it was deployed with `-c github=...` (z_shopping/platform_stack.py), with the
code of the version the shop is to have. Without that, or to try again, run it
with your own AWS access: it then takes the version of the copy of the code it
is in, which has to be on the main branch. What comes after the shop goes to
`cdk deploy`, such as `-c pawapay=sandbox`; what a shop was deployed with before
is remembered.

The folder of a shop made from the console is written from its answers for as
long as this takes, and taken away again: it is not to be kept in Git. How far
it is is written down for the console, which looks at the site itself from there.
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
import versions  # noqa: E402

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


def git(*asked: str) -> str:
    return subprocess.run(["git", *asked], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


def commit_of(version: str) -> str:
    """The code as it was when a version was added to the list of versions on this branch."""
    if not versions.ID.fullmatch(version):
        raise SystemExit(f"'{version}' is not a version.")
    found = git("log", "--first-parent", "-m", "--reverse", "--format=%H", f'-S"id": "{version}"', "HEAD", "--", "web/src/data/releases.json").split()
    if not found:
        raise SystemExit(f"There is no version {version} on this branch.")
    return found[0]


def version_for(shop: str, table: str) -> str:
    """The version a shop was asked to take; a new shop starts on the newest."""
    return row["to"] if os.environ.get("WHAT") == versions.ASKED_FOR and (row := versions.row(table, shop)) else versions.newest()


def this_commit() -> str:
    """The code this copy holds. A site is built from GitHub, so it has to be there."""
    commit = git("rev-parse", "HEAD")
    # The job gets its code from there, and has no other branch to compare with.
    if "WHAT" not in os.environ and subprocess.run(["git", "merge-base", "--is-ancestor", commit, "origin/main"], cwd=ROOT, check=False).returncode:
        raise SystemExit("This copy of the code is not on the main branch on GitHub yet, so a site could not be built from it.")
    return commit


def options_of(shop: str) -> dict[str, str] | None:
    """What the shop was last deployed with, which its own stack keeps."""
    from z_shopping.backend_stack import options_parameter

    ssm = boto3.client("ssm")
    try:
        return json.loads(ssm.get_parameter(Name=options_parameter(shop))["Parameter"]["Value"])
    except ssm.exceptions.ParameterNotFound:
        return None


def deploy(shop: str, options: list[str]) -> dict[str, str]:
    """The shop's own stack, and what it says of itself once it is there."""
    from z_shopping.backend_stack import stack_name  # Takes a while to load, so only once it is needed.

    with tempfile.TemporaryDirectory() as folder:
        said = Path(folder) / "outputs.json"
        run(["pnpm", "exec", "cdk", "deploy", "--require-approval", "never", "--outputs-file", str(said), "-c", f"shop={shop}", *options], ROOT / "infra")
        return json.loads(said.read_text(encoding="utf-8"))[stack_name(shop)]


def build_site(app: str, branch: str, commit: str, why: str) -> None:
    """Has the site built from this version, and from no other until it is told so again (web/scripts/at-commit.mjs)."""
    amplify, where = boto3.client("amplify"), {"appId": app, "branchName": branch}
    kept = amplify.get_branch(**where)["branch"].get("environmentVariables") or {}
    amplify.update_branch(**where, enableAutoBuild=False, environmentVariables=kept | {"SHOP_COMMIT": commit})
    amplify.start_job(**where, jobType="RELEASE", jobReason=why)


def put_online(shop: str, made: dict[str, Any] | None, options: list[str], commit: str, why: str, *, deploy: Any, run: Any) -> str:
    """Its backend and then its site, with this copy of the code. Gives the address of the site, when its stack knows it."""
    before = options_of(shop)
    if made is None and not {"amplifyApp", "github"} & set(before or {}):
        raise SystemExit(f"Deploy {shop} once by hand, with -c amplifyApp=... for its site (see README): what it is deployed with is remembered from then on.")
    known = ({"github": code_address()} if made else {}) | (before or {})
    folder = SHOPS / shop
    try:
        if made:
            run(["node", "scripts/shop-made.mjs"], ROOT / "web", SHOP=shop, SHOP_ANSWERS=json.dumps(new_shop.checked(made)), SHOP_URL=made.get("url", ""))
        out = deploy(shop, [*(x for k, v in known.items() for x in ("-c", f"{k}={v}")), *options])
        build_site(known.get("amplifyApp") or out["SiteApp"], known.get("amplifyBranch", "main"), commit, why)
    finally:
        if made:
            shutil.rmtree(folder, ignore_errors=True)
    return out.get("SiteUrl", "")


def made_here(shop: str, table: str) -> dict[str, Any] | None:
    """Its answers, when it was made from the console; one with a folder in the code was not."""
    folder = SHOPS / shop
    return None if folder.exists() and not (folder / "answers.json").exists() else new_shop.row(table, shop)


def set_up(shop: str, table: str, options: list[str], commit: str, *, deploy: Any = deploy, run: Any = run) -> str:
    """Gives the address of its site. If anything goes wrong, that is written down before it is raised."""
    row = made_here(shop, table)
    if row is None:
        raise SystemExit(f"{shop} was not made from the console: deploy it with pnpm infra:deploy.")
    new_shop.note(table, shop, new_shop.WORKING, datetime.now(UTC))
    try:
        url = put_online(shop, row, options, commit, "The shop was set up", deploy=deploy, run=run)
        new_shop.note(table, shop, new_shop.DONE, datetime.now(UTC), url)
    except BaseException:
        new_shop.note(table, shop, new_shop.FAILED, datetime.now(UTC))
        raise
    return url


def update(shop: str, table: str, options: list[str], commit: str, *, deploy: Any = deploy, run: Any = run) -> bool:
    """Brings a shop to the version of this copy of the code. False when it was left as it is, since another shop's update stopped."""
    row, asked, to = made_here(shop, table), versions.row(table, shop), versions.newest()
    if row is None and not (SHOPS / shop / "shop.json").exists():
        raise SystemExit(f"There is no shop called '{shop}'.")
    if os.environ.get("WHAT") == versions.ASKED_FOR and asked and versions.stopped_since(table, asked):
        versions.note(table, shop, versions.HELD, datetime.now(UTC), asked["to"])
        return False
    versions.note(table, shop, versions.WORKING, datetime.now(UTC), to)
    try:
        put_online(shop, row, options, commit, f"Version {to}", deploy=deploy, run=run)
        versions.note(table, shop, versions.DONE, datetime.now(UTC), to)
    except BaseException:
        versions.note(table, shop, versions.FAILED, datetime.now(UTC), to)
        raise
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("shops", nargs="+", metavar="shop", help="Its short name")
    parser.add_argument("--update", action="store_true", help="Bring shops that are online to this version")
    parser.add_argument("--commit", action="store_true", help="Only say which code the shop is to have")
    args, options = parser.parse_known_args()
    table = os.environ.get("STAFF_TABLE") or boto3.client("ssm").get_parameter(Name=TABLE_PARAMETER)["Parameter"]["Value"]
    if args.commit:
        print(commit_of(version_for(args.shops[0], table)))
        return
    options, commit = [o for o in options if o != "--"], this_commit()
    for shop in args.shops:
        if args.update or os.environ.get("WHAT") == versions.ASKED_FOR:
            done = update(shop, table, options, commit)
            print(f"{shop} is updated. Its site is being built, and shows it in a few minutes." if done else f"{shop} was left as it is, since the update of another shop stopped.")
        else:
            print(f"{shop} is set up. Its site is being built, and answers in a few minutes at {set_up(shop, table, options, commit)}")


if __name__ == "__main__":
    main()
