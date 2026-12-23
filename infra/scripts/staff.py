"""The first people, and the ones locked out: what no page can do.

Add someone who works for the platform, who can then name each shop's owner:

    pnpm staff -- --add you@example.com --name "Your name"

Let someone who lost their phone set up their second step again. Make sure it is
really them first: their password alone then opens their account, once.

    pnpm staff -- --unlock someone@example.com

Uses your own AWS access, and finds the table and the user pool by itself.
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

import boto3

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "infra" / "functions"))
os.environ.setdefault("SHARED_RULES", str(ROOT / "web" / "src" / "data"))
os.environ.setdefault("SHOPS_DATA", str(ROOT / "web" / "src" / "shops"))

import console  # noqa: E402
import staff  # noqa: E402

PARAMETERS = "/shops/staff/"


def add(email: str, name: str, shop: str, now: datetime) -> bool:
    """Someone for the platform. The email they get points to this shop's sign-in page, the same account for all of them."""
    email = email.strip().lower()
    if not console.EMAIL.fullmatch(email) or not name.strip():
        raise SystemExit("Send a working email address and a name.")
    if any(p["email"] == email for p in console.people(staff.PLATFORM)):
        raise SystemExit(f"{email} is already there.")
    person, known = console._account(email, name.strip(), f"{shop}|")
    row = {
        "shop": staff.PLATFORM, "id": f"person#{person}", "person": person, "email": email, "name": name.strip(),
        "role": "platform", "status": console.INVITED, "since": now.isoformat(),
    }
    put = {"Put": {"TableName": os.environ["STAFF_TABLE"], "Item": row, "ConditionExpression": "attribute_not_exists(id)"}}
    console._write(staff.PLATFORM, [put], None, {"what": "invite", "about": row["name"], "role": "platform"}, now)
    return known


def unlock(email: str) -> None:
    cognito, pool = boto3.client("cognito-idp"), os.environ["STAFF_POOL"]
    cognito.admin_set_user_mfa_preference(UserPoolId=pool, Username=email.strip().lower(), SoftwareTokenMfaSettings={"Enabled": False, "PreferredMfa": False})
    # Whoever has the phone is signed out.
    cognito.admin_user_global_sign_out(UserPoolId=pool, Username=email.strip().lower())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    what = parser.add_mutually_exclusive_group(required=True)
    what.add_argument("--add", metavar="EMAIL", help="Someone who works for the platform")
    what.add_argument("--unlock", metavar="EMAIL", help="Someone who lost the phone their codes come from")
    parser.add_argument("--name", default="", help="Their name, with --add")
    parser.add_argument("--shop", default="z-shopping", choices=sorted(console.shops()), help="Whose sign-in page the email points to")
    args = parser.parse_args()
    ssm = boto3.client("ssm")
    os.environ["STAFF_TABLE"], os.environ["STAFF_POOL"] = (ssm.get_parameter(Name=PARAMETERS + n)["Parameter"]["Value"] for n in ("table", "pool"))
    if args.unlock:
        unlock(args.unlock)
        print(f"{args.unlock} signs in with their password, then sets up a new second step.")
    else:
        known = add(args.add, args.name, args.shop, datetime.now(UTC))
        print(f"{args.add} can sign in with the password they have." if known else f"An email with a first password is on its way to {args.add}.")


if __name__ == "__main__":
    main()
