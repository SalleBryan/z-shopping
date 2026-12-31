"""A shop with several places: which one an order leaves from, transfers, and people who work in one place."""

import json

import pytest

import admin
import places
import returns
import staff as people
import stock
import stockroom
import terms
from conftest import DATA
from people import staff_table, works
from test_orders import event, line, lookup
from test_stock import shop  # noqa: F401  (a fixture)

CASES = json.loads((DATA.parent / "lib" / "places.cases.json").read_text(encoding="utf-8"))
PLACES = [
    {"id": "main", "name": "", "kind": "shop", "sends": True},
    {"id": "north", "name": "North", "kind": "warehouse", "sends": True},
    {"id": "back", "name": "Back room", "kind": "warehouse", "sends": False},
]
POLO = {"id": "polo", "name": "Polo", "price_cents": 5500, "colors": [{"id": "black"}], "sizes": ["S", "M"], "images": []}


# ---- The examples the site has too ----

@pytest.mark.parametrize("case", CASES["share"], ids=lambda c: c["why"])
def test_which_place_gives_what(case):
    need = {(p, v): n for p, v, n in case["need"]}
    assert places.share(need, CASES["rows"], CASES["places"]) == [tuple(g) for g in case["given"]]


def test_what_customers_can_buy():
    assert {i: places.sellable(row, CASES["places"]) for i, row in CASES["rows"].items()} == CASES["sellable"]


# ---- A shop with a warehouse that sends, and a back room that does not ----

@pytest.fixture(autouse=True)
def room(shop, monkeypatch):  # noqa: F811
    monkeypatch.setattr(returns, "_lookup", lambda _resource, ids: lookup(ids))
    monkeypatch.setattr("orders._unpaid", lambda *_: 0)
    for key, value in (("STAFF_TABLE", "staff"), ("SHOP", "z-shopping"), ("PHOTOS_BUCKET", "photos"), ("TERMS_TABLE", "staff")):
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(people, "has_two_step", lambda _who: True)
    team = staff_table(shop.resource)
    works(team, "sam", "manager"), works(team, "grace", "orders"), works(team, "aicha", "owner")
    works(team, "noel", "orders", place="north"), works(team, "maya", "orders", place="main"), works(team, "lost", "orders", place="closed")
    # A role that is not for one place is everywhere, whatever its row says.
    works(team, "cleo", "catalogue", place="north")
    shop.resource.Table("products").put_item(Item=POLO)
    shop.stock.put_item(Item={"id": places.ROW, "places": PLACES})
    fill(shop, main={"black|S": 1, "black|M": 3}, north={"black|S": 4, "black|M": 0}, back={"black|S": 9})


def fill(shop, main, **others):  # noqa: F811
    shop.stock.put_item(Item={"id": "polo", "left": main, "at": others})


def has(shop):  # noqa: F811
    row = shop.stock.get_item(Key={"id": "polo"})["Item"]
    return {p["id"]: places.kept(row, p["id"]) for p in PLACES}


def sizes(**wanted):
    return [line(size=size, quantity=n) for size, n in wanted.items()]


def placed(shop, **wanted):  # noqa: F811
    """An order that is confirmed, so it can be packed."""
    status, order = shop.order(sizes(**wanted), payment="cash")
    assert status == 201 and order["status"] == "CONFIRMED"
    return order


def room_call(body=None, sub="sam", **asked):
    result = stockroom.handler(event("POST" if body else "GET", body, sub=sub) | {"queryStringParameters": asked or None}, None)
    return result["statusCode"], json.loads(result["body"])


def order_call(order, what, sub="sam", **more):
    result = admin.handler(event("POST", {"customer": order["userId"], "do": what} | more, sub=sub, order_id=order["orderId"]), None)
    return result["statusCode"], json.loads(result["body"])


def listed(sub="sam", **asked):
    result = admin.handler(event("GET", sub=sub) | {"queryStringParameters": asked}, None)
    return json.loads(result["body"])


def rev():
    return next(s for s in room_call()[1]["stock"] if s["id"] == "polo").get("rev")


def step(what, sub="sam", **more):
    return room_call({"do": what, "id": "polo", "rev": rev()} | more, sub=sub)


# ---- Orders ----

def test_customers_buy_from_every_place_that_sends(shop):
    assert stock.read_levels(shop.resource, ["polo"]) == {"polo": {"black|S": 5, "black|M": 3}}


def test_an_order_leaves_from_one_place(shop):
    order = placed(shop, S=2)
    assert has(shop)["north"]["black|S"] == 2 and has(shop)["main"]["black|S"] == 1
    assert order["places"] == ["north"] and order["held"][0]["place"] == "north"
    assert "place" not in placed(shop, M=1)["held"][0]


def test_the_last_ones_are_sold_once_across_places(shop):
    assert shop.order(sizes(S=5))[0] == 201
    status, answer = shop.order(sizes(S=1))
    assert status == 409 and answer["availability"]["polo"]["black|S"] == 0
    assert has(shop)["back"]["black|S"] == 9


def test_a_shop_with_one_place_says_nothing_about_it(shop):
    shop.stock.delete_item(Key={"id": places.ROW})
    order = placed(shop, M=1)
    assert "places" not in order and "place" not in order["held"][0]
    assert "held" not in admin.seen(order) and "places" not in listed(view="send")


def test_a_cancelled_order_goes_back_where_it_was(shop):
    before, order = has(shop), placed(shop, S=5)
    assert has(shop) != before and order_call(order, "cancel", reason="asked")[0] == 200
    assert has(shop) == before


def test_pieces_of_a_closed_place_go_to_the_shop(shop):
    order = placed(shop, S=2)
    shop.stock.put_item(Item={"id": places.ROW, "places": PLACES[:1]})
    assert order_call(order, "cancel", reason="asked")[0] == 200
    assert has(shop)["main"]["black|S"] == 3


# ---- Packing ----

def test_an_order_in_two_places_is_packed_once_both_did(shop):
    order = placed(shop, S=3, M=1)
    assert order["places"] == ["north", "main"]
    assert order_call(order, "pack")[0] == 400
    status, answer = order_call(order, "pack", place="north")
    assert status == 200 and answer["order"]["status"] == "CONFIRMED" and [h.get("packed") for h in answer["order"]["held"]] == [True, None]
    assert order_call(order, "pack", place="main")[1]["order"]["status"] == "PACKED"


def test_two_parcels_have_two_numbers(shop):
    order = placed(shop, S=3, M=1)
    parcel = {"by": "carrier", "carrier": "DHL", "number": "111"}
    assert order_call(order, "send", **parcel, more=[{"carrier": "x"}])[0] == 400
    assert order_call(order, "send", **parcel, more=[{"carrier": "DHL"}] * 2)[0] == 400
    status, answer = order_call(order, "send", **parcel, more=[{"carrier": "UPS", "number": "222"}])
    assert status == 200 and answer["order"]["tracking"] == {"carrier": "DHL", "number": "111", "more": [{"carrier": "UPS", "number": "222"}]}
    assert order_call(placed(shop, M=1), "send", **parcel, more=[{"carrier": "UPS"}])[0] == 400


def test_all_of_it_brought_to_one_place(shop):
    order = placed(shop, S=3, M=1)
    status, answer = order_call(order, "bring", to="main")
    held = {(h["size"], h.get("place", "main"), h.get("from")) for h in answer["order"]["held"]}
    # The shop has one S of its own and needs three, so all come from the warehouse.
    assert status == 200 and held == {("S", "main", "north"), ("M", "main", None)}
    # The warehouse still sees it: it has to send the pieces over.
    assert answer["order"]["places"] == ["main", "north"]
    before = has(shop)
    status, answer = order_call(order, "brought")
    assert status == 200 and answer["order"]["places"] == ["main"] and not any("from" in h for h in answer["order"]["held"])
    assert order_call(order, "brought")[0] == 409
    assert order_call(order, "pack")[1]["order"]["status"] == "PACKED" and has(shop) == before


def test_what_the_other_place_has_itself_is_taken_there(shop):
    fill(shop, main={"black|S": 2, "black|M": 3}, north={"black|S": 4, "black|M": 0})
    order = placed(shop, S=4, M=1)
    fill(shop, main={"black|S": 4, "black|M": 2}, north={"black|S": 0, "black|M": 0})
    _, answer = order_call(order, "bring", to="main")
    assert not any("from" in h for h in answer["order"]["held"]) and answer["order"]["places"] == ["main"]
    assert has(shop)["main"]["black|S"] == 0 and has(shop)["north"]["black|S"] == 4


def test_it_can_turn_back_and_be_cancelled(shop):
    order = placed(shop, S=3, M=1)
    order_call(order, "bring", to="main")
    fill(shop, main={"black|S": 0, "black|M": 0}, north={"black|S": 0, "black|M": 0})
    _, answer = order_call(order, "bring", to="north")
    assert {(h["size"], h["place"], h.get("from")) for h in answer["order"]["held"]} == {("S", "north", None), ("M", "north", "main")}
    assert order_call(order, "cancel", reason="asked")[0] == 200
    assert has(shop)["north"] == {"black|S": 3, "black|M": 1}


@pytest.mark.parametrize("to", ["back", "nowhere", None])
def test_only_to_a_place_that_sends(shop, to):
    assert order_call(placed(shop, S=3, M=1), "bring", to=to)[0] == 400


def test_not_once_it_is_packed(shop):
    order = placed(shop, M=1)
    order_call(order, "pack")
    assert order_call(order, "bring", to="north")[0] == 409


# ---- Returns ----

def test_an_exchange_leaves_from_where_it_is(shop):
    order = shop.saved(placed(shop, M=1)) | {"status": "DELIVERED", "history": [{"status": "DELIVERED", "at": "2099-01-01T00:00:00+00:00"}]}
    shop.orders.put_item(Item=order)
    fill(shop, main={"black|S": 0, "black|M": 2}, north={"black|S": 4})
    result = returns.handler(event("POST", {"outcome": "exchange", "items": [{"productId": "polo", "size": "M", "color": "black", "quantity": 1, "reason": "too_big", "to": {"color": "black", "size": "S"}}]}, sub="user-1", order_id=order["orderId"]), None)
    assert result["statusCode"] == 201, result["body"]
    saved = shop.saved(order)
    assert saved["places"] == ["main", "north"] and saved["returns"][0]["held"][0]["place"] == "north"
    assert room_call()[1]["stock"][0]["at"]["north"]["waiting"] == {"black|S": 1}
    back = {"return": "1", "note": "Bring it"}
    for status in ("ACCEPTED", "RECEIVED"):
        assert order_call(order, "return", status=status, **back)[0] == 200
    assert order_call(order, "return", status="EXCHANGED", place="nowhere", **back)[0] == 400
    assert order_call(order, "return", status="EXCHANGED", place="back", **back)[0] == 200
    # The back room never counted this size, so it goes where it is counted.
    assert has(shop)["main"]["black|M"] == 3


# ---- The stock room ----

def test_the_stock_of_each_place(shop):
    placed(shop, S=3, M=1), placed(shop, M=1)
    status, answer = room_call()
    [polo] = answer["stock"]
    assert status == 200 and [p["id"] for p in answer["places"]["list"]] == ["main", "north", "back"]
    assert polo["left"] == {"black|S": 1, "black|M": 1} and polo["waiting"] == {"black|M": 2}
    assert polo["at"] == {"north": {"left": {"black|S": 1, "black|M": 0}, "waiting": {"black|S": 3}}, "back": {"left": {"black|S": 9}, "waiting": {}}}


def test_what_is_packed_or_on_its_way_is_on_no_shelf(shop):
    order = placed(shop, S=3, M=1)
    order_call(order, "pack", place="main")
    assert room_call()[1]["stock"][0]["waiting"] == {}
    order_call(order, "bring", to="main")
    assert room_call()[1]["stock"][0]["at"]["north"]["waiting"] == {}
    order_call(order, "brought")
    assert room_call()[1]["stock"][0]["waiting"] == {"black|S": 3}


def test_a_delivery_and_a_count_are_for_one_place(shop):
    status, answer = step("arrived", place="back", pieces={"black|S": 1, "black|M": 6})
    assert status == 200 and answer["item"]["at"]["back"]["left"] == {"black|S": 10, "black|M": 6}
    assert answer["item"]["changes"][0]["place"] == "back"
    assert step("counted", place="north", pieces={"black|S": -4})[1]["item"]["at"]["north"]["left"]["black|S"] == 0
    assert step("arrived", place="nowhere", pieces={"black|S": 1})[0] == 400
    assert "place" not in step("arrived", pieces={"black|S": 1})[1]["item"]["changes"][0]


def test_pieces_on_their_way_are_nowhere_until_they_arrive(shop):
    status, answer = step("move", **{"from": "back"}, to="main", pieces={"black|S": 5})
    [move] = answer["item"]["moves"]
    assert status == 200 and (move["from"], move["to"], move["by"], move["pieces"]) == ("back", "main", "Sam", {"black|S": 5}) and "byId" not in move
    assert has(shop)["back"]["black|S"] == 4 and stock.read_levels(shop.resource, ["polo"])["polo"]["black|S"] == 5
    status, answer = step("here", move=move["id"], pieces={"black|S": 4})
    assert status == 200 and "moves" not in answer["item"] and answer["item"]["left"]["black|S"] == 5
    change = answer["item"]["changes"][0]
    assert (change["what"], change["from"], change["to"], change["missing"]) == ("here", "back", "main", {"black|S": 1})
    assert step("here", move=move["id"])[0] == 409


def test_a_transfer_can_be_called_off(shop):
    before = has(shop)
    move = step("move", **{"from": "north"}, to="back", pieces={"black|S": 3})[1]["item"]["moves"][0]
    assert step("undo", move=move["id"])[0] == 200 and has(shop) == before


def test_arriving_starts_a_count_where_there_was_none(shop):
    move = step("move", **{"from": "main"}, to="back", pieces={"black|M": 1})[1]["item"]["moves"][0]
    assert step("here", move=move["id"])[1]["item"]["at"]["back"]["left"] == {"black|S": 9, "black|M": 1}


@pytest.mark.parametrize(("start", "to", "given", "status"), [
    ("back", "back", {"black|S": 1}, 400), ("back", "nowhere", {"black|S": 1}, 400), ("back", "main", {}, 400), ("back", "main", {"black|S": 0}, 400),
    ("back", "main", {"black|S": -1}, 400), ("back", "main", {"red|S": 1}, 400), ("back", "main", {"black|S": 10}, 409), ("back", "main", {"black|M": 1}, 409),
])
def test_a_transfer_that_cannot_be(shop, start, to, given, status):
    before = has(shop)
    assert step("move", **{"from": start}, to=to, pieces=given)[0] == status and has(shop) == before


def test_more_cannot_arrive_than_was_sent(shop):
    move = step("move", **{"from": "back"}, to="main", pieces={"black|S": 2})[1]["item"]["moves"][0]["id"]
    assert step("here", move=move, pieces={"black|S": 3})[0] == 400 and step("here", move=move, pieces={"black|M": 1})[0] == 400


def test_no_longer_counted_is_for_every_place(shop):
    step("move", **{"from": "back"}, to="main", pieces={"black|S": 2})
    item = step("stop")[1]["item"]
    assert item["left"] == {} and item["at"]["north"]["left"] == {} and "moves" not in item
    assert stock.read_levels(shop.resource, ["polo"]) == {"polo": {}}


# ---- The list of places ----

def save(wanted, sub="aicha", **more):
    return room_call({"do": "places", "places": wanted, "rev": room_call(places="1")[1]["places"].get("rev")} | more, sub=sub)


def test_a_first_warehouse(shop):
    shop.stock.delete_item(Key={"id": places.ROW})
    assert room_call(places="1")[1] == {"places": {"list": [PLACES[0]]}}
    status, answer = save([PLACES[0], {"name": " Depot  Akwa ", "kind": "warehouse", "sends": False}])
    [main, new] = answer["places"]["list"]
    assert status == 200 and main["id"] == "main" and new["name"] == "Depot Akwa" and len(new["id"]) == 8
    assert (answer["places"]["changed"]["by"], answer["places"]["changed"]["added"]) == ("Aicha", ["Depot Akwa"])


def test_turning_sending_on_is_in_force_at_once(shop):
    assert save([*PLACES[:2], PLACES[2] | {"sends": True}])[0] == 200
    assert stock.read_levels(shop.resource, ["polo"])["polo"]["black|S"] == 14


def test_the_first_in_the_list_sends_first(shop):
    assert save([PLACES[1], PLACES[0], PLACES[2]])[0] == 200
    assert placed(shop, S=1)["places"] == ["north"]


def test_only_an_empty_place_can_be_closed(shop):
    status, answer = save(PLACES[:2])
    assert status == 409 and answer["code"] == "full"
    step("counted", place="back", pieces={"black|S": -9})
    move = step("move", **{"from": "north"}, to="back", pieces={"black|S": 1})[1]["item"]["moves"][0]["id"]
    assert save(PLACES[:2])[0] == 409
    step("undo", move=move)
    assert save(PLACES[:2])[0] == 200
    order = placed(shop, S=4)
    assert save(PLACES[:1])[0] == 409 and order_call(order, "pack")[0] == 200
    assert save(PLACES[:1])[1]["places"]["changed"]["closed"] == ["North"]


@pytest.mark.parametrize("wanted", [
    [], None, "main", [None], PLACES[1:], [PLACES[0] | {"sends": False}], [PLACES[0], PLACES[0]], [PLACES[0], {"name": "", "kind": "shop", "sends": True}],
    [PLACES[0], {"name": "x" * 41, "kind": "shop", "sends": True}], [PLACES[0], {"name": "A", "kind": "castle", "sends": True}], [PLACES[0], {"name": "A", "kind": "shop", "sends": 1}],
    [PLACES[0], *({"name": n, "kind": "shop", "sends": True} for n in ("a", "A"))], [PLACES[0], *({"name": str(n), "kind": "shop", "sends": True} for n in range(8))],
])
def test_places_that_make_no_sense(shop, wanted):
    assert save(wanted)[0] == 400


def test_two_owners_do_not_undo_each_other(shop):
    assert save(PLACES, rev="old")[0] == 409
    assert save([*PLACES, {"id": "ghost", "name": "Ghost", "kind": "shop", "sends": True}])[0] == 409


def test_who_may_change_the_places(shop):
    assert save(PLACES, sub="grace")[0] == 403 and save(PLACES, sub="sam")[0] == 200


def test_a_plan_with_one_place(shop):
    shop.resource.Table("staff").put_item(Item=terms.key("z-shopping") | {"plan": "essential"})
    status, answer = save([*PLACES, {"name": "New", "kind": "shop", "sends": True}])
    assert status == 403 and answer["code"] == "plan"
    # What was there before a smaller plan can still be put right.
    assert save([PLACES[1], PLACES[0], PLACES[2]])[0] == 200


def test_one_part_that_is_not_packed_after_all(shop):
    order = placed(shop, S=3, M=1)
    order_call(order, "pack", place="north")
    assert order_call(order, "unpack", place="main")[1]["code"] == "changed"
    assert order_call(order, "unpack", place="north")[1]["order"]["held"] == shop.saved(order)["held"]
    assert not any("packed" in h for h in shop.saved(order)["held"])
    order_call(order, "pack", place="north"), order_call(order, "pack", place="main")
    assert order_call(order, "unpack")[0] == 400
    assert order_call(order, "unpack", sub="maya", place="north")[1]["code"] == "place"
    answer = order_call(order, "unpack", sub="noel", place="north")[1]["order"]
    assert answer["status"] == "CONFIRMED" and [h.get("packed") for h in answer["held"]] == [None, True]
    assert order_call(order, "pack", place="north")[1]["order"]["status"] == "PACKED"


# ---- People who work in one place ----

def test_they_see_the_orders_of_their_place(shop):
    fill(shop, main={"black|S": 0, "black|M": 9}, north={"black|S": 9})
    north, main, both = placed(shop, S=2), placed(shop, M=1), placed(shop, S=3, M=1)
    old = shop.saved(main) | {"orderId": "20260101T000000-aaaaaaaaaaaa"}
    del old["places"]
    shop.orders.put_item(Item=old)
    mine = lambda sub: {o["orderId"] for o in listed(sub, view="send")["orders"]}  # noqa: E731
    assert mine("noel") == {north["orderId"], both["orderId"]} and mine("maya") == {main["orderId"], both["orderId"], old["orderId"]}
    assert len(mine("grace")) == 4 and mine("lost") == set()
    assert listed("noel", view="send")["counts"]["send"] == 2
    assert len(listed("noel", q=both["shipping"]["address"]["name"])["orders"]) == 2


def test_a_search_says_when_an_order_is_in_another_place(shop):
    main = placed(shop, M=1)
    number = main["orderId"].split("-")[-1][:8]
    assert listed("noel", q=number) == {"orders": [], "cut": False, "elsewhere": ["main"]}
    assert "elsewhere" not in listed("maya", q=number) and "elsewhere" not in listed("grace", q=number) and "elsewhere" not in listed("noel", q="nobody")


def test_they_pack_their_own_part(shop):
    main, both = placed(shop, M=1), placed(shop, S=3, M=1)
    assert order_call(main, "pack", sub="noel")[1]["code"] == "place"
    assert order_call(both, "pack", sub="noel", place="main")[0] == 403
    assert order_call(both, "send", sub="noel", by="carrier", carrier="DHL")[0] == 403
    assert order_call(both, "bring", sub="noel", to="main")[0] == 403
    assert order_call(both, "pack", sub="noel", place="north")[0] == 200
    assert order_call(both, "pack", sub="maya", place="main")[1]["order"]["status"] == "PACKED"
    assert order_call(both, "send", sub="noel", by="carrier", carrier="DHL")[0] == 200


def test_they_count_their_own_shelves(shop):
    assert step("arrived", sub="noel", place="main", pieces={"black|S": 1})[1]["code"] == "place"
    # Without a place it is theirs.
    assert step("arrived", sub="noel", pieces={"black|S": 1})[1]["item"]["at"]["north"]["left"]["black|S"] == 5
    assert step("stop", sub="noel")[0] == 403
    assert step("move", sub="noel", **{"from": "back"}, to="north", pieces={"black|S": 1})[0] == 403
    move = step("move", sub="noel", **{"from": "north"}, to="main", pieces={"black|S": 1})[1]["item"]["moves"][0]["id"]
    assert step("here", sub="noel", move=move)[0] == 403 and step("undo", sub="maya", move=move)[0] == 403
    assert step("here", sub="maya", move=move)[0] == 200


def test_a_role_that_is_never_for_one_place(shop):
    assert step("arrived", sub="cleo", place="main", pieces={"black|S": 1})[0] == 200
