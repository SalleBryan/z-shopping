"""Bringing shops to a newer version: against a simulated DynamoDB, with nothing built for real."""

import json
from datetime import UTC, datetime

import pytest

import console
import new_shop
import terms
import versions
from conftest import DATA
from people import works
from scripts import set_up_shop
from test_console import NAMES, OTHER, SHOP, call as team, room, sites  # noqa: F401  (fixtures too)
from test_new_shop import AWA, COMMIT, Amplify, by_itself, later, make, write  # noqa: F401  (a fixture too)
from test_orders import event
from test_terms import bus, one  # noqa: F401  (a fixture too)

OLD, NEW = "2026-11-02", "2026-12-20"


@pytest.fixture(autouse=True)
def listed(monkeypatch):
    both = [{"id": NEW, "notes": []}, {"id": OLD, "notes": []}]
    monkeypatch.setattr(versions, "releases", lambda: both)
    return both


@pytest.fixture
def running(by_itself, sites):  # noqa: F811
    """Both shops are online with the version before the newest."""
    runs(sites, **{SHOP: OLD, OTHER: OLD})
    return sites


def runs(sites, **on):  # noqa: F811
    for shop, version in on.items():
        sites[shop] = {"products": 3, "plan": "essential", "version": version}


def call(body=None, sub="bryan"):
    result = console.handler(event("POST" if body else "GET", body, sub=sub) | {"routeKey": f"{'POST' if body else 'GET'} /updates"}, None)
    answer = json.loads(result["body"])
    return result["statusCode"], {s["id"]: s for s in answer["shops"]} if result["statusCode"] == 200 else answer


def start(*shops, to=NEW, **who):
    return call({"do": "update", "shops": list(shops), "to": to}, **who)


def told(bus):  # noqa: F811
    return [(e["DetailType"], json.loads(e["Detail"])["shop"]) for e in bus.told]


def test_the_list_of_versions_can_be_offered():
    listed = json.loads((DATA / "releases.json").read_text(encoding="utf-8"))["releases"]
    ids = [r["id"] for r in listed]
    assert all(versions.ID.fullmatch(i) for i in ids) and len(set(ids)) == len(ids)
    day = lambda i: (i[:10], int(i[11:] or 1))  # noqa: E731
    assert ids == sorted(ids, key=day, reverse=True)
    features = json.loads((DATA / "plans.json").read_text(encoding="utf-8"))["features"]
    for note in (n for r in listed for n in r["notes"]):
        assert note["for"] in ("customers", "team") and note.get("feature", "loyalty") in features and all(note["text"].values())


def test_which_shop_is_on_which_version(running):
    status, shops = call()
    assert status == 200 and shops[SHOP]["version"] == OLD and not {"update", "before"} & set(shops[SHOP])
    running[OTHER] = {"products": 3, "version": "<script>"}
    assert "version" not in call()[1][OTHER]


def test_only_the_platform_updates_shops(running, room, by_itself):  # noqa: F811
    works(room.table, "careless", "platform", shop="*")
    assert start(SHOP, sub=None)[0] == 401 and start(SHOP, sub="sam")[1]["code"] == "role" and start(SHOP, sub="careless")[1]["code"] == "two-step"
    assert call(sub="sam")[0] == 403 and not by_itself.told


def test_one_shop_comes_first(running, by_itself):  # noqa: F811
    assert start(SHOP, OTHER)[0] == 400 and not by_itself.told
    status, shops = start(OTHER)
    assert status == 200 and {k: shops[OTHER]["update"][k] for k in ("to", "state")} == {"to": NEW, "state": "asked"} and shops[OTHER]["before"] == OLD
    assert told(by_itself) == [(versions.ASKED_FOR, OTHER)]
    # The next one waits until its site says that it runs on it.
    assert start(SHOP)[0] == 400
    versions.note("staff", OTHER, versions.DONE, datetime.now(UTC), NEW)
    assert start(SHOP)[0] == 400
    runs(running, **{OTHER: NEW})
    assert "update" not in call()[1][OTHER]
    status, shops = start(SHOP)
    assert status == 200 and shops[SHOP]["update"]["state"] == "asked"
    # Who did it is in the shop's own log.
    entry = one(shop=OTHER)[1]["log"][0]
    assert (entry["what"], entry["to"], entry["by"], entry["platform"]) == ("update", NEW, "Bryan", True)


@pytest.mark.parametrize("body", [{"shops": []}, {"shops": SHOP}, {"shops": [1]}, {"shops": [SHOP, SHOP]}, {}])
def test_a_request_that_makes_no_sense(running, by_itself, body):  # noqa: F811
    assert call({"do": "update", "to": NEW, **body})[0] == 400 and call({"do": "burn"})[0] == 400 and not by_itself.told


def test_only_shops_that_can_take_it(running, by_itself):  # noqa: F811
    runs(running, **{OTHER: NEW})
    make()
    before = len(by_itself.told)
    # On it already; still being set up; unknown; a version that is not the newest; and one that is under way.
    assert [start(s)[0] for s in (OTHER, "chez-awa", "nowhere")] == [409, 409, 409] and start(SHOP, to=OLD)[0] == 409
    assert start(SHOP)[0] == 200 and start(SHOP)[0] == 409 and len(by_itself.told) == before + 1


def test_one_that_stopped_is_tried_again_or_put_back(running, by_itself, monkeypatch):  # noqa: F811
    start(SHOP)
    assert call({"do": "again", "shop": SHOP})[0] == 409 and call({"do": "back", "shop": SHOP})[0] == 409
    versions.note("staff", SHOP, versions.FAILED, datetime.now(UTC), NEW)
    assert call()[1][SHOP]["update"]["state"] == "stuck"
    assert call({"do": "again", "shop": SHOP})[1][SHOP]["update"]["state"] == "asked"
    # Nothing heard of it for longer than it ever takes.
    later(monkeypatch, console.rules()["platform"]["setup"]["stuckMinutes"] + 1)
    assert call()[1][SHOP]["update"]["state"] == "stuck"
    status, shops = call({"do": "back", "shop": SHOP})
    assert status == 200 and shops[SHOP]["update"]["to"] == OLD


def test_a_shop_goes_back_to_the_version_it_had(running, by_itself):  # noqa: F811
    assert call({"do": "back", "shop": SHOP})[0] == 409
    start(SHOP)
    # Its site may be ahead of what the job wrote down.
    runs(running, **{SHOP: NEW})
    assert call()[1][SHOP]["update"]["state"] == "asked"
    versions.note("staff", SHOP, versions.DONE, datetime.now(UTC), NEW), runs(running, **{SHOP: NEW})
    assert call()[1][SHOP]["before"] == OLD
    status, shops = call({"do": "back", "shop": SHOP})
    assert status == 200 and shops[SHOP]["update"]["to"] == OLD and one(shop=SHOP)[1]["log"][0]["what"] == "updateBack"
    versions.note("staff", SHOP, versions.DONE, datetime.now(UTC), OLD), runs(running, **{SHOP: OLD})
    # There is nothing older to go back to, and the newest is tried on one shop again.
    shops = call()[1]
    assert not {"update", "before"} & set(shops[SHOP]) and start(SHOP, OTHER)[0] == 400
    for wrong in ("nowhere", None, [SHOP]):
        assert call({"do": "back", "shop": wrong})[0] == 409 and call({"do": "again", "shop": wrong})[0] == 409


def test_when_it_cannot_be_asked_for_that_is_said(running, by_itself):  # noqa: F811
    by_itself.fails = True
    assert start(SHOP)[1][SHOP]["update"]["state"] == "stuck"


def test_without_a_job_nothing_is_asked_for(running, by_itself, monkeypatch):  # noqa: F811
    monkeypatch.delenv("SHOP_SETUP")
    assert start(SHOP)[0] == 409 and not by_itself.told
    # Whoever runs the command writes down how far it is, and no earlier version is known.
    versions.note("staff", SHOP, versions.WORKING, datetime.now(UTC), NEW)
    assert call()[1][SHOP]["update"]["state"] == "working" and "before" not in call()[1][SHOP]


# ---- The job ----

@pytest.fixture
def work(running, monkeypatch, tmp_path):
    amplify, real, kept = Amplify(), set_up_shop.boto3.client, {SHOP: {"amplifyApp": "d9", "pawapay": "live"}}
    monkeypatch.setattr(set_up_shop.boto3, "client", lambda name, **k: amplify if name == "amplify" else real(name, **k))
    monkeypatch.setattr(set_up_shop, "SHOPS", tmp_path), monkeypatch.setattr(set_up_shop, "options_of", kept.get)
    monkeypatch.setenv("WHAT", versions.ASKED_FOR), monkeypatch.setenv("GITHUB_REPO", "https://github.com/someone/shops")
    for shop in (SHOP, OTHER):
        (tmp_path / shop).mkdir(), (tmp_path / shop / "shop.json").write_text("{}", encoding="utf-8")
    amplify.kept, amplify.deployed = kept, []
    return amplify


def deploys(work, fails=False):
    def deploy(shop, options):
        work.deployed.append((shop, options, versions.row("staff", shop)["state"]))
        if fails:
            raise RuntimeError("no room")
        return {"SiteApp": "d1a2", "SiteUrl": "https://main.d1a2.amplifyapp.com"}
    return deploy


def test_a_shop_keeps_what_it_was_deployed_with(work, tmp_path):
    start(SHOP)
    assert set_up_shop.update(SHOP, "staff", [], COMMIT, deploy=deploys(work))
    assert work.deployed == [(SHOP, ["-c", "amplifyApp=d9", "-c", "pawapay=live"], "working")]
    assert [(j["appId"], j["commit"]) for j in work.started] == [("d9", COMMIT)] and versions.row("staff", SHOP)["state"] == "done"
    assert (tmp_path / SHOP / "shop.json").exists()


def test_a_shop_whose_options_nobody_remembers_is_left_alone(work):
    start(OTHER)
    with pytest.raises(SystemExit, match="once by hand"):
        set_up_shop.update(OTHER, "staff", [], COMMIT, deploy=deploys(work))
    assert not work.deployed and not work.started and call()[1][OTHER]["update"]["state"] == "stuck"
    with pytest.raises(SystemExit, match="no shop"):
        set_up_shop.update("nowhere", "staff", [], COMMIT)


def test_a_shop_made_from_the_console_is_updated_from_its_answers(work, tmp_path):
    make(), new_shop.note("staff", "chez-awa", new_shop.DONE, datetime.now(UTC), "https://main.d1a2.amplifyapp.com")
    seen = []
    work.kept["chez-awa"] = {"github": "https://github.com/someone/shops", "sms": "CHEZAWA"}
    assert set_up_shop.update("chez-awa", "staff", [], COMMIT, deploy=deploys(work), run=write(tmp_path, seen))
    assert json.loads(seen[0][1]["SHOP_ANSWERS"]) == AWA and seen[0][1]["SHOP_URL"].startswith("https://main") and not (tmp_path / "chez-awa").exists()
    assert work.deployed[0][1] == ["-c", "github=https://github.com/someone/shops", "-c", "sms=CHEZAWA"] and work.started[0]["appId"] == "d1a2"


def test_when_one_stops_those_that_had_not_begun_are_left(work, running):
    make(), new_shop.note("staff", "chez-awa", new_shop.DONE, datetime.now(UTC), "")
    versions.note("staff", OTHER, versions.WORKING, datetime.now(UTC), NEW)
    for shop in (SHOP, "chez-awa"):
        versions.note("staff", shop, versions.ASKED, datetime.now(UTC), NEW)
    with pytest.raises(SystemExit):
        set_up_shop.update(OTHER, "staff", [], COMMIT, deploy=deploys(work))
    assert set_up_shop.update(SHOP, "staff", [], COMMIT, deploy=deploys(work)) is False
    assert not work.deployed and call()[1][SHOP]["update"]["state"] == "held"
    # Asked for again after that, it goes on.
    assert call({"do": "again", "shop": SHOP})[1][SHOP]["update"]["state"] == "asked"
    assert set_up_shop.update(SHOP, "staff", [], COMMIT, deploy=deploys(work)) is True


def test_what_goes_wrong_is_written_down(work):
    start(SHOP)
    with pytest.raises(RuntimeError):
        set_up_shop.update(SHOP, "staff", [], COMMIT, deploy=deploys(work, fails=True))
    assert versions.row("staff", SHOP)["state"] == "failed" and not work.started


def test_the_job_takes_the_code_of_the_version(work, monkeypatch):
    assert set_up_shop.version_for(SHOP, "staff") == NEW
    versions.note("staff", SHOP, versions.ASKED, datetime.now(UTC), OLD)
    assert set_up_shop.version_for(SHOP, "staff") == OLD
    monkeypatch.setenv("WHAT", new_shop.ASKED_FOR)
    assert set_up_shop.version_for(SHOP, "staff") == NEW


def test_the_code_of_a_version_is_the_commit_that_added_it(monkeypatch, tmp_path):
    monkeypatch.setattr(set_up_shop, "ROOT", tmp_path)
    git, commits = set_up_shop.git, {}
    git("init", "-q", "-b", "main")
    listed = tmp_path / "web/src/data/releases.json"
    listed.parent.mkdir(parents=True)

    def commit(text, on=listed):
        on.write_text(text, encoding="utf-8")
        git("add", "."), git("-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-qm", "x")
        return git("rev-parse", "HEAD")

    commits[OLD] = commit(f'{{ "id": "{OLD}" }}')
    commit("later", tmp_path / "code.txt")
    git("checkout", "-qb", "work")
    commit(f'{{ "id": "{NEW}" }}, {{ "id": "{OLD}" }}')
    git("checkout", "-q", "main")
    git("-c", "user.name=T", "-c", "user.email=t@example.test", "merge", "-q", "--no-ff", "-m", "merge", "work")
    commits[NEW] = git("rev-parse", "HEAD")
    commit("after", tmp_path / "code.txt")
    # Of a branch that was merged, the merge: only then was it on the main branch.
    assert {v: set_up_shop.commit_of(v) for v in (OLD, NEW)} == commits
    for wrong in ("2020-01-01", "HEAD; ls", "--all"):
        with pytest.raises(SystemExit):
            set_up_shop.commit_of(wrong)


def test_a_site_that_says_no_version_can_be_updated(running, by_itself):  # noqa: F811
    # A site from before sites said their version can be updated, but not put back.
    running[SHOP] = {"products": 3}
    shops = start(SHOP)[1]
    assert shops[SHOP]["update"]["to"] == NEW and "before" not in shops[SHOP]
    assert terms.SOURCE == by_itself.told[0]["Source"] and team("GET", sub="bryan", shop=None)[0] == 200
