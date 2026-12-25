import os

import aws_cdk as cdk

from z_shopping.backend_stack import DEFAULT_SHOP, OPTIONS, BackendStack, Messages, Payments, Site, SocialSignIn, remember_options, stack_name
from z_shopping.platform_stack import PlatformStack

app = cdk.App()

# Origins allowed to call the API from a browser, comma-separated.
# Set it to your Amplify domain before deploying, e.g.
#   cdk deploy -c siteOrigins=https://main.d123.amplifyapp.com
origins = app.node.try_get_context("siteOrigins") or "http://localhost:4321"

# Which shop to deploy: a folder in web/src/shops, with a stack of its own.
#   cdk deploy -c shop=maison-sanaga -c siteOrigins=...
shop = app.node.try_get_context("shop") or DEFAULT_SHOP

# Social sign-in (optional). authDomainPrefix names the Cognito domain; each
# provider is added when its id is given, with its secret in Secrets Manager
# (<shop>/google-client-secret, <shop>/facebook-app-secret,
# <shop>/instagram-app-secret):
#   cdk deploy -c authDomainPrefix=z-shopping -c googleClientId=... \
#     -c facebookAppId=... -c instagramAppId=...
ctx = app.node.try_get_context
social = (
    SocialSignIn(
        domain_prefix=ctx("authDomainPrefix"),
        google_client_id=ctx("googleClientId"),
        facebook_app_id=ctx("facebookAppId"),
        instagram_app_id=ctx("instagramAppId"),
    )
    if ctx("authDomainPrefix")
    else None
)

# Payments (optional): each provider is "sandbox" (test mode) or "live", with its
# key in Secrets Manager (<shop>/pawapay-key, <shop>/stripe-key):
#   cdk deploy -c pawapay=sandbox -c stripe=sandbox
payments = Payments(pawapay=ctx("pawapay"), stripe=ctx("stripe"))

# Messages to customers (optional, from the Pro plan): the sender name of text
# messages, and Meta's id of the shop's WhatsApp number, with its token in
# Secrets Manager (<shop>/whatsapp-token):
#   cdk deploy -c sms=ZSHOPPING -c whatsapp=<phone number id>
messages = Messages(sms=ctx("sms"), whatsapp=ctx("whatsapp"))

# The Amplify app that serves this shop (optional), so that publishing its
# settings updates the site by itself; amplifyBranch is main unless given:
#   cdk deploy -c amplifyApp=<app id>
# Or the address of the code on GitHub: the shop's stack then makes that app
# itself, with its settings. It needs a token in Secrets Manager
# (_platform/github-token). For the platform's own stack, the same option has
# shops made from the console set up by themselves.
#   cdk deploy -c github=https://github.com/<owner>/<repository>
site = Site(app=ctx("amplifyApp") or "", repo=ctx("github") or "", branch=ctx("amplifyBranch") or "main") if ctx("amplifyApp") or ctx("github") else None

env = cdk.Environment(account=os.environ.get("CDK_DEFAULT_ACCOUNT"), region=os.environ.get("CDK_DEFAULT_REGION"))
site_origins = [o.strip() for o in origins.split(",") if o.strip()]

if ctx("platform"):
    # What all shops share, deployed once and before them: the accounts of the
    # people who run them. siteOrigins then lists the sites of every shop whose
    # address differs from the `url` in its shop.json.
    #   cdk deploy -c platform=true
    PlatformStack(app, "ShopPlatform", site_origins=site_origins, github=ctx("github"), env=env)
    app.synth()
    raise SystemExit

stack = BackendStack(
    app,
    # z-shopping is ZShoppingBackend.
    stack_name(shop),
    shop=shop,
    site_origins=site_origins,
    social=social,
    payments=payments,
    messages=messages,
    site=site,
    env=env,
)
remember_options(stack, shop, {k: ctx(k) for k in OPTIONS})

app.synth()
