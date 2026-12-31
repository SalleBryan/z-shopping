"""Messages about orders, against a simulated DynamoDB so its conditions are the real ones."""

import json
import sys
from datetime import UTC, date, datetime, timedelta

import boto3
import pytest
from boto3.dynamodb.types import TypeSerializer
from botocore.exceptions import ClientError

import common
import message_channels
import message_rules
import messages
import return_rules
import updates
from conftest import DATA
from message_channels import GSM, NotSent, Sms, WhatsApp, placeholders, plain
from message_rules import about_order
from scripts import message as by_hand
from scripts.message_templates import templates
from test_orders import event
from test_stock import shop  # noqa: F401  (a fixture)

EVENTS = ("confirmed", "sent", "late", "delivered", "cancelled")
SMS = {"channel": "sms", "phone": "+237671234567"}


class Phone:
    """A channel that keeps what it was asked to send."""

    def __init__(self):
        self.got, self.broken = [], 0

    def send(self, phone, said):
        if self.broken:
            self.broken -= 1
            raise NotSent("no answer")
        self.got.append((phone, said.name.removeprefix("order_"), said.values["order"]))
        return f"id-{len(self.got)}"


@pytest.fixture
def talk(shop, monkeypatch):  # noqa: F811
    """The shop from test_stock, with messages on; gives (shop, phone)."""
    phone, text = Phone(), {"AttributeType": "S"}
    monkeypatch.setenv("MESSAGES_TABLE", "messages")
    monkeypatch.setenv("MESSAGE_CHANNELS", '{"sms":"ZSHOP"}')
    monkeypatch.setattr(messages, "channel", lambda _name: phone)
    shop.resource.create_table(
        TableName="messages", BillingMode="PAY_PER_REQUEST",
        KeySchema=[{"AttributeName": "orderId", "KeyType": "HASH"}, {"AttributeName": "event", "KeyType": "RANGE"}],
        AttributeDefinitions=[{"AttributeName": n} | text for n in ("orderId", "event", "queue", "dueAt")],
        GlobalSecondaryIndexes=[{
            "IndexName": "queue", "Projection": {"ProjectionType": "ALL"},
            "KeySchema": [{"AttributeName": "queue", "KeyType": "HASH"}, {"AttributeName": "dueAt", "KeyType": "RANGE"}],
        }],
    )
    return shop, phone


def move(shop, order, status, before=None, **more):  # noqa: F811
    """Save an order in a new status and give the stream's record of it."""
    now = datetime.now(UTC).isoformat()
    after = order | {"status": status, "history": [*order.get("history", []), {"status": status, "at": now}]} | more
    shop.orders.put_item(Item=after)
    return after, record(after, before)


def record(after, before=None):
    write = TypeSerializer().serialize
    images = {"NewImage": after, "OldImage": before} if before else {"NewImage": after}
    return {"dynamodb": {k: {n: write(v) for n, v in image.items()} for k, image in images.items()}}


def an_order(shop, **more):  # noqa: F811
    return shop.saved(shop.order(payment="card")[1]) | {"updates": SMS} | more


def row(shop, order, name):  # noqa: F811
    return shop.resource.Table("messages").get_item(Key={"orderId": order["orderId"], "event": name}).get("Item")


def run(*records):
    return messages.handler({"Records": list(records)} if records else {}, None)


def names(phone):
    return [name for _, name, _ in phone.got]


def test_each_step_sends_its_message_once(talk):
    shop, phone = talk
    order = an_order(shop)
    for before, status in (("PENDING_PAYMENT", "PAID"), ("PAID", "PACKED"), ("PACKED", "SHIPPED"), ("SHIPPED", "DELIVERED")):
        old = order | {"status": before}
        order, change = move(shop, order, status, old)
        run(change)
        run(change)  # The stream may give a change twice.
    assert names(phone) == ["confirmed", "sent", "delivered"]
    assert phone.got[0][0] == SMS["phone"]
    sent = row(shop, order, "sent")
    assert (sent["state"], sent["channel"], sent["carrierId"]) == ("sent", "sms", "id-2") and "queue" not in sent
    # The number is only on the order.
    assert SMS["phone"] not in json.dumps(shop.resource.Table("messages").scan()["Items"], default=str)


def test_a_step_taken_back_is_no_news(talk):
    shop, phone = talk
    confirmed_, _ = move(shop, an_order(shop, updates=None), "PAID")
    packed, _ = move(shop, confirmed_, "PACKED", updates=SMS)
    run(record(packed | {"status": "PAID", "history": packed["history"][:-1]}, packed))
    assert names(phone) == []


def test_nobody_gets_a_message_without_asking(talk):
    shop, phone = talk
    order = an_order(shop)
    del order["updates"]
    order, change = move(shop, order, "PAID", order)
    run(change)
    assert phone.got == [] and row(shop, order, "confirmed") is None


def test_changes_that_are_not_a_new_status_send_nothing(talk):
    shop, phone = talk
    order = an_order(shop, status="SHIPPED")
    run(record(order | {"handover": {"code": "1"}}, order))
    run(record({"userId": "courier#x", "orderId": "link", "tries": 1}))
    assert phone.got == [] and shop.resource.Table("messages").scan()["Count"] == 0


def test_an_order_paid_on_delivery_is_confirmed_as_soon_as_it_is_placed(talk):
    shop, phone = talk
    order = shop.saved(shop.order(payment="cash")[1]) | {"updates": SMS}
    shop.orders.put_item(Item=order)
    run(record(order))
    assert names(phone) == ["confirmed"]


def confirmed(shop, **more):  # noqa: F811
    """An order confirmed long enough ago to be late now."""
    order = an_order(shop, **more) | {"status": "SHIPPED"}
    order["history"] = [{"status": "PAID", "at": (datetime.now(UTC) - timedelta(days=60)).isoformat()}]
    shop.orders.put_item(Item=order)
    run(record(order | {"status": "PAID"}))
    return order


def test_a_late_order_is_told_about_once(talk):
    shop, phone = talk
    order = confirmed(shop)
    assert row(shop, order, "late")["state"] == "planned"
    assert run()["sent"] == 1 and run()["sent"] == 0
    assert names(phone) == ["late"]


def test_an_order_not_late_yet_waits(talk):
    shop, phone = talk
    order, change = move(shop, an_order(shop), "PAID")
    run(change)
    assert set(run().values()) == {0} and row(shop, order, "late")["queue"] == "open"
    assert names(phone) == ["confirmed"]


@pytest.mark.parametrize("change", [{"status": "DELIVERED"}, {"status": "CANCELLED"}, {"updates": None}])
def test_nothing_is_said_late_once_it_arrived_or_was_stopped(talk, change):
    shop, phone = talk
    order = confirmed(shop)
    shop.orders.put_item(Item={k: v for k, v in (order | change).items() if v is not None})
    assert run()["skipped"] == 1
    assert phone.got == [] and row(shop, order, "late")["state"] == "skipped"


def later(shop, order, name):  # noqa: F811
    """Let the wait before another try pass."""
    table = shop.resource.Table("messages")
    table.put_item(Item=row(shop, order, name) | {"dueAt": (datetime.now(UTC) - timedelta(minutes=1)).isoformat()})


def test_a_message_that_could_not_be_sent_is_tried_again(talk):
    shop, phone = talk
    phone.broken = 1
    order, change = move(shop, an_order(shop), "PAID")
    run(change)
    assert phone.got == [] and run()["sent"] == 0, "not at once"
    later(shop, order, "confirmed")
    assert run()["sent"] == 1 and names(phone) == ["confirmed"]


def test_it_gives_up_after_three_tries(talk):
    shop, phone = talk
    phone.broken = 9
    order, change = move(shop, an_order(shop), "PAID")
    run(change)
    for _ in range(2):
        later(shop, order, "confirmed")
        run()
    assert row(shop, order, "confirmed")["state"] == "failed" and phone.broken == 6
    assert set(run().values()) == {0}


def test_two_runs_at_once_send_one_message(talk):
    shop, phone = talk
    order = confirmed(shop)
    item, now = row(shop, order, "late"), datetime.now(UTC)
    assert messages.deliver(shop.resource, item, now) == "sent"
    assert messages.deliver(shop.resource, item, now) == "waiting"
    assert names(phone) == ["late"]


# Choosing them

def choose(order, wanted, sub="user-1"):
    result = updates.handler(event("POST", {"updates": wanted}, sub=sub, order_id=order["orderId"]), None)
    return result["statusCode"], json.loads(result["body"])


def test_updates_can_be_chosen_changed_and_stopped(talk):
    shop, _ = talk
    order = shop.order(payment="card")[1]
    status, body = choose(order, {"channel": "sms", "phone": "06 12 34 56 78"})
    assert (status, body["order"]["updates"]) == (200, {"channel": "sms", "phone": "+33612345678"})
    assert choose(order, SMS)[1]["order"]["updates"] == SMS
    assert "updates" not in choose(order, None)[1]["order"] and "updates" not in shop.saved(order)
    assert shop.saved(order)["totalCents"] == order["totalCents"]


@pytest.mark.parametrize("wanted", ["sms", {}, {"channel": "whatsapp", "phone": "+237671234567"}, {"channel": "sms"}, {"channel": "sms", "phone": 5}, {"channel": "sms", "phone": "12"}, {"channel": ["sms"], "phone": "+237671234567"}])
def test_odd_choices_are_refused(talk, wanted):
    shop, _ = talk
    order = shop.order(payment="card")[1]
    assert choose(order, wanted)[0] == 400
    assert "updates" not in shop.saved(order)


def test_only_the_customer_can_choose(talk):
    shop, _ = talk
    order = shop.order(payment="card")[1]
    assert choose(order, SMS, sub="user-2")[0] == 404
    assert choose(order, SMS, sub=None)[0] == 401
    assert choose({"orderId": "../x"}, SMS)[0] == 404


def test_updates_can_be_asked_for_at_checkout(talk):
    import orders
    from test_orders import body, line

    shop, _ = talk
    placed = orders.handler(event("POST", body([line(quantity=1)], updates=SMS)), None)
    assert json.loads(placed["body"])["updates"] == SMS
    refused = orders.handler(event("POST", body([line(quantity=1)], updates={"channel": "fax", "phone": "1"})), None)
    assert refused["statusCode"] == 400 and shop.left() == 2


# What they say

@pytest.fixture(params=["z-shopping", "maison-sanaga"])
def any_shop(request, monkeypatch):
    monkeypatch.setenv("SHOP_RULES", str(DATA.parent / "shops" / request.param))
    common.shop_file.cache_clear()
    yield request.param
    common.shop_file.cache_clear()


ORDER = {"orderId": "20261223T101500-a1b2c3d4e5f6", "status": "PAID"}


def test_every_message_is_short_and_plain_enough_for_any_phone(any_shop):
    assert set(message_rules.events()) == set(EVENTS)
    for locale in common.shop_settings()["locales"]:
        for name in EVENTS:
            text = message_rules.compose(name, ORDER | {"locale": locale["id"]})
            assert set(text) <= GSM, (name, locale["id"], set(text) - GSM)
            # Two parts of 153 at most, since every part is paid for.
            assert len(text) <= 306, (name, locale["id"], len(text))
            assert "A1B2C3D4" in text and f"/{locale['id']}/account/order/?id={ORDER['orderId']}" in text


def test_a_name_with_accents_does_not_make_a_message_dearer():
    assert plain("Façon Zoë, été à Yaoundé") == "Facon Zoe, été à Yaoundé"


def test_what_is_said_about_a_return_is_too(any_shop):
    moved_by_the_shop = {name for name, step in return_rules.steps().items() if name not in ("REQUESTED", "CANCELLED")}
    assert set(message_rules._file("messages.json")["returns"]) == moved_by_the_shop
    for locale in common.shop_settings()["locales"]:
        for name in moved_by_the_shop:
            text = message_rules.compose_return(name, ORDER | {"locale": locale["id"]})
            assert set(text) <= GSM and len(text) <= 306, (name, locale["id"], set(text) - GSM, len(text))


def test_templates_are_ones_whatsapp_takes(any_shop):
    made = templates()
    alerts = {"alert_back": 4, "alert_price": 5}
    assert len(made) == (len(EVENTS) + len(alerts)) * len(common.shop_settings()["locales"])
    for item in made:
        body = item["components"][0]
        assert not body["text"].startswith("{") and not body["text"].endswith("}")
        assert body["text"].count("{{") == len(body["example"]["body_text"][0]) == alerts.get(item["name"], 3)
        assert item["category"] == ("marketing" if item["name"] in alerts else "utility")
        assert "{{1}}" in body["text"] and len(body["text"]) <= 1024


def test_an_unknown_language_gets_the_shops_first(any_shop):
    first = common.shop_settings()["locales"][0]["id"]
    assert f"/{first}/account/" in message_rules.compose("sent", ORDER | {"locale": "xx"})
    assert f"/{first}/account/" in message_rules.compose("sent", ORDER)


@pytest.mark.parametrize("case", json.loads((DATA.parent / "lib" / "delivery.cases.json").read_text(encoding="utf-8"))["cases"])
def test_the_last_promised_day_is_the_one_the_site_shows(case):
    since = datetime.fromisoformat(case["since"]).replace(hour=12, tzinfo=UTC)
    assert message_rules.last_day(since, case["days"], case["country"]).date() == date.fromisoformat(case["last"])


def test_late_starts_the_day_after(talk):
    order = {"history": [{"status": "PENDING_PAYMENT", "at": "2026-11-30T10:00:00+00:00"}, {"status": "PAID", "at": "2026-12-01T10:00:00+00:00"}],
             "shipping": {"days": [3, 5], "address": {"country": "FR"}}}
    assert message_rules.late_from(order) == datetime(2026, 12, 9, 11, tzinfo=UTC), "noon in France"
    assert message_rules.late_from(order | {"history": order["history"][:1]}) is None
    assert message_rules.late_from({"history": order["history"], "shipping": {"address": {"country": "FR"}}}) is None


@pytest.mark.parametrize(("country", "since", "utc"), [
    ("CM", "2026-12-01T10:00:00", "2026-12-03T11:00:00"),
    ("US", "2026-12-01T18:00:00", "2026-12-03T17:00:00"),
    # Already the 2nd in Australia, and noon there is early in the UTC day.
    ("AU", "2026-12-01T20:00:00", "2026-12-04T02:00:00"),
])
def test_late_goes_by_the_clock_where_the_parcel_is_going(country, since, utc):
    order = {"history": [{"status": "PAID", "at": f"{since}+00:00"}], "shipping": {"days": [1, 1], "address": {"country": country}}}
    late = message_rules.late_from(order)
    assert abs(late - datetime.fromisoformat(f"{utc}+00:00")) <= timedelta(hours=1.5)
    assert late.hour == 12


# How they are sent

def test_whatsapp_is_asked_with_the_approved_template():
    asked = []

    def send(request):
        asked.append(request)
        return {"messages": [{"id": "wamid.1"}]}

    assert WhatsApp("106", lambda: "a-token", send).send("+237671234567", about_order("sent", ORDER | {"locale": "fr"})) == "wamid.1"
    request, sent = asked[0], json.loads(asked[0].data)
    assert request.full_url == "https://graph.facebook.com/v27.0/106/messages"
    assert request.get_header("Authorization") == "Bearer a-token"
    assert (sent["to"], sent["type"]) == ("+237671234567", "template")
    assert (sent["template"]["name"], sent["template"]["language"]) == ("order_sent", {"code": "fr"})
    values = [p["text"] for p in sent["template"]["components"][0]["parameters"]]
    # Filled in the way WhatsApp does, it is the very text a text message would carry.
    text, _ = placeholders(message_rules.template("sent", "fr"))
    for place, value in enumerate(values, 1):
        text = text.replace(f"{{{{{place}}}}}", value)
    assert text == message_rules.compose("sent", ORDER | {"locale": "fr"})


def test_whatsapp_without_an_id_was_not_sent():
    with pytest.raises(NotSent):
        WhatsApp("106", lambda: "t", lambda _r: {"error": {}}).send("+1", about_order("sent", ORDER))


def test_sms_goes_out_under_the_shops_name():
    class Client:
        def publish(self, **asked):
            self.asked = asked
            return {"MessageId": "m-1"}

    client = Client()
    assert Sms("ZSHOP", lambda: "", client).send("+237671234567", about_order("late", ORDER)) == "m-1"
    assert client.asked["PhoneNumber"] == "+237671234567" and "late" in client.asked["Message"]
    kinds = {k: v["StringValue"] for k, v in client.asked["MessageAttributes"].items()}
    assert kinds == {"AWS.SNS.SMS.SMSType": "Transactional", "AWS.SNS.SMS.SenderID": "ZSHOP"}


def test_a_refusal_never_says_the_number():
    class Client:
        def publish(self, **asked):
            raise ClientError({"Error": {"Code": "InvalidParameter", "Message": f"Bad {asked['PhoneNumber']}"}}, "Publish")

    with pytest.raises(NotSent) as refused:
        Sms("ZSHOP", lambda: "", Client()).send("+237671234567", about_order("late", ORDER))
    assert "237" not in str(refused.value)


def test_a_channel_turned_off_since_sends_nothing(monkeypatch):
    monkeypatch.setenv("MESSAGE_CHANNELS", "{}")
    message_channels.channel.cache_clear()
    with pytest.raises(NotSent):
        message_channels.channel("sms")


def test_the_command_writes_a_message_to_send_by_hand(talk, monkeypatch, capsys):
    shop, _ = talk
    order = shop.order(payment="cash")[1]
    saved = shop.saved(order)
    saved["shipping"]["address"]["phone"] = "+33612345678"
    shop.orders.put_item(Item=saved)
    start = ["message", "--table", "orders", "--order", message_rules.number(order)]
    monkeypatch.setattr(sys, "argv", start)
    by_hand.main()
    text, link = capsys.readouterr().out.strip().split("\n")
    assert "is confirmed" in text and "stop these messages" not in text
    assert link.startswith("https://wa.me/33612345678?text=Your%20Z-Shopping%20order")
    monkeypatch.setattr(sys, "argv", [*start, "--event", "late"])
    by_hand.main()
    assert "running late" in capsys.readouterr().out
    monkeypatch.setattr(sys, "argv", [*start, "--event", "delivered"])
    with pytest.raises(SystemExit):
        by_hand.main()
