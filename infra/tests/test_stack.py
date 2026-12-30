import json
import shutil
from pathlib import Path

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

import new_shop
import terms
import versions
from z_shopping.backend_stack import BackendStack, Messages, Payments, Site, SocialSignIn, remember_options
from z_shopping.platform_stack import PlatformStack

SHOPS = sorted((Path(__file__).parents[2] / "web/src/shops").glob("*/shop.json"))


@pytest.fixture(scope="module")
def template():
    app = cdk.App()
    stack = BackendStack(app, "Test", site_origins=["https://shop.example.com"])
    return Template.from_stack(stack)


def test_tables_are_on_demand_with_point_in_time_recovery(template):
    template.resource_count_is("AWS::DynamoDB::GlobalTable", 5)
    template.all_resources_properties(
        "AWS::DynamoDB::GlobalTable",
        {
            "BillingMode": "PAY_PER_REQUEST",
            "Replicas": [Match.object_like({"PointInTimeRecoverySpecification": {"PointInTimeRecoveryEnabled": True}})],
        },
    )


def test_functions_are_python_on_arm(template):
    template.all_resources_properties(
        "AWS::Lambda::Function", {"Runtime": "python3.13", "Architectures": ["arm64"]}
    )


def test_guests_have_routes_of_their_own(template):
    routes = ("POST /guest/orders", "POST /guest/orders/find", "GET /guest/orders/{orderId}", "GET /guest/orders/{orderId}/payment", "POST /guest/orders/{orderId}/payment", "POST /guest/orders/{orderId}/returns", "POST /guest/orders/{orderId}/cancel")
    for route in routes:
        template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": route, "AuthorizationType": "NONE"})
    # There is no list of someone's orders without an account.
    template.resource_properties_count_is("AWS::ApiGatewayV2::Route", {"RouteKey": "GET /guest/orders"}, 0)
    # What could be tried over and over is slower, and the stage waits for the routes it names.
    slow = {"ThrottlingRateLimit": 2, "ThrottlingBurstLimit": 10}
    template.has_resource_properties("AWS::ApiGatewayV2::Stage", {"RouteSettings": {"POST /guest/orders": slow, "POST /guest/orders/find": slow, "POST /promo": slow}})
    [stage] = template.find_resources("AWS::ApiGatewayV2::Stage").values()
    named = template.find_resources("AWS::ApiGatewayV2::Route", {"Properties": {"RouteKey": Match.string_like_regexp("^POST /guest/orders(/find)?$")}})
    assert len(named) == 2 and set(named) <= set(stage["DependsOn"])
    template.has_resource_properties("AWS::ApiGatewayV2::Api", {"CorsConfiguration": {"AllowHeaders": Match.array_with(["x-order-key"])}})


def test_order_routes_require_a_signed_in_user(template):
    for route in ("GET /orders", "POST /orders", "GET /orders/{orderId}"):
        template.has_resource_properties(
            "AWS::ApiGatewayV2::Route", {"RouteKey": route, "AuthorizationType": "JWT"}
        )
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "GET /products", "AuthorizationType": "NONE"}
    )


def test_cors_allows_only_the_site_origin(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Api",
        {"CorsConfiguration": Match.object_like({"AllowOrigins": ["https://shop.example.com"]})},
    )


def test_api_is_throttled_and_logged(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Stage",
        {
            "DefaultRouteSettings": {"ThrottlingRateLimit": 20, "ThrottlingBurstLimit": 40},
            "AccessLogSettings": Match.object_like({"DestinationArn": Match.any_value()}),
        },
    )


def test_user_pool_uses_strong_passwords_and_no_client_secret(template):
    template.has_resource_properties(
        "AWS::Cognito::UserPool",
        {"Policies": {"PasswordPolicy": Match.object_like({"MinimumLength": 12})}},
    )
    template.has_resource_properties(
        "AWS::Cognito::UserPoolClient",
        {"GenerateSecret": False, "PreventUserExistenceErrors": "ENABLED"},
    )


def _access(template):
    """What each function may do to each table: {(handler, table): actions}."""
    roles = {
        f["Properties"]["Role"]["Fn::GetAtt"][0]: f["Properties"]["Handler"]
        for f in template.find_resources("AWS::Lambda::Function").values()
    }
    tables = {name: name.rstrip("0123456789ABCDEF") for name in template.find_resources("AWS::DynamoDB::GlobalTable")}
    can = {}
    for policy in template.find_resources("AWS::IAM::Policy").values():
        handlers = [roles[r["Ref"]] for r in policy["Properties"]["Roles"] if r["Ref"] in roles]
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
            listed = statement["Action"]
            where = json.dumps(statement["Resource"])
            for table, name in tables.items():
                if table in where:
                    for handler in handlers:
                        can.setdefault((handler, name), set()).update(listed if isinstance(listed, list) else [listed])
    return can


WRITES = {"dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "dynamodb:*"}


def _writers(template):
    return {where: actions & WRITES for where, actions in _access(template).items() if actions & WRITES}


def test_who_can_change_what(template):
    assert _writers(template) == {
        ("orders.handler", "Orders"): {"dynamodb:PutItem"},
        ("orders.handler", "Stock"): {"dynamodb:UpdateItem"},
        ("orders.handler", "Promos"): {"dynamodb:UpdateItem"},
        ("admin.handler", "Promos"): {"dynamodb:UpdateItem"},
        ("promos.handler", "Promos"): {"dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"},
        ("payments.handler", "Orders"): {"dynamodb:PutItem", "dynamodb:UpdateItem"},
        ("handover.handler", "Orders"): {"dynamodb:UpdateItem"},
        ("returns.handler", "Orders"): {"dynamodb:UpdateItem"},
        ("returns.handler", "Stock"): {"dynamodb:UpdateItem"},
        ("cancel.handler", "Orders"): {"dynamodb:UpdateItem"},
        ("cancel.handler", "Stock"): {"dynamodb:UpdateItem"},
        ("cancel.handler", "Promos"): {"dynamodb:UpdateItem"},
        ("admin.handler", "Orders"): {"dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"},
        ("admin.handler", "Stock"): {"dynamodb:UpdateItem"},
        ("settings.handler", "Settings"): {"dynamodb:PutItem", "dynamodb:DeleteItem"},
        ("catalogue.handler", "Products"): {"dynamodb:PutItem", "dynamodb:UpdateItem"},
        ("catalogue.handler", "Settings"): {"dynamodb:PutItem", "dynamodb:DeleteItem"},
        ("stockroom.handler", "Stock"): {"dynamodb:UpdateItem"},
    }


def test_stock_can_be_read_by_anyone(template):
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "GET /availability", "AuthorizationType": "NONE"}
    )


def test_couriers_need_no_account_and_change_nothing_but_orders(template):
    template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /handover", "AuthorizationType": "NONE"})
    template.has_resource_properties("AWS::Lambda::Function", {"Handler": "handover.handler", "Layers": [Match.any_value()] * 2})
    template.has_output("OrdersTableName", {})
    can = _access(template)
    assert can["handover.handler", "Orders"] == {"dynamodb:GetItem", "dynamodb:UpdateItem"}
    assert ("handover.handler", "Stock") not in can


def test_the_summary_only_reads(template):
    can = _access(template)
    assert (can["summary.handler", "Orders"], can["summary.handler", "Products"]) == ({"dynamodb:Query"}, {"dynamodb:Scan"})


def test_functions_carry_the_sites_rules(template):
    template.resource_count_is("AWS::Lambda::LayerVersion", 10)
    for handler, layers in (("orders.handler", 5), ("payments.handler", 4), ("settings.handler", 4)):
        template.has_resource_properties("AWS::Lambda::Function", {"Handler": handler, "Layers": [Match.any_value()] * layers})


def test_the_shops_pages_need_a_staff_account(template):
    # Being signed in is not enough; the function looks up their role (test_admin.py).
    names = {a["Properties"]["Name"]: i for i, a in template.find_resources("AWS::ApiGatewayV2::Authorizer").items()}
    for route in ("GET /admin/orders", "GET /admin/orders/{orderId}", "POST /admin/orders/{orderId}", "GET /admin/settings", "POST /admin/settings", "GET /admin/products", "POST /admin/products", "GET /admin/products/{id}", "GET /admin/stock", "POST /admin/stock", "GET /admin/promos", "POST /admin/promos", "GET /admin/summary"):
        template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": route, "AuthorizationType": "JWT", "AuthorizerId": {"Ref": names["StaffAuthorizer"]}})
    for route in ("GET /orders", "POST /orders"):
        template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": route, "AuthorizerId": {"Ref": names["CustomerAuthorizer"]}})
    # A shop can only look up its own people, and change none.
    lookups = [s for p in template.find_resources("AWS::IAM::Policy").values() for s in p["Properties"]["PolicyDocument"]["Statement"] if "ForAllValues:StringEquals" in s.get("Condition", {})]
    only = lambda *keys: {"ForAllValues:StringEquals": {"dynamodb:LeadingKeys": list(keys)}}  # noqa: E731
    assert sorted(((s["Action"], s["Condition"]) for s in lookups), key=str) == [("dynamodb:GetItem", only("terms#z-shopping"))] * 10 + [("dynamodb:GetItem", only("z-shopping", "*"))] * 6 + [("dynamodb:PutItem", only("name#z-shopping"))]
    template.has_resource_properties("AWS::Lambda::Function", {"Handler": "admin.handler", "Layers": [Match.any_value()] * 5})
    template.has_resource_properties("AWS::DynamoDB::GlobalTable", {"GlobalSecondaryIndexes": Match.array_with([
        Match.object_like({"IndexName": "status", "Projection": {"ProjectionType": "ALL"}}),
        Match.object_like({"IndexName": "returns", "Projection": {"ProjectionType": "ALL"}}),
    ])})


def test_settings_are_read_by_the_build_and_changed_by_staff(template):
    template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "GET /settings", "AuthorizationType": "NONE"})
    assert _access(template)["orders.handler", "Settings"] == {"dynamodb:GetItem"}
    assert "amplify:StartJob" not in json.dumps(template.to_json())


def test_photos_are_private_and_sent_only_from_the_site(template):
    template.has_resource_properties("AWS::S3::Bucket", {
        "PublicAccessBlockConfiguration": {"BlockPublicAcls": True, "BlockPublicPolicy": True, "IgnorePublicAcls": True, "RestrictPublicBuckets": True},
        "CorsConfiguration": {"CorsRules": [Match.object_like({"AllowedMethods": ["POST"], "AllowedOrigins": ["https://shop.example.com"]})]},
    })
    template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "GET /catalogue", "AuthorizationType": "NONE"})
    # The drafts of products are beside the shop's settings, which this function has no business with.
    [drafts] = [s for p in template.find_resources("AWS::IAM::Policy").values() for s in p["Properties"]["PolicyDocument"]["Statement"] if "ForAllValues:StringLike" in s.get("Condition", {})]
    assert drafts["Condition"] == {"ForAllValues:StringLike": {"dynamodb:LeadingKeys": ["product", "product#*"]}}


def test_staff_changes_can_only_build_this_shops_site():
    template = Template.from_stack(BackendStack(cdk.App(), "Test", site_origins=["https://shop.example.com"], site=Site(app="d1a2b3c4")))
    jobs = [s for p in template.find_resources("AWS::IAM::Policy").values() for s in p["Properties"]["PolicyDocument"]["Statement"] if s["Action"] == "amplify:StartJob"]
    assert len(jobs) == 2 and all(json.dumps(j["Resource"]).endswith(':apps/d1a2b3c4/branches/main/jobs/*"]]}') for j in jobs)
    for handler in ("settings.handler", "catalogue.handler"):
        template.has_resource_properties("AWS::Lambda::Function", {"Handler": handler, "Environment": {"Variables": Match.object_like({"AMPLIFY_APP": "d1a2b3c4", "AMPLIFY_BRANCH": "main"})}})
    with pytest.raises(ValueError, match="amplifyApp"):
        Site(app="https://main.d123.amplifyapp.com")


def test_returns_need_a_signed_in_customer(template):
    template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /orders/{orderId}/returns", "AuthorizationType": "JWT"})
    template.has_resource_properties("AWS::Lambda::Function", {"Handler": "returns.handler", "Layers": [Match.any_value()] * 4})
    assert _access(template)["returns.handler", "Products"] == {"dynamodb:BatchGetItem"}


def test_payment_providers_are_off_unless_configured(template):
    template.resource_properties_count_is("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /payments/{provider}"}, 0)
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {"Handler": "payments.handler", "Environment": {"Variables": Match.object_like({"PAYMENT_PROVIDERS": "{}"})}},
    )
    # Nothing to wait for, so no order runs out of time.
    template.resource_count_is("AWS::Events::Rule", 0)
    template.has_resource_properties(
        "AWS::ApiGatewayV2::Route", {"RouteKey": "POST /orders/{orderId}/payment", "AuthorizationType": "JWT"}
    )


def test_a_misspelt_payment_mode_is_refused():
    with pytest.raises(ValueError, match="sandbox"):
        Payments(pawapay="test").modes()


def test_another_shop_gets_its_own_delivery_rules_and_languages():
    app = cdk.App()
    stack = BackendStack(
        app, "Sanaga", shop="maison-sanaga", site_origins=["https://sanaga.example.com"],
        social=SocialSignIn(domain_prefix="sanaga-test", google_client_id="g-id"),
        payments=Payments(pawapay="sandbox"),
    )
    other = Template.from_stack(stack)
    other.has_resource_properties("AWS::Lambda::LayerVersion", {"Description": "How maison-sanaga sells, delivers and is paid"})
    other.has_resource_properties(
        "AWS::Cognito::UserPoolClient",
        {"CallbackURLs": ["https://sanaga.example.com/fr/account/sign-in/", "https://sanaga.example.com/en/account/sign-in/"]},
    )
    other.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /payments/{provider}", "AuthorizationType": "NONE"})
    assert "maison-sanaga/pawapay-key" in json.dumps(other.find_resources("AWS::IAM::Policy"))
    # Unpaid orders are looked at every few minutes, and give their pieces back.
    other.has_resource_properties("AWS::Events::Rule", {"ScheduleExpression": "rate(5 minutes)", "State": "ENABLED"})
    writers = _writers(other)
    assert writers["holds.handler", "Orders"] == writers["holds.handler", "Stock"] == {"dynamodb:UpdateItem"}
    other.has_output("PaymentProviders", {"Value": "pawapay"})
    secrets = json.dumps(other.find_resources("AWS::Cognito::UserPoolIdentityProvider"))
    assert "resolve:secretsmanager:maison-sanaga/google-client-secret" in secrets


def test_an_unknown_shop_is_refused():
    with pytest.raises(ValueError, match="No shipping.json for shop 'nowhere'"):
        BackendStack(cdk.App(), "Nowhere", shop="nowhere", site_origins=["https://x.example.com"])


@pytest.fixture(scope="module")
def social_template():
    app = cdk.App()
    stack = BackendStack(
        app, "Social", site_origins=["https://shop.example.com"],
        social=SocialSignIn(domain_prefix="z-shop-test", google_client_id="g-id", facebook_app_id="fb-id", instagram_app_id="ig-id"),
    )
    return Template.from_stack(stack)


def test_social_sign_in_is_off_unless_configured(template):
    template.resource_count_is("AWS::Cognito::UserPoolIdentityProvider", 0)
    template.resource_count_is("AWS::Cognito::UserPoolDomain", 0)


def test_google_and_facebook_providers_with_secrets_from_secrets_manager(social_template):
    for name, kind in (("Google", "Google"), ("Facebook", "Facebook")):
        social_template.has_resource_properties(
            "AWS::Cognito::UserPoolIdentityProvider",
            {"ProviderName": name, "ProviderType": kind, "AttributeMapping": Match.object_like({"email": Match.any_value()})},
        )
    secrets = json.dumps(social_template.find_resources("AWS::Cognito::UserPoolIdentityProvider"))
    assert "resolve:secretsmanager:z-shopping/google-client-secret" in secrets
    assert "resolve:secretsmanager:z-shopping/facebook-app-secret" in secrets
    social_template.has_resource_properties("AWS::Cognito::UserPoolDomain", {"Domain": "z-shop-test"})


def test_social_callbacks_cover_every_language_and_use_the_code_flow(social_template):
    social_template.has_resource_properties(
        "AWS::Cognito::UserPoolClient",
        {
            "AllowedOAuthFlows": ["code"],
            "CallbackURLs": ["https://shop.example.com/en/account/sign-in/", "https://shop.example.com/fr/account/sign-in/"],
            "SupportedIdentityProviders": Match.array_with(["COGNITO", "Google", "Facebook", "Instagram"]),
        },
    )


def test_instagram_goes_through_the_oidc_bridge_with_a_kms_signing_key(social_template):
    social_template.has_resource_properties(
        "AWS::Cognito::UserPoolIdentityProvider",
        {"ProviderName": "Instagram", "ProviderType": "OIDC",
         "ProviderDetails": Match.object_like({"client_id": "z-shopping-cognito", "attributes_request_method": "GET"})},
    )
    social_template.has_resource_properties("AWS::KMS::Key", {"KeySpec": "RSA_2048", "KeyUsage": "SIGN_VERIFY"})
    social_template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "GET /oidc/instagram/{proxy+}"})
    social_template.has_resource_properties(
        "AWS::Lambda::Function",
        {"Handler": "instagram_oidc.handler", "Environment": {"Variables": Match.object_like({
            "CLIENT_ID": "z-shopping-cognito",
            "INSTAGRAM_SECRET_NAME": "z-shopping/instagram-app-secret",
            "COGNITO_REDIRECT_URI": Match.any_value(),
        })}},
    )
    # The bridge may only sign and read its public key; nothing else on KMS.
    kms_actions = set()
    for policy in social_template.find_resources("AWS::IAM::Policy").values():
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
            listed = statement["Action"]
            kms_actions.update(a for a in (listed if isinstance(listed, list) else [listed]) if a.startswith("kms:"))
    assert kms_actions == {"kms:Sign", "kms:GetPublicKey"}


def test_accounts_keep_a_country_for_their_currency(template):
    template.has_resource_properties(
        "AWS::Cognito::UserPool",
        {"Schema": Match.array_with([Match.object_like({
            "Name": "country", "AttributeDataType": "String", "Mutable": True,
            "StringAttributeConstraints": {"MinLength": "2", "MaxLength": "2"},
        })])},
    )


@pytest.fixture(scope="module")
def messages_template():
    app = cdk.App()
    return Template.from_stack(BackendStack(
        app, "Talks", site_origins=["https://shop.example.com"], messages=Messages(sms="ZSHOPPING", whatsapp="106540352242922"),
    ))


def test_messages_are_off_unless_configured(template):
    template.resource_properties_count_is("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /orders/{orderId}/updates"}, 0)
    template.resource_count_is("AWS::Lambda::EventSourceMapping", 0)


def test_messages_follow_the_orders_and_change_none(messages_template):
    messages_template.resource_count_is("AWS::DynamoDB::GlobalTable", 7)
    messages_template.has_resource_properties("AWS::Lambda::EventSourceMapping", {
        "FilterCriteria": {"Filters": [{"Pattern": json.dumps({"dynamodb": {"NewImage": {"status": {"S": [{"exists": True}]}}}}, separators=(",", ":"))}]},
    })
    messages_template.has_resource_properties("AWS::DynamoDB::GlobalTable", {"TimeToLiveSpecification": {"AttributeName": "expires", "Enabled": True}})
    messages_template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /orders/{orderId}/updates", "AuthorizationType": "JWT"})
    messages_template.has_resource_properties("AWS::Events::Rule", {"ScheduleExpression": "rate(15 minutes)"})
    messages_template.has_output("MessageChannels", {"Value": "whatsapp,sms"})
    writers = _writers(messages_template)
    assert writers["messages.handler", "Messages"] == {"dynamodb:PutItem", "dynamodb:UpdateItem"}
    assert writers["updates.handler", "Orders"] == {"dynamodb:UpdateItem"}
    assert ("messages.handler", "Orders") not in writers
    assert _access(messages_template)["messages.handler", "Settings"] == {"dynamodb:GetItem"}
    policies = json.dumps(messages_template.find_resources("AWS::IAM::Policy"))
    assert "z-shopping/whatsapp-token" in policies
    assert '"Effect": "Deny", "Resource": "arn:aws:sns:*:*:*"' in policies


def test_alerts_have_a_table_of_their_own_and_staff_never_see_who_asked(messages_template):
    messages_template.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": "POST /alerts", "AuthorizationType": "NONE"})
    messages_template.has_resource_properties("AWS::Events::Rule", {"ScheduleExpression": "rate(10 minutes)"})
    [stage] = messages_template.find_resources("AWS::ApiGatewayV2::Stage").values()
    assert {"POST /alerts", "POST /promo", "POST /guest/orders", "POST /guest/orders/find"} == set(stage["Properties"]["RouteSettings"])
    writers, access = _writers(messages_template), _access(messages_template)
    assert writers["alerts.handler", "Alerts"] == {"dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"}
    assert writers["alert_sender.handler", "Alerts"] == {"dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"}
    assert not {name for name, table in writers if table == "Alerts"} - {"alerts.handler", "alert_sender.handler"}
    assert access["stockroom.handler", "Alerts"] == access["catalogue.handler", "Alerts"] == {"dynamodb:Scan", "dynamodb:Query"}
    assert not [name for name, table in writers if name.startswith("alert") and table != "Alerts"]


def test_a_shop_follows_its_terms_at_every_request(template, messages_template):
    """Whatever asks for the plan, or whether the shop is suspended, is told where that is kept."""
    asking = {"orders", "payments", "stock", "settings", "stockroom", "promos", "admin", "handover", "catalogue", "summary"}
    for stack, handlers in ((template, asking), (messages_template, asking | {"messages", "updates", "alerts", "alert_sender"})):
        found = [f["Properties"] for f in stack.find_resources("AWS::Lambda::Function").values()]
        told = {p["Handler"].split(".")[0] for p in found if "TERMS_TABLE" in p.get("Environment", {}).get("Variables", {})}
        assert told == handlers
        assert all(p["Environment"]["Variables"]["SHOP"] == "z-shopping" and len(p.get("Layers", [])) <= 5 for p in found if p["Handler"].split(".")[0] in told)


def test_the_platform_has_a_shop_build_its_site_without_a_key_to_it(platform):
    template = Template.from_stack(BackendStack(cdk.App(), "Test", site_origins=["https://shop.example.com"], site=Site(app="d1a2b3c4")))
    [rule] = template.find_resources("AWS::Events::Rule").values()
    assert rule["Properties"]["EventPattern"] == {"source": [terms.SOURCE], "detail-type": [terms.CHANGED], "detail": {"shop": ["z-shopping"]}}
    [telling] = [s for p in platform.find_resources("AWS::IAM::Policy").values() for s in p["Properties"]["PolicyDocument"]["Statement"] if s["Action"] == "events:PutEvents"]
    assert telling["Condition"] == {"StringEquals": {"events:source": terms.SOURCE}}
    assert "amplify:" not in json.dumps(platform.to_json())


def _keys(template, function):
    """The keys of the Staff table a function may read at all."""
    policies = [p["Properties"]["PolicyDocument"]["Statement"] for k, p in template.find_resources("AWS::IAM::Policy").items() if k.startswith(function)]
    return {k for statements in policies for s in statements for c in s.get("Condition", {}).values() for k in c.get("dynamodb:LeadingKeys", [])}


REPO = "https://github.com/someone/shops"


@pytest.fixture
def made_shop():
    """A shop as the setup finds it: its folder written from its answers."""
    folder = SHOPS[0].parents[1] / "test-made"
    shutil.copytree(SHOPS[0].parent, folder, ignore=shutil.ignore_patterns("assets", "public"))
    (folder / "answers.json").write_text('{"id": "test-made"}\n', encoding="utf-8")
    yield "test-made"
    shutil.rmtree(folder)


def test_a_shop_makes_its_own_site_with_all_its_settings(made_shop):
    stack = BackendStack(cdk.App(), "Test", shop=made_shop, site_origins=["http://localhost:4321"], site=Site(repo=REPO), payments=Payments(pawapay="sandbox"))
    template = Template.from_stack(stack)
    template.has_resource_properties("AWS::Amplify::App", {"Name": made_shop, "Repository": REPO, "AccessToken": "{{resolve:secretsmanager:_platform/github-token:SecretString:::}}"})
    [branch] = template.find_resources("AWS::Amplify::Branch").values()
    assert branch["Properties"]["EnableAutoBuild"] is False
    env = {v["Name"]: v["Value"] for v in branch["Properties"]["EnvironmentVariables"]}
    assert env["SHOP"] == made_shop and json.loads(env["SHOP_ANSWERS"]) == {"id": made_shop} and env["PUBLIC_PAYMENT_PROVIDERS"] == "pawapay"
    # Every setting the README lists for a site, but for what is not switched on.
    assert {k for k in env if k.startswith("PUBLIC_")} == {
        "PUBLIC_API_URL", "PUBLIC_PHOTOS_URL", "PUBLIC_AWS_REGION", "PUBLIC_USER_POOL_ID", "PUBLIC_USER_POOL_CLIENT_ID", "PUBLIC_PAYMENT_PROVIDERS",
        "PUBLIC_STAFF_API_URL", "PUBLIC_STAFF_POOL_ID", "PUBLIC_STAFF_CLIENT_ID",
    }
    # Its backend lets that site in, and it is built again when its settings change.
    [api] = template.find_resources("AWS::ApiGatewayV2::Api").values()
    origins = api["Properties"]["CorsConfiguration"]["AllowOrigins"]
    assert origins == [env["SHOP_URL"], "http://localhost:4321"] and "DefaultDomain" in json.dumps(origins[0])
    template.has_resource_properties("AWS::Lambda::Function", {"Handler": "settings.handler", "Environment": {"Variables": Match.object_like({"AMPLIFY_BRANCH": "main"})}})
    for name in ("SiteApp", "SiteUrl"):
        template.has_output(name, {})


def test_a_shop_with_a_folder_can_have_its_site_made_too():
    template = Template.from_stack(BackendStack(cdk.App(), "Test", site_origins=["https://shop.example.com"], site=Site(repo=REPO + ".git/")))
    [branch] = template.find_resources("AWS::Amplify::Branch").values()
    assert not {"SHOP_ANSWERS", "SHOP_URL"} & {v["Name"] for v in branch["Properties"]["EnvironmentVariables"]}


@pytest.mark.parametrize("given", [{}, {"app": "d1a2b3c4", "repo": REPO}, {"repo": "https://example.com/someone/shops"}, {"repo": "https://github.com/someone"}])
def test_a_site_is_one_or_the_other(given):
    with pytest.raises(ValueError, match="github"):
        Site(**given)


@pytest.fixture(scope="module")
def making():
    """The platform when shops made from the console are set up by themselves."""
    return Template.from_stack(PlatformStack(cdk.App(), "Platform", site_origins=["http://localhost:4321"], github=REPO))


def test_the_platform_goes_first_when_there_is_a_new_version(making):
    [filters] = [p["Properties"]["Triggers"]["FilterGroups"] for p in making.find_resources("AWS::CodeBuild::Project").values() if p["Properties"]["Triggers"]["Webhook"]]
    assert {(f["Type"], f["Pattern"]) for group in filters for f in group} == {("EVENT", "PUSH"), ("HEAD_REF", "refs/heads/main"), ("FILE_PATH", r"^web/src/data/releases\.json$")}


def test_what_a_shop_is_deployed_with_is_remembered():
    stack = cdk.Stack(cdk.App(), "Shop")
    remember_options(stack, "z-shopping", {"pawapay": "live", "stripe": None, "amplifyApp": "d1a2", "shop": "z-shopping"})
    Template.from_stack(stack).has_resource_properties("AWS::SSM::Parameter", {"Name": "/shops/z-shopping/options", "Value": '{"amplifyApp": "d1a2", "pawapay": "live"}'})


def test_new_shops_are_set_up_by_a_job_the_console_cannot_steer(making, platform):
    platform.resource_count_is("AWS::CodeBuild::Project", 0)
    making.has_resource_properties("AWS::CodeBuild::Project", {"Source": Match.object_like({"Location": REPO + ".git", "Type": "GITHUB", "GitCloneDepth": 0}), "SourceVersion": "main", "Triggers": {"Webhook": False}})
    # It takes the code of the shop's version, before anything of it runs.
    job = next(p for p in making.find_resources("AWS::CodeBuild::Project").values() if "WHAT" not in json.dumps(p) and "shop:setup" in json.dumps(p))
    steps = json.loads(job["Properties"]["Source"]["BuildSpec"])["phases"]["install"]["commands"]
    assert [i for i, s in enumerate(steps) if "git checkout" in s][0] < steps.index("pnpm install --frozen-lockfile")
    [rule] = making.find_resources("AWS::Events::Rule").values()
    assert rule["Properties"]["EventPattern"] == {"source": [terms.SOURCE], "detail-type": [new_shop.ASKED_FOR, versions.ASKED_FOR]}
    # Only the name of the shop is passed on, and whether it is new or updated; never what to run.
    [sent] = [t["InputTransformer"] for t in rule["Properties"]["Targets"]]
    assert sent["InputPathsMap"] == {"detail-shop": "$.detail.shop", "detail-type": "$.detail-type"}
    assert sent["InputTemplate"] == '{"environmentVariablesOverride":[{"name":"SHOP","type":"PLAINTEXT","value":<detail-shop>},{"name":"WHAT","type":"PLAINTEXT","value":<detail-type>}]}'
    starters = {k for k, p in making.find_resources("AWS::IAM::Policy").items() if "codebuild:StartBuild" in json.dumps(p)}
    assert len(starters) == 1 and not any(k.startswith("ConsoleFunction") for k in starters)
    making.has_resource_properties("AWS::Lambda::Function", {"Handler": "console.handler", "Environment": {"Variables": Match.object_like({"SHOP_SETUP": "on"})}})
    assert "SHOP_SETUP" not in json.dumps(platform.to_json())
    # Of the staff, it touches only the list of shops.
    assert _keys(making, "SetUpShop") == {new_shop.ALL, versions.ALL}


def test_a_new_shops_site_may_ask_the_platform_at_once(making):
    making.has_resource_properties("AWS::ApiGatewayV2::Api", {"CorsConfiguration": Match.object_like({"AllowOrigins": ["https://*", "http://localhost:4321"]})})


@pytest.mark.parametrize("given", [{"sms": "Z-SHOP"}, {"sms": "12345"}, {"sms": "AB"}, {"sms": "TWELVELETTER"}, {"whatsapp": "+33612345678"}])
def test_misspelt_senders_are_refused(given):
    with pytest.raises(ValueError, match="must be"):
        Messages(**given).channels()


@pytest.fixture(scope="module")
def platform():
    return Template.from_stack(PlatformStack(cdk.App(), "Platform", site_origins=["https://main.example.com"]))


def test_nobody_signs_up_as_staff_by_themselves(platform):
    platform.has_resource_properties("AWS::Cognito::UserPool", {
        "AdminCreateUserConfig": {"AllowAdminCreateUserOnly": True}, "MfaConfiguration": "OPTIONAL", "EnabledMfas": ["SOFTWARE_TOKEN_MFA"], "DeletionProtection": "ACTIVE",
        "Policies": {"PasswordPolicy": Match.object_like({"MinimumLength": 12, "TemporaryPasswordValidityDays": 7})},
    })


def test_the_invitation_reads_only_what_shops_are_called(platform):
    [names] = [s for p in platform.find_resources("AWS::IAM::Policy").values() for s in p["Properties"]["PolicyDocument"]["Statement"] if "ForAllValues:StringLike" in s.get("Condition", {})]
    assert _keys(platform, "InvitationFunction") == {"name#*", new_shop.ALL}
    assert (names["Action"], names["Condition"]) == ("dynamodb:GetItem", {"ForAllValues:StringLike": {"dynamodb:LeadingKeys": ["name#*"]}})


def test_the_platform_api_is_for_staff_on_every_shops_site(platform):
    for route in ("GET /me", "GET /shops", "POST /shops", "GET /shops/{shop}", "POST /shops/{shop}", "GET /shops/{shop}/team", "POST /shops/{shop}/team"):
        platform.has_resource_properties("AWS::ApiGatewayV2::Route", {"RouteKey": route, "AuthorizationType": "JWT"})
    platform.has_resource_properties("AWS::ApiGatewayV2::Api", {"CorsConfiguration": Match.object_like({
        "AllowOrigins": sorted({"https://main.example.com", *(json.loads(p.read_text(encoding="utf-8"))["url"] for p in SHOPS)}),
    })})


def test_the_platform_leaves_the_shops_what_they_look_for(platform):
    names = {p["Properties"]["Name"] for p in platform.find_resources("AWS::SSM::Parameter").values()}
    assert names == {"/shops/staff/table", "/shops/staff/pool", "/shops/staff/client", "/shops/staff/api"}
    platform.resource_count_is("AWS::DynamoDB::GlobalTable", 1)


def test_the_platform_carries_every_shops_settings_and_nothing_else_of_them():
    app = cdk.App()
    PlatformStack(app, "Platform", site_origins=[])
    folder = Path(app.synth().directory)
    carried = sorted(p.relative_to(a).as_posix() for a in folder.glob("asset.*") for p in a.rglob("*.json") if (a / "shops").is_dir())
    assert carried == [f"shops/{p.parent.name}/shop.json" for p in SHOPS]
