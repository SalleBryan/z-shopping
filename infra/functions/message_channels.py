"""The ways a message reaches a phone, behind one small interface.

Each channel can `send` one message and gives the carrier's own id for it, or
raises NotSent. To add one, write its class, list it in CHANNELS and describe
it in web/src/data/messages.json.
"""

from __future__ import annotations

import json
import os
import unicodedata
import urllib.error
import urllib.request
from collections.abc import Callable
from functools import cache
from typing import Any, Protocol

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from message_rules import compose, locale_of, template, values
from updates import channels


class NotSent(Exception):
    """Refused or no answer. Never says the number, since this ends up in a log."""


class Channel(Protocol):
    def send(self, phone: str, event: str, order: dict[str, Any]) -> str: ...


# The letters a phone takes at 160 a message; any other cuts it to 70, so it costs twice as much (3GPP TS 23.038).
GSM = frozenset("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà")


def plain(text: str) -> str:
    """The text with an accent left out where it would make the message longer to send: a shop's own name may have one."""
    return "".join(c if c in GSM else "".join(p for p in unicodedata.normalize("NFKD", c) if not unicodedata.combining(p)) for c in text)


class Sms:
    """Text messages through Amazon SNS, from the shop's name where the country allows it."""

    def __init__(self, sender: str, _secret: Callable[[], str], client: Any = None) -> None:
        self.sender, self.client = sender, client or boto3.client("sns")

    def send(self, phone: str, event: str, order: dict[str, Any]) -> str:
        def text(value: str) -> dict[str, str]:
            return {"DataType": "String", "StringValue": value}

        try:
            return self.client.publish(PhoneNumber=phone, Message=plain(compose(event, order)), MessageAttributes={
                "AWS.SNS.SMS.SMSType": text("Transactional"), "AWS.SNS.SMS.SenderID": text(self.sender),
            })["MessageId"]
        except ClientError as exc:
            raise NotSent(f"SNS: {exc.response['Error']['Code']}") from exc
        except BotoCoreError as exc:
            raise NotSent(f"SNS: {type(exc).__name__}") from exc


def template_name(event: str) -> str:
    return f"order_{event}"


def placeholders(text: str) -> tuple[str, list[str]]:
    """A text with WhatsApp's {{1}}, {{2}}..., and which value each one is."""
    names = [part.split("}")[0] for part in text.split("{")[1:]]
    for place, name in enumerate(names, 1):
        text = text.replace(f"{{{name}}}", f"{{{{{place}}}}}")
    return text, names


class WhatsApp:
    """WhatsApp Business through Meta's Cloud API.

    A shop may only write first with a template Meta has approved, so the
    message is named here and its text is the one approved
    (infra/scripts/message_templates.py prints them all).
    https://developers.facebook.com/documentation/business-messaging/whatsapp/
    """

    API = "https://graph.facebook.com/v27.0"

    def __init__(self, sender: str, secret: Callable[[], str], send: Callable[[urllib.request.Request], Any] | None = None) -> None:
        self.sender, self.secret, self.post = sender, secret, send or self._post

    @staticmethod
    def _post(request: urllib.request.Request) -> Any:
        try:
            with urllib.request.urlopen(request, timeout=8) as res:  # noqa: S310 (a fixed https URL)
                return json.loads(res.read())
        except urllib.error.HTTPError as exc:
            try:
                code = json.loads(exc.read())["error"]["code"]
            except (ValueError, KeyError, TypeError):
                code = "?"
            raise NotSent(f"WhatsApp answered {exc.code}, error {code}") from exc
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            raise NotSent("WhatsApp did not answer properly") from exc

    def send(self, phone: str, event: str, order: dict[str, Any]) -> str:
        locale, filled = locale_of(order), values(order)
        _, names = placeholders(template(event, locale))
        answer = self.post(urllib.request.Request(
            f"{self.API}/{self.sender}/messages",
            data=json.dumps({
                "messaging_product": "whatsapp", "recipient_type": "individual", "to": phone, "type": "template",
                "template": {
                    "name": template_name(event), "language": {"code": locale},
                    "components": [{"type": "body", "parameters": [{"type": "text", "text": filled[name]} for name in names]}],
                },
            }).encode(),
            headers={"authorization": f"Bearer {self.secret()}", "content-type": "application/json"},
        ))
        try:
            return answer["messages"][0]["id"]
        except (KeyError, IndexError, TypeError) as exc:
            raise NotSent("WhatsApp gave no message id") from exc


CHANNELS: dict[str, Callable[[str, Callable[[], str]], Channel]] = {"sms": Sms, "whatsapp": WhatsApp}


@cache
def channel(name: str) -> Channel:
    sender = channels().get(name)
    if sender is None:
        raise NotSent(f"{name} is not set up")

    @cache
    def secret() -> str:
        return boto3.client("secretsmanager").get_secret_value(SecretId=f"{os.environ['SHOP']}/{name}-token")["SecretString"].strip()

    return CHANNELS[name](sender, secret)
