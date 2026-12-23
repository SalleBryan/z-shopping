"""The companies that take payments, behind one small interface.

Each one shows its own page, where the shopper approves the payment, so card
numbers and wallet PINs never reach the shop. A provider can `start` a
payment, which gives the page to send the shopper to, and tell the `state` of
one. Only that answer, asked for by the server, ever makes an order paid.
To add a provider, write its class and list it in PROVIDERS.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from typing import Any, Protocol

from payment_rules import wallets


class ProviderError(Exception):
    """The provider could not be reached or refused; nothing was charged."""


@dataclass(frozen=True)
class Started:
    id: str
    url: str


@dataclass(frozen=True)
class State:
    """state: paid, failed, processing (the shopper approved, wait) or open (nothing happened yet)."""

    state: str
    amount: str | None = None
    currency: str | None = None
    reason: str | None = None


class Provider(Protocol):
    # How long its page can be paid on.
    page_minutes: int

    def start(self, order: dict[str, Any], payment: dict[str, Any], return_url: str) -> Started: ...
    def state(self, payment_id: str) -> State: ...
    def id_in(self, notice: Any) -> str | None:
        """The payment a notification is about."""


Send = Callable[[urllib.request.Request], dict[str, Any]]


def _send(request: urllib.request.Request) -> dict[str, Any]:
    try:
        with urllib.request.urlopen(request, timeout=8) as res:  # noqa: S310 (fixed https URLs)
            return json.loads(res.read())
    except urllib.error.HTTPError as exc:
        # The status says enough; the body could repeat what was sent.
        raise ProviderError(f"{request.host} answered {exc.code}") from exc
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise ProviderError(f"{request.host} did not answer properly") from exc


class PawaPay:
    """Mobile money across Africa: https://docs.pawapay.io/v2/docs/payment_page"""

    page_minutes = 15
    HOSTS = {"sandbox": "https://api.sandbox.pawapay.io", "live": "https://api.pawapay.io"}
    STATES = {"COMPLETED": "paid", "FAILED": "failed"}
    REASONS = {"PAYER_LIMIT_REACHED": "limit", "INSUFFICIENT_BALANCE": "balance", "PAYMENT_NOT_APPROVED": "declined"}

    def __init__(self, mode: str, secret: Callable[[], str], send: Send = _send) -> None:
        self.host, self.secret, self.send = self.HOSTS[mode], secret, send

    def _request(self, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        return self.send(urllib.request.Request(
            self.host + path,
            data=None if body is None else json.dumps(body).encode(),
            headers={"authorization": f"Bearer {self.secret()}", "content-type": "application/json"},
        ))

    def start(self, order: dict[str, Any], payment: dict[str, Any], return_url: str) -> Started:
        payment_id = str(uuid.uuid4())
        answer = self._request("/v2/paymentpage", {
            "depositId": payment_id,
            "returnUrl": return_url,
            "amountDetails": {"amount": payment["amount"], "currency": payment["currency"]},
            "country": wallets()[payment["country"]]["code"],
            "language": "FR" if order.get("locale") == "fr" else "EN",
            "reason": f"Order {order['orderId'][-12:].upper()}",
        })
        url = answer.get("redirectUrl")
        if not isinstance(url, str) or not url.startswith("https://"):
            raise ProviderError(f"pawaPay refused: {(answer.get('failureReason') or {}).get('failureCode', 'no page')}")
        return Started(payment_id, url)

    def state(self, payment_id: str) -> State:
        answer = self._request(f"/v2/deposits/{urllib.parse.quote(payment_id)}")
        if answer.get("status") != "FOUND":
            return State("open")
        deposit = answer["data"]
        failure = (deposit.get("failureReason") or {}).get("failureCode")
        return State(
            self.STATES.get(deposit["status"], "processing"), deposit.get("amount"), deposit.get("currency"),
            self.REASONS.get(failure) if failure else None,
        )

    def id_in(self, notice: Any) -> str | None:
        return notice.get("depositId") if isinstance(notice, dict) else None


class Stripe:
    """Cards, and the wallets on top of them, through Stripe Checkout: https://docs.stripe.com/payments/checkout"""

    HOST = "https://api.stripe.com"
    # The shortest Stripe allows is 30, counted from when it gets the request.
    page_minutes = 31
    # Stripe counts in the smallest unit, which is not a hundredth for these.
    # https://docs.stripe.com/currencies
    WHOLE = frozenset("BIF CLP DJF GNF JPY KMF KRW MGA PYG RWF UGX VND VUV XAF XOF XPF".split())
    THOUSANDTHS = frozenset("BHD JOD KWD OMR TND".split())

    def __init__(self, mode: str, secret: Callable[[], str], send: Send = _send) -> None:
        self.mode, self.secret, self.send = mode, secret, send

    def _units(self, currency: str) -> int:
        return 1 if currency in self.WHOLE else 1000 if currency in self.THOUSANDTHS else 100

    def _request(self, path: str, form: dict[str, str] | None = None) -> dict[str, Any]:
        key = self.secret()
        if self.mode == "sandbox" and "_live_" in key:
            raise ProviderError("A live Stripe key is stored, but the shop is set to test payments")
        return self.send(urllib.request.Request(
            self.HOST + path,
            data=None if form is None else urllib.parse.urlencode(form).encode(),
            headers={"authorization": f"Bearer {key}", "content-type": "application/x-www-form-urlencoded"},
        ))

    def start(self, order: dict[str, Any], payment: dict[str, Any], return_url: str) -> Started:
        currency = payment["currency"]
        session = self._request("/v1/checkout/sessions", {
            "mode": "payment",
            "line_items[0][quantity]": "1",
            "line_items[0][price_data][currency]": currency.lower(),
            "line_items[0][price_data][unit_amount]": str(round(float(payment["amount"]) * self._units(currency))),
            "line_items[0][price_data][product_data][name]": f"Order {order['orderId'][-12:].upper()}",
            "client_reference_id": order["orderId"],
            "expires_at": str(int(time.time()) + self.page_minutes * 60),
            "success_url": return_url,
            "cancel_url": return_url,
        })
        if not str(session.get("url", "")).startswith("https://"):
            raise ProviderError("Stripe gave no payment page")
        return Started(session["id"], session["url"])

    def state(self, payment_id: str) -> State:
        session = self._request(f"/v1/checkout/sessions/{urllib.parse.quote(payment_id)}")
        currency = str(session["currency"]).upper()
        amount = str(session["amount_total"] / self._units(currency))
        if session["payment_status"] == "paid":
            return State("paid", amount, currency)
        known = {"open": "open", "expired": "failed"}
        return State(known.get(session["status"], "processing"), amount, currency)

    def id_in(self, notice: Any) -> str | None:
        try:
            return notice["data"]["object"]["id"]
        except (KeyError, TypeError):
            return None


PROVIDERS: dict[str, Callable[[str, Callable[[], str]], Provider]] = {"pawapay": PawaPay, "stripe": Stripe}


def configured() -> dict[str, str]:
    """The providers this shop has turned on, with their mode: {"pawapay": "sandbox"}."""
    return json.loads(os.environ.get("PAYMENT_PROVIDERS", "{}"))


@cache
def provider(name: str) -> Provider:
    mode = configured().get(name)
    if mode is None:
        raise ProviderError(f"{name} is not set up")

    @cache
    def secret() -> str:
        import boto3

        return boto3.client("secretsmanager").get_secret_value(SecretId=f"{os.environ['SHOP']}/{name}-key")["SecretString"].strip()

    return PROVIDERS[name](mode, secret)
