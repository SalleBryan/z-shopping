"""Instagram sign-in for Cognito: a small OpenID Connect provider in front of
Instagram's OAuth login.

Cognito can federate any OIDC provider, but Instagram's login (the Instagram
API with Instagram Login) is plain OAuth 2: no ID token and no signing keys.
This function speaks OIDC to Cognito and OAuth to Instagram:

    GET  /oidc/instagram/.well-known/openid-configuration
    GET  /oidc/instagram/jwks         public key for the tokens it signs
    GET  /oidc/instagram/authorize    Cognito sends the shopper here; on to Instagram
    GET  /oidc/instagram/callback     Instagram sends them back; on to Cognito
    POST /oidc/instagram/token        Cognito swaps the code for an ID token
    GET  /oidc/instagram/userinfo     Cognito reads the profile

Nothing is stored: Cognito's state and nonce ride inside Instagram's state
and inside the code handed back to Cognito. Tokens are signed with an
asymmetric KMS key, so no private key exists outside KMS. Only Cognito's own
redirect URL is accepted, and Cognito must authenticate to the token
endpoint with the client secret the stack generated.

Instagram only lets business and creator accounts sign in, and it shares no
email address, so the bridge gives each account a placeholder address on the
reserved .invalid domain, marked unverified.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable

from common import logger

PREFIX = "/oidc/instagram"
TOKEN_TTL = 300
INSTAGRAM_AUTHORIZE = "https://www.instagram.com/oauth/authorize"
INSTAGRAM_TOKEN = "https://api.instagram.com/oauth/access_token"
INSTAGRAM_ME = "https://graph.instagram.com/v21.0/me"
INSTAGRAM_SCOPE = "instagram_business_basic"
PLACEHOLDER_DOMAIN = "instagram.users.invalid"
SHA256_DIGEST_INFO = bytes.fromhex("3031300d060960864801650304020105000420")


# Encoding helpers ------------------------------------------------------------

def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def b64url_decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def pack(value: dict[str, Any]) -> str:
    return b64url(json.dumps(value, separators=(",", ":")).encode())


def unpack(text: str) -> dict[str, Any]:
    try:
        value = json.loads(b64url_decode(text))
    except (ValueError, json.JSONDecodeError) as exc:
        raise ValueError("malformed") from exc
    if not isinstance(value, dict):
        raise ValueError("malformed")
    return value


def _der_read(data: bytes, pos: int) -> tuple[int, bytes, int]:
    """One DER element: (tag, contents, position after it)."""
    tag = data[pos]
    length = data[pos + 1]
    pos += 2
    if length & 0x80:
        count = length & 0x7F
        length = int.from_bytes(data[pos:pos + count], "big")
        pos += count
    return tag, data[pos:pos + length], pos + length


def rsa_numbers(spki_der: bytes) -> tuple[int, int]:
    """(n, e) from a SubjectPublicKeyInfo, as KMS GetPublicKey returns it."""
    _, spki, _ = _der_read(spki_der, 0)
    _, _, pos = _der_read(spki, 0)  # AlgorithmIdentifier
    _, bit_string, _ = _der_read(spki, pos)
    _, rsa_key, _ = _der_read(bit_string[1:], 0)  # skip the unused-bits byte
    _, modulus, pos = _der_read(rsa_key, 0)
    _, exponent, _ = _der_read(rsa_key, pos)
    return int.from_bytes(modulus, "big"), int.from_bytes(exponent, "big")


def rs256_valid(signing_input: bytes, signature: bytes, n: int, e: int) -> bool:
    """RSASSA-PKCS1-v1_5 with SHA-256, checked with the public key only."""
    size = (n.bit_length() + 7) // 8
    if len(signature) != size:
        return False
    decoded = pow(int.from_bytes(signature, "big"), e, n).to_bytes(size, "big")
    digest = SHA256_DIGEST_INFO + hashlib.sha256(signing_input).digest()
    expected = b"\x00\x01" + b"\xff" * (size - len(digest) - 3) + b"\x00" + digest
    return hmac.compare_digest(decoded, expected)


# Dependencies (real AWS and HTTP by default, replaced in tests) -------------

@dataclass
class Deps:
    issuer: str
    cognito_redirect: str
    client_id: str
    client_secret: Callable[[], str]
    instagram_app_id: str
    instagram_secret: Callable[[], str]
    public_key_der: Callable[[], bytes]
    sign: Callable[[bytes], bytes]
    post_form: Callable[[str, dict[str, str]], dict[str, Any]]
    get_json: Callable[[str], dict[str, Any]]
    now: Callable[[], float] = time.time


def _http(request: urllib.request.Request) -> dict[str, Any]:
    try:
        with urllib.request.urlopen(request, timeout=5) as res:  # noqa: S310 (fixed https URLs)
            return json.loads(res.read())
    except urllib.error.HTTPError as exc:
        # Instagram explains failures in the body; keep its error type, not the token.
        try:
            detail = json.loads(exc.read()).get("error_type", "")
        except (ValueError, AttributeError):
            detail = ""
        raise UpstreamError(f"Instagram answered {exc.code} {detail}".strip()) from exc


class UpstreamError(Exception):
    pass


def _default_deps() -> Deps:
    import boto3

    kms = boto3.client("kms")
    secrets = boto3.client("secretsmanager")
    key_id = os.environ["KMS_KEY_ID"]
    cache: dict[str, Any] = {}

    def secret(name: str) -> Callable[[], str]:
        def read() -> str:
            if name not in cache:
                cache[name] = secrets.get_secret_value(SecretId=name)["SecretString"]
            return cache[name]
        return read

    def public_key() -> bytes:
        if "public" not in cache:
            cache["public"] = kms.get_public_key(KeyId=key_id)["PublicKey"]
        return cache["public"]

    def sign(message: bytes) -> bytes:
        return kms.sign(
            KeyId=key_id, Message=message, MessageType="RAW", SigningAlgorithm="RSASSA_PKCS1_V1_5_SHA_256"
        )["Signature"]

    def post_form(url: str, form: dict[str, str]) -> dict[str, Any]:
        data = urllib.parse.urlencode(form).encode()
        return _http(urllib.request.Request(url, data=data, method="POST", headers={"content-type": "application/x-www-form-urlencoded"}))

    def get_json(url: str) -> dict[str, Any]:
        return _http(urllib.request.Request(url, method="GET"))

    return Deps(
        issuer=os.environ["ISSUER"],
        cognito_redirect=os.environ["COGNITO_REDIRECT_URI"],
        client_id=os.environ["CLIENT_ID"],
        client_secret=secret(os.environ["CLIENT_SECRET_ARN"]),
        instagram_app_id=os.environ["INSTAGRAM_APP_ID"],
        instagram_secret=secret(os.environ["INSTAGRAM_SECRET_NAME"]),
        public_key_der=public_key,
        sign=sign,
        post_form=post_form,
        get_json=get_json,
    )


# Tokens ---------------------------------------------------------------------

def key_id(deps: Deps) -> str:
    return hashlib.sha256(deps.public_key_der()).hexdigest()[:16]


def sign_jwt(deps: Deps, claims: dict[str, Any], typ: str = "JWT") -> str:
    header = {"alg": "RS256", "typ": typ, "kid": key_id(deps)}
    signing_input = f"{pack(header)}.{pack(claims)}".encode()
    return f"{signing_input.decode()}.{b64url(deps.sign(signing_input))}"


def verify_jwt(deps: Deps, token: str, audience: str) -> dict[str, Any] | None:
    try:
        header_b64, claims_b64, sig_b64 = token.split(".")
        header, claims = unpack(header_b64), unpack(claims_b64)
        signature = b64url_decode(sig_b64)
    except ValueError:
        return None
    if header.get("alg") != "RS256":
        return None
    n, e = rsa_numbers(deps.public_key_der())
    if not rs256_valid(f"{header_b64}.{claims_b64}".encode(), signature, n, e):
        return None
    if claims.get("iss") != deps.issuer or claims.get("aud") != audience:
        return None
    if not isinstance(claims.get("exp"), (int, float)) or claims["exp"] < deps.now():
        return None
    return claims


def profile_claims(profile: dict[str, Any]) -> dict[str, Any]:
    account = str(profile.get("id") or profile.get("user_id") or "")
    if not account.isdigit():
        raise UpstreamError("Instagram returned no account id")
    username = str(profile.get("username") or "")
    return {
        "sub": f"instagram_{account}",
        "name": str(profile.get("name") or username or "Instagram"),
        "preferred_username": username,
        "email": f"{account}@{PLACEHOLDER_DOMAIN}",
        "email_verified": False,
    }


# HTTP -------------------------------------------------------------------------

def _redirect(url: str) -> dict[str, Any]:
    return {"statusCode": 302, "headers": {"location": url, "cache-control": "no-store"}, "body": ""}


def _json(status: int, body: Any, cache: str = "no-store") -> dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json", "cache-control": cache, "x-content-type-options": "nosniff"},
        "body": json.dumps(body),
    }


def _oauth_error(status: int, code: str) -> dict[str, Any]:
    return _json(status, {"error": code})


def _with_query(url: str, params: dict[str, str]) -> str:
    return f"{url}{'&' if '?' in url else '?'}{urllib.parse.urlencode(params)}"


def discovery(deps: Deps) -> dict[str, Any]:
    return _json(200, {
        "issuer": deps.issuer,
        "authorization_endpoint": f"{deps.issuer}/authorize",
        "token_endpoint": f"{deps.issuer}/token",
        "userinfo_endpoint": f"{deps.issuer}/userinfo",
        "jwks_uri": f"{deps.issuer}/jwks",
        "response_types_supported": ["code"],
        "subject_types_supported": ["public"],
        "id_token_signing_alg_values_supported": ["RS256"],
        "scopes_supported": ["openid", "profile", "email"],
        "token_endpoint_auth_methods_supported": ["client_secret_post", "client_secret_basic"],
        "claims_supported": ["sub", "name", "preferred_username", "email", "email_verified"],
    }, cache="public, max-age=3600")


def jwks(deps: Deps) -> dict[str, Any]:
    n, e = rsa_numbers(deps.public_key_der())
    as_bytes = lambda v: v.to_bytes((v.bit_length() + 7) // 8, "big")  # noqa: E731
    key = {"kty": "RSA", "use": "sig", "alg": "RS256", "kid": key_id(deps), "n": b64url(as_bytes(n)), "e": b64url(as_bytes(e))}
    return _json(200, {"keys": [key]}, cache="public, max-age=3600")


def authorize(deps: Deps, query: dict[str, str]) -> dict[str, Any]:
    # Only Cognito may start a sign-in, and only back to its own redirect URL.
    if query.get("client_id") != deps.client_id or query.get("redirect_uri") != deps.cognito_redirect:
        return _oauth_error(400, "invalid_request")
    if query.get("response_type") != "code" or not query.get("state"):
        return _oauth_error(400, "invalid_request")
    state = pack({"s": query["state"], **({"n": query["nonce"]} if query.get("nonce") else {})})
    return _redirect(_with_query(INSTAGRAM_AUTHORIZE, {
        "client_id": deps.instagram_app_id,
        "redirect_uri": f"{deps.issuer}/callback",
        "response_type": "code",
        "scope": INSTAGRAM_SCOPE,
        "state": state,
    }))


def callback(deps: Deps, query: dict[str, str]) -> dict[str, Any]:
    try:
        state = unpack(query.get("state", ""))
    except ValueError:
        return _oauth_error(400, "invalid_request")
    cognito_state = state.get("s")
    if not isinstance(cognito_state, str) or not cognito_state:
        return _oauth_error(400, "invalid_request")
    code = query.get("code", "").removesuffix("#_")
    if not code:
        # Cancelled or refused at Instagram: tell Cognito, which tells the site.
        return _redirect(_with_query(deps.cognito_redirect, {"error": "access_denied", "state": cognito_state}))
    wrapped = pack({"c": code, **({"n": state["n"]} if isinstance(state.get("n"), str) else {})})
    return _redirect(_with_query(deps.cognito_redirect, {"code": wrapped, "state": cognito_state}))


def _client_ok(deps: Deps, headers: dict[str, str], form: dict[str, str]) -> bool:
    client_id, secret = form.get("client_id", ""), form.get("client_secret", "")
    auth = headers.get("authorization", "")
    if auth.lower().startswith("basic "):
        try:
            decoded = base64.b64decode(auth[6:]).decode()
        except (ValueError, UnicodeDecodeError):
            return False
        client_id, _, secret = decoded.partition(":")
        client_id, secret = urllib.parse.unquote_plus(client_id), urllib.parse.unquote_plus(secret)
    return hmac.compare_digest(client_id, deps.client_id) and hmac.compare_digest(secret, deps.client_secret())


def token(deps: Deps, headers: dict[str, str], form: dict[str, str]) -> dict[str, Any]:
    if not _client_ok(deps, headers, form):
        return _oauth_error(401, "invalid_client")
    if form.get("grant_type") != "authorization_code" or form.get("redirect_uri", deps.cognito_redirect) != deps.cognito_redirect:
        return _oauth_error(400, "invalid_grant")
    try:
        wrapped = unpack(form.get("code", ""))
    except ValueError:
        return _oauth_error(400, "invalid_grant")
    code = wrapped.get("c")
    if not isinstance(code, str) or not code:
        return _oauth_error(400, "invalid_grant")
    try:
        exchanged = deps.post_form(INSTAGRAM_TOKEN, {
            "client_id": deps.instagram_app_id,
            "client_secret": deps.instagram_secret(),
            "grant_type": "authorization_code",
            "redirect_uri": f"{deps.issuer}/callback",
            "code": code,
        })
        # Instagram answers either flat or wrapped in "data", depending on the API version.
        grant = exchanged["data"][0] if isinstance(exchanged.get("data"), list) and exchanged["data"] else exchanged
        access = grant.get("access_token")
        if not isinstance(access, str):
            raise UpstreamError("Instagram returned no access token")
        query = urllib.parse.urlencode({"fields": "id,user_id,username,name", "access_token": access})
        claims = profile_claims(deps.get_json(f"{INSTAGRAM_ME}?{query}"))
    except UpstreamError as exc:
        logger.warning("Instagram sign-in failed: %s", exc)
        return _oauth_error(400, "invalid_grant")

    now = int(deps.now())
    base = {"iss": deps.issuer, "iat": now, "exp": now + TOKEN_TTL, **claims}
    id_token = sign_jwt(deps, {**base, "aud": deps.client_id, **({"nonce": wrapped["n"]} if isinstance(wrapped.get("n"), str) else {})})
    access_token = sign_jwt(deps, {**base, "aud": f"{deps.issuer}/userinfo"}, typ="at+jwt")
    return _json(200, {"access_token": access_token, "token_type": "Bearer", "expires_in": TOKEN_TTL, "id_token": id_token})


def userinfo(deps: Deps, headers: dict[str, str]) -> dict[str, Any]:
    auth = headers.get("authorization", "")
    claims = verify_jwt(deps, auth[7:], f"{deps.issuer}/userinfo") if auth.lower().startswith("bearer ") else None
    if claims is None:
        return {**_oauth_error(401, "invalid_token"), "headers": {"www-authenticate": 'Bearer error="invalid_token"', "content-type": "application/json"}}
    return _json(200, {k: claims[k] for k in ("sub", "name", "preferred_username", "email", "email_verified") if k in claims})


def _form(event: dict[str, Any]) -> dict[str, str]:
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    if len(raw) > 10_000:
        return {}
    return {k: v for k, v in urllib.parse.parse_qsl(raw, keep_blank_values=True)}


_deps: Deps | None = None


def route(deps: Deps, event: dict[str, Any]) -> dict[str, Any]:
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "").removeprefix(PREFIX)
    query = {k: v for k, v in (event.get("queryStringParameters") or {}).items() if isinstance(v, str)}
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if method == "GET" and path == "/.well-known/openid-configuration":
        return discovery(deps)
    if method == "GET" and path == "/jwks":
        return jwks(deps)
    if method == "GET" and path == "/authorize":
        return authorize(deps, query)
    if method == "GET" and path == "/callback":
        return callback(deps, query)
    if method == "POST" and path == "/token":
        return token(deps, headers, _form(event))
    if method == "GET" and path == "/userinfo":
        return userinfo(deps, headers)
    return _oauth_error(404, "not_found")


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    global _deps
    _deps = _deps or _default_deps()
    return route(_deps, event)
