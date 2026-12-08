import base64
import json
import urllib.parse

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

import instagram_oidc as bridge

ISSUER = "https://api.example.com/oidc/instagram"
COGNITO = "https://z-shop.auth.eu-west-3.amazoncognito.com/oauth2/idpresponse"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PUBLIC_DER = KEY.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
NOW = 1_800_000_000


class FakeInstagram:
    def __init__(self, token_reply=None, profile=None):
        self.token_reply = token_reply or {"data": [{"access_token": "IGAA-token", "user_id": "178414", "permissions": ["instagram_business_basic"]}]}
        self.profile = profile or {"id": "17841400000000001", "user_id": "178414", "username": "maison.amina", "name": "Amina Ngo"}
        self.posted = []
        self.fetched = []

    def post_form(self, url, form):
        self.posted.append((url, form))
        return self.token_reply

    def get_json(self, url):
        self.fetched.append(url)
        return self.profile


def make(ig=None):
    ig = ig or FakeInstagram()
    deps = bridge.Deps(
        issuer=ISSUER, cognito_redirect=COGNITO, client_id="cognito-client",
        client_secret=lambda: "bridge-secret", instagram_app_id="ig-app",
        instagram_secret=lambda: "ig-secret", public_key_der=lambda: PUBLIC_DER,
        sign=lambda m: KEY.sign(m, padding.PKCS1v15(), hashes.SHA256()),
        post_form=ig.post_form, get_json=ig.get_json, now=lambda: NOW,
    )
    return deps, ig


def event(method, path, query=None, headers=None, body=None, b64=False):
    raw = urllib.parse.urlencode(body) if isinstance(body, dict) else body
    if b64 and raw is not None:
        raw = base64.b64encode(raw.encode()).decode()
    return {
        "rawPath": bridge.PREFIX + path, "requestContext": {"http": {"method": method}},
        "queryStringParameters": query, "headers": headers or {}, "body": raw, "isBase64Encoded": b64,
    }


def location(res):
    assert res["statusCode"] == 302
    url = urllib.parse.urlsplit(res["headers"]["location"])
    return f"{url.scheme}://{url.netloc}{url.path}", dict(urllib.parse.parse_qsl(url.query))


def claims_of(jwt):
    header, claims, sig = jwt.split(".")
    KEY.public_key().verify(bridge.b64url_decode(sig), f"{header}.{claims}".encode(), padding.PKCS1v15(), hashes.SHA256())
    return json.loads(bridge.b64url_decode(header)), json.loads(bridge.b64url_decode(claims))


def sign_in(deps, nonce="n-123"):
    """Run authorize and callback; returns the code Cognito would post to /token."""
    start = bridge.route(deps, event("GET", "/authorize", {
        "client_id": "cognito-client", "redirect_uri": COGNITO, "response_type": "code",
        "state": "cognito-state", "nonce": nonce, "scope": "openid",
    }))
    _, ig_query = location(start)
    back = bridge.route(deps, event("GET", "/callback", {"code": "ig-code#_", "state": ig_query["state"]}))
    target, query = location(back)
    assert target == COGNITO and query["state"] == "cognito-state"
    return query["code"]


def test_discovery_and_jwks_describe_the_kms_key():
    deps, _ = make()
    doc = json.loads(bridge.route(deps, event("GET", "/.well-known/openid-configuration"))["body"])
    assert doc["issuer"] == ISSUER and doc["jwks_uri"] == f"{ISSUER}/jwks"
    key = json.loads(bridge.route(deps, event("GET", "/jwks"))["body"])["keys"][0]
    numbers = KEY.public_key().public_numbers()
    assert int.from_bytes(bridge.b64url_decode(key["n"]), "big") == numbers.n
    assert int.from_bytes(bridge.b64url_decode(key["e"]), "big") == numbers.e
    assert key["alg"] == "RS256" and key["kid"] == bridge.key_id(deps)


def test_authorize_sends_the_shopper_to_instagram_with_cognito_state_inside():
    deps, _ = make()
    res = bridge.route(deps, event("GET", "/authorize", {
        "client_id": "cognito-client", "redirect_uri": COGNITO, "response_type": "code", "state": "s1", "nonce": "n1",
    }))
    target, query = location(res)
    assert target == bridge.INSTAGRAM_AUTHORIZE
    assert query["client_id"] == "ig-app" and query["redirect_uri"] == f"{ISSUER}/callback"
    assert query["scope"] == "instagram_business_basic"
    assert bridge.unpack(query["state"]) == {"s": "s1", "n": "n1"}


@pytest.mark.parametrize("change", [
    {"redirect_uri": "https://evil.example/steal"},
    {"client_id": "someone-else"},
    {"response_type": "token"},
    {"state": ""},
])
def test_authorize_refuses_anything_but_cognito(change):
    deps, _ = make()
    query = {"client_id": "cognito-client", "redirect_uri": COGNITO, "response_type": "code", "state": "s"} | change
    res = bridge.route(deps, event("GET", "/authorize", query))
    assert res["statusCode"] == 400


def test_a_cancelled_instagram_login_returns_an_error_to_cognito():
    deps, _ = make()
    res = bridge.route(deps, event("GET", "/callback", {"error": "access_denied", "state": bridge.pack({"s": "s1"})}))
    target, query = location(res)
    assert target == COGNITO and query == {"error": "access_denied", "state": "s1"}


def test_token_swaps_the_instagram_code_for_a_signed_id_token():
    deps, ig = make()
    code = sign_in(deps)
    res = bridge.route(deps, event("POST", "/token", body={
        "grant_type": "authorization_code", "code": code, "redirect_uri": COGNITO,
        "client_id": "cognito-client", "client_secret": "bridge-secret",
    }))
    assert res["statusCode"] == 200
    body = json.loads(res["body"])
    header, claims = claims_of(body["id_token"])
    assert header["kid"] == bridge.key_id(deps)
    assert claims == {
        "iss": ISSUER, "aud": "cognito-client", "iat": NOW, "exp": NOW + 300, "nonce": "n-123",
        "sub": "instagram_17841400000000001", "name": "Amina Ngo", "preferred_username": "maison.amina",
        "email": "17841400000000001@instagram.users.invalid", "email_verified": False,
    }
    # The "#_" Instagram appends is gone, and the app secret went to Instagram only.
    url, form = ig.posted[0]
    assert url == bridge.INSTAGRAM_TOKEN and form["code"] == "ig-code" and form["client_secret"] == "ig-secret"
    assert "IGAA-token" not in res["body"]


def test_token_accepts_basic_auth_and_base64_bodies():
    deps, _ = make()
    code = sign_in(deps)
    basic = base64.b64encode(b"cognito-client:bridge-secret").decode()
    res = bridge.route(deps, event(
        "POST", "/token", headers={"Authorization": f"Basic {basic}"},
        body={"grant_type": "authorization_code", "code": code, "redirect_uri": COGNITO}, b64=True,
    ))
    assert res["statusCode"] == 200


def test_token_refuses_a_wrong_client_secret():
    deps, ig = make()
    res = bridge.route(deps, event("POST", "/token", body={
        "grant_type": "authorization_code", "code": sign_in(deps), "client_id": "cognito-client", "client_secret": "guess",
    }))
    assert res["statusCode"] == 401 and ig.posted == []


def test_token_reports_instagram_failures_as_invalid_grant():
    deps, _ = make(FakeInstagram(token_reply={"error_type": "OAuthException"}))
    res = bridge.route(deps, event("POST", "/token", body={
        "grant_type": "authorization_code", "code": sign_in(deps), "client_id": "cognito-client", "client_secret": "bridge-secret",
    }))
    assert res["statusCode"] == 400 and json.loads(res["body"]) == {"error": "invalid_grant"}


def test_userinfo_reads_the_access_token_and_rejects_forgeries():
    deps, _ = make()
    body = json.loads(bridge.route(deps, event("POST", "/token", body={
        "grant_type": "authorization_code", "code": sign_in(deps), "client_id": "cognito-client", "client_secret": "bridge-secret",
    }))["body"])
    ok = bridge.route(deps, event("GET", "/userinfo", headers={"authorization": f"Bearer {body['access_token']}"}))
    assert json.loads(ok["body"])["sub"] == "instagram_17841400000000001"

    # The ID token is for Cognito, not for userinfo; a tampered token fails the signature.
    assert bridge.route(deps, event("GET", "/userinfo", headers={"authorization": f"Bearer {body['id_token']}"}))["statusCode"] == 401
    header, claims, sig = body["access_token"].split(".")
    forged = bridge.pack(json.loads(bridge.b64url_decode(claims)) | {"sub": "instagram_1"})
    assert bridge.route(deps, event("GET", "/userinfo", headers={"authorization": f"Bearer {header}.{forged}.{sig}"}))["statusCode"] == 401


def test_userinfo_rejects_expired_tokens():
    deps, _ = make()
    token = bridge.sign_jwt(deps, {"iss": ISSUER, "aud": f"{ISSUER}/userinfo", "sub": "instagram_1", "exp": NOW - 1})
    res = bridge.route(deps, event("GET", "/userinfo", headers={"authorization": f"Bearer {token}"}))
    assert res["statusCode"] == 401
