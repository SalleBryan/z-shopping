import os

import aws_cdk as cdk

from z_shopping.backend_stack import BackendStack, SocialSignIn

app = cdk.App()

# Origins allowed to call the API from a browser, comma-separated.
# Set it to your Amplify domain before deploying, e.g.
#   cdk deploy -c siteOrigins=https://main.d123.amplifyapp.com
origins = app.node.try_get_context("siteOrigins") or "http://localhost:4321"

# Social sign-in (optional). authDomainPrefix names the Cognito domain; each
# provider is added when its id is given, with its secret in Secrets Manager
# (z-shopping/google-client-secret, z-shopping/facebook-app-secret,
# z-shopping/instagram-app-secret):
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

BackendStack(
    app,
    "ZShoppingBackend",
    site_origins=[o.strip() for o in origins.split(",") if o.strip()],
    social=social,
    env=cdk.Environment(
        account=os.environ.get("CDK_DEFAULT_ACCOUNT"),
        region=os.environ.get("CDK_DEFAULT_REGION"),
    ),
)

app.synth()
