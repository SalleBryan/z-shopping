import os

import aws_cdk as cdk

from z_shopping.backend_stack import BackendStack

app = cdk.App()

# Origins allowed to call the API from a browser, comma-separated.
# Set it to your Amplify domain before deploying, e.g.
#   cdk deploy -c siteOrigins=https://main.d123.amplifyapp.com
origins = app.node.try_get_context("siteOrigins") or "http://localhost:4321"

BackendStack(
    app,
    "ZShoppingBackend",
    site_origins=[o.strip() for o in origins.split(",") if o.strip()],
    env=cdk.Environment(
        account=os.environ.get("CDK_DEFAULT_ACCOUNT"),
        region=os.environ.get("CDK_DEFAULT_REGION"),
    ),
)

app.synth()
