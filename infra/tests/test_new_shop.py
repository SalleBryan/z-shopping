"""Shops made from the console, and setting them up: against a simulated DynamoDB, with nothing built for real."""

import json
from datetime import UTC, datetime, timedelta

import pytest

import console
import new_shop
import terms
from conftest import DATA
from people import works
from scripts import set_up_shop
from test_console import NAMES, SHOP, call as team, overview, room, sites  # noqa: F401  (fixtures too)
from test_orders import event
from test_terms import bus, one  # noqa: F401  (a fixture too)

EXAMPLES = json.loads((DATA.parent / "lib/new-shop.cases.json").read_text(encoding="utf-8"))
AWA = EXAMPLES["right"]
URL = "https://main.d1a2.amplifyapp.com"
COMMIT = "c" * 40


@pytest.fixture
def by_itself(bus, monkeypatch):  # noqa: F811
    monkeypatch.setenv("SHOP_SETUP", "on")
    return bus


def make(answers=AWA, sub="bryan"):
    result = console.handler(event("POST", answers, sub=sub) | {"routeKey": "POST /shops"}, None)
    return result["statusCode"], json.loads(result["body"])


def later(monkeypatch, minutes):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.now(tz) + timedelta(minutes=minutes)

    monkeypatch.setattr(console, "datetime", Clock)


@pytest.mark.parametrize("case", EXAMPLES["cases"], ids=lambda c: c["why"])
def test_answers_are_looked_at_as_the_site_does(case):
    assert new_shop.wrong_in(AWA | case["with"]) == case["wrong"]


@pytest.mark.parametrize("given", [[], "chez-awa", {}, {**AWA, "delivery": 1500}, {**AWA, "languages": ["fr"]}, {**AWA, "days": "１-５"}, {k: v for k, v in AWA.items() if k != "letters"}])
def test_answers_that_make_no_sense(bus, given):  # noqa: F811
    assert make(given or ["x"])[0] == 400 and set(overview()[1]) == set(NAMES)


def test_a_new_shop_is_kept_and_asked_for(by_itself):
    status, answer = make({**AWA, "name": " Chez Awa ", "plan": "pro", "more": "x"})
    assert status == 201
    made = answer["shop"]
    assert {k: made[k] for k in ("id", "name", "country", "currency", "plan", "themeSeed", "locales", "online", "team", "url")} == {
        "id": "chez-awa", "name": "Chez Awa", "country": "CM", "currency": "XAF", "plan": "pro", "themeSeed": "#7A1F35", "locales": ["fr", "en"], "online": False, "team": 0, "url": "",
    }
    assert (made["setup"]["state"], made["letters"]) == ("asked", "CA") and "made" not in made
    assert {k: answer["log"][0][k] for k in ("what", "plan", "by", "platform")} == {"what": "create", "plan": "pro", "by": "Bryan", "platform": True}
    assert [(e["Source"], e["DetailType"], json.loads(e["Detail"])) for e in by_itself.told] == [(terms.SOURCE, new_shop.ASKED_FOR, {"shop": "chez-awa"})]
    # It is one of the shops from then on, and has no page to go to yet.
    assert set(overview()[1]) == {*NAMES, "chez-awa"} and "chez-awa" not in [s["id"] for s in team("GET", sub="bryan", shop=None)[1]["shops"]]
    assert "more" not in new_shop.row("staff", "chez-awa")


def test_a_short_name_is_given_once(by_itself):
    assert make({**AWA, "id": SHOP})[1]["code"] == "taken"
    make()
    status, answer = make({**AWA, "name": "Another"})
    assert (status, answer["code"]) == (409, "taken") and overview()[1]["chez-awa"]["name"] == "Chez Awa"
    assert len(by_itself.told) == 1


def test_only_the_platform_makes_shops(by_itself):
    works(console.boto3.resource("dynamodb").Table("staff"), "careless", "platform", shop="*")
    assert make(sub=None)[0] == 401 and make(sub="sam")[1]["code"] == "role" and make(sub="careless")[1]["code"] == "two-step"
    assert not by_itself.told


def test_its_terms_and_its_first_owner_are_as_for_any_shop(by_itself):
    make()
    status, answer = one({"do": "plan", "plan": "prestige", "rev": ""}, shop="chez-awa")
    assert status == 200 and answer["shop"]["plan"] == "prestige"
    status, answer = team("POST", {"do": "invite", "name": "Awa", "email": "awa@example.test", "role": "owner"}, sub="bryan", shop="chez-awa")
    assert status == 200 and answer["people"][0]["name"] == "Awa"
    # The email names the shop, though it has no folder.
    new_shop.note("staff", "chez-awa", new_shop.DONE, datetime.now(UTC), URL)
    asked = {"userAttributes": {"custom:invite": "chez-awa|fr", "name": "Awa"}, "usernameParameter": "{username}", "codeParameter": "{####}"}
    written = console.invitation({"triggerSource": "CustomMessage_AdminCreateUser", "request": asked, "response": {}}, None)["response"]
    assert "Chez Awa" in written["emailSubject"] and f"{URL}/fr/admin/sign-in/" in written["emailMessage"]


def test_how_far_it_is_until_its_site_answers(by_itself, sites, monkeypatch):  # noqa: F811
    make()
    state = lambda: one(shop="chez-awa")[1]["shop"].get("setup", {}).get("state")  # noqa: E731
    new_shop.note("staff", "chez-awa", new_shop.WORKING, datetime.now(UTC))
    assert state() == "working"
    new_shop.note("staff", "chez-awa", new_shop.DONE, datetime.now(UTC), URL)
    assert state() == "done" and one(shop="chez-awa")[1]["shop"]["url"] == URL
    monkeypatch.setattr(console, "_site", lambda url: {"products": 0, "suspended": False, "plan": "essential"} if url == URL else None)
    shop = one(shop="chez-awa")[1]["shop"]
    assert shop["online"] is True and shop["products"] == 0 and "setup" not in shop
    # A site that stops long after that is one that does not answer, as for any shop.
    monkeypatch.setattr(console, "_site", lambda url: None)
    assert state() == "done"
    later(monkeypatch, console.rules()["platform"]["setup"]["stuckMinutes"] + 1)
    assert state() is None


def test_one_that_stopped_is_tried_again(by_itself, monkeypatch):
    make()
    # Not while it may still be at work.
    assert one({"do": "setUp"}, shop="chez-awa")[0] == 409
    new_shop.note("staff", "chez-awa", new_shop.FAILED, datetime.now(UTC))
    assert one(shop="chez-awa")[1]["shop"]["setup"]["state"] == "stuck"
    status, answer = one({"do": "setUp"}, shop="chez-awa")
    assert status == 200 and answer["shop"]["setup"]["state"] == "asked" and len(by_itself.told) == 2
    later(monkeypatch, console.rules()["platform"]["setup"]["stuckMinutes"] + 1)
    assert one(shop="chez-awa")[1]["shop"]["setup"]["state"] == "stuck" and one({"do": "setUp"}, shop="chez-awa")[0] == 200
    # A shop with a folder is set up from the code.
    assert one({"do": "setUp"}, shop=SHOP)[0] == 409


def test_when_it_cannot_be_asked_for_that_is_said(by_itself):
    by_itself.fails = True
    status, answer = make()
    assert status == 201 and answer["shop"]["setup"]["state"] == "stuck"


def test_without_a_setup_of_its_own_it_waits_for_someone(bus, monkeypatch):  # noqa: F811
    status, answer = make()
    assert status == 201 and answer["shop"]["setup"]["state"] == "byHand" and not bus.told
    # When the command failed, it is there to be run again.
    new_shop.note("staff", "chez-awa", new_shop.FAILED, datetime.now(UTC))
    assert one(shop="chez-awa")[1]["shop"]["setup"]["state"] == "byHand"
    later(monkeypatch, 60 * 24 * 7)
    assert one(shop="chez-awa")[1]["shop"]["setup"]["state"] == "byHand"


# ---- Setting it up ----

class Amplify:
    def __init__(self):
        self.started, self.branch = [], {"SHOP": "chez-awa"}

    def get_branch(self, **_asked):
        return {"branch": {"environmentVariables": self.branch}}

    def update_branch(self, *, enableAutoBuild, environmentVariables, **_asked):  # noqa: N803
        assert enableAutoBuild is False
        self.branch = environmentVariables

    def start_job(self, **job):
        self.started.append(job | {"commit": self.branch.get("SHOP_COMMIT")})


@pytest.fixture
def work(bus, monkeypatch, tmp_path):  # noqa: F811
    make({**AWA, "country": "SN", "currency": "XOF"})
    amplify, real = Amplify(), set_up_shop.boto3.client
    monkeypatch.setattr(set_up_shop.boto3, "client", lambda name, **k: amplify if name == "amplify" else real(name, **k))
    monkeypatch.setattr(set_up_shop, "SHOPS", tmp_path)
    monkeypatch.setenv("GITHUB_REPO", "https://github.com/someone/shops")
    return amplify


def write(tmp_path, seen):
    def run(command, where, **env):
        seen.append((command, env))
        (tmp_path / env["SHOP"]).mkdir()
        (tmp_path / env["SHOP"] / "answers.json").write_text(env["SHOP_ANSWERS"], encoding="utf-8")
    return run


def test_setting_up_builds_the_backend_then_the_site(work, tmp_path):
    seen, during = [], []

    def deploy(shop, options):
        during.append((new_shop.row("staff", shop)["state"], options, (tmp_path / shop).exists()))
        return {"SiteApp": "d1a2", "SiteUrl": URL}

    assert set_up_shop.set_up("chez-awa", "staff", ["-c", "pawapay=sandbox"], COMMIT, deploy=deploy, run=write(tmp_path, seen)) == URL
    assert during == [("working", ["-c", "github=https://github.com/someone/shops", "-c", "pawapay=sandbox"], True)]
    assert json.loads(seen[0][1]["SHOP_ANSWERS"]) == {**AWA, "country": "SN", "currency": "XOF"}
    assert [(j["appId"], j["branchName"], j["jobType"], j["commit"]) for j in work.started] == [("d1a2", "main", "RELEASE", COMMIT)]
    assert work.branch["SHOP"] == "chez-awa"
    row = new_shop.row("staff", "chez-awa")
    assert (row["state"], row["url"]) == ("done", URL)
    # Nothing of it is left to end up in Git.
    assert not (tmp_path / "chez-awa").exists()


def test_what_goes_wrong_is_written_down(work, tmp_path):
    def deploy(shop, options):
        raise RuntimeError("no room")

    with pytest.raises(RuntimeError):
        set_up_shop.set_up("chez-awa", "staff", [], COMMIT, deploy=deploy, run=write(tmp_path, []))
    assert new_shop.row("staff", "chez-awa")["state"] == "failed" and not (tmp_path / "chez-awa").exists() and not work.started


def test_only_shops_made_from_the_console_are_set_up_so(work, tmp_path):
    with pytest.raises(SystemExit, match="was not made"):
        set_up_shop.set_up("nowhere", "staff", [], COMMIT)
    (tmp_path / "chez-awa").mkdir()
    with pytest.raises(SystemExit, match="was not made"):
        set_up_shop.set_up("chez-awa", "staff", [], COMMIT)
    assert (tmp_path / "chez-awa").exists() and new_shop.row("staff", "chez-awa")["state"] == "asked"


@pytest.mark.parametrize("origin", ["https://github.com/someone/shops.git\n", "git@github.com:someone/shops.git\n"])
def test_the_code_is_where_this_copy_came_from(monkeypatch, origin):
    monkeypatch.delenv("GITHUB_REPO", raising=False)
    monkeypatch.setattr(set_up_shop.subprocess, "run", lambda *a, **k: type("Said", (), {"stdout": origin}))
    assert set_up_shop.code_address() == "https://github.com/someone/shops"
