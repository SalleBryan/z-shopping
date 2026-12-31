"""A shop's backend: catalogue and orders API, customer accounts, data.

Every shop gets its own stack, so its data, accounts and faults stay its own.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Any

import jsii
from aws_cdk import CfnOutput, Duration, RemovalPolicy, SecretValue, Stack
from aws_cdk import aws_amplify as amplify
from aws_cdk import aws_apigateway as apigw_v1
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_authorizers as authorizers
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_events as events
from aws_cdk import aws_events_targets as targets
from aws_cdk import aws_iam as iam
from aws_cdk import aws_kms as kms
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_lambda_event_sources as event_sources
from aws_cdk import aws_logs as logs
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_secretsmanager as secretsmanager
from aws_cdk import aws_ssm as ssm
from constructs import Construct

FUNCTIONS_DIR = Path(__file__).resolve().parent.parent / "functions"
# The storefront's shop folders are the single source for delivery prices,
# countries and languages.
SHOPS = Path(__file__).resolve().parents[2] / "web" / "src" / "shops"
DEFAULT_SHOP = "z-shopping"
# Where platform_stack.py leaves the names of what every shop shares.
STAFF_PARAMETERS = "/shops/staff/"
# As in functions/terms.py.
TERMS_SOURCE, TERMS_CHANGED = "platform.shops", "Terms changed"
# Every country's address and phone rules, shared by all shops and with the site.
SHARED_DATA = Path(__file__).resolve().parents[2] / "web" / "src" / "data"


def shop_data(shop: str, name: str) -> Any:
    path = SHOPS / shop / name
    if not path.is_file():
        raise ValueError(f"No {name} for shop '{shop}'. Shops: {', '.join(sorted(p.name for p in SHOPS.iterdir()))}")
    return json.loads(path.read_text(encoding="utf-8"))


# Client secrets for social sign-in live in Secrets Manager under these names,
# after the shop's id (z-shopping/google-client-secret), created by hand before
# deploying; they never appear in this repository.
GOOGLE_SECRET = "google-client-secret"
FACEBOOK_SECRET = "facebook-app-secret"
INSTAGRAM_SECRET = "instagram-app-secret"


@dataclass(frozen=True)
class SocialSignIn:
    """Sign-in through Google, Facebook and Instagram, from cdk context (see app.py).

    Cognito has no built-in Instagram provider, so Instagram goes through a
    small OIDC bridge on the API (functions/instagram_oidc.py). Instagram's own
    login only serves business and creator accounts.
    """

    domain_prefix: str
    google_client_id: str | None = None
    facebook_app_id: str | None = None
    instagram_app_id: str | None = None


@dataclass(frozen=True)
class Payments:
    """The companies that take this shop's payments, from cdk context (see app.py).

    Each is off, "sandbox" (their test mode, no real money) or "live". Its key
    is stored by hand in Secrets Manager as <shop>/<provider>-key, and only the
    payments function can read it.
    """

    pawapay: str | None = None
    stripe: str | None = None

    def modes(self) -> dict[str, str]:
        modes = {k: v for k, v in (("pawapay", self.pawapay), ("stripe", self.stripe)) if v}
        for name, mode in modes.items():
            if mode not in ("sandbox", "live"):
                raise ValueError(f"{name} must be 'sandbox' or 'live', not '{mode}'")
        return modes


@dataclass(frozen=True)
class Messages:
    """How this shop writes to customers by itself, from cdk context (see app.py).

    sms: the sender's name shown on the phone. whatsapp: Meta's id for the
    shop's WhatsApp number, whose token is stored by hand in Secrets Manager as
    <shop>/whatsapp-token. Nothing is sent while the shop's plan has no
    automatic messages (functions/terms.py).
    """

    sms: str | None = None
    whatsapp: str | None = None

    def channels(self) -> dict[str, str]:
        on = {k: str(v) for k, v in (("whatsapp", self.whatsapp), ("sms", self.sms)) if v}
        # Letters and digits only: some countries refuse a dash.
        if "sms" in on and not re.fullmatch(r"(?=.*[A-Za-z])[A-Za-z0-9]{3,11}", on["sms"]):
            raise ValueError("sms must be a sender name of 3 to 11 letters and digits, with a letter")
        if "whatsapp" in on and not re.fullmatch(r"[0-9]{5,20}", on["whatsapp"]):
            raise ValueError("whatsapp must be the phone number id from Meta, digits only")
        return on


@dataclass(frozen=True)
class Site:
    """The Amplify app that serves this shop, from cdk context (see app.py), to build it again when its settings change.

    Either `app`, one that was made by hand, or `repo`, the address of the code
    on GitHub: this stack then makes the app itself, with all its settings.
    """

    app: str = ""
    branch: str = "main"
    repo: str = ""

    def __post_init__(self) -> None:
        if bool(self.app) == bool(self.repo):
            raise ValueError("Give the site either amplifyApp or github, not both")
        if self.repo:
            github_repo(self.repo)
        elif not re.fullmatch(r"d[a-z0-9]{1,19}", self.app):
            raise ValueError(f"amplifyApp must be an app id such as d1a2b3c4d5e6f7, not '{self.app}'")


def stack_name(shop: str) -> str:
    return "".join(part.capitalize() for part in shop.split("-")) + "Backend"


def github_repo(address: str) -> tuple[str, str]:
    """Whose repository it is, and what it is called."""
    found = re.fullmatch(r"https://github\.com/([\w-]+)/([\w.-]+?)(?:\.git)?/?", address)
    if not found:
        raise ValueError(f"github must be an address such as https://github.com/someone/shops, not '{address}'")
    return found[1], found[2]


def github_token() -> SecretValue:
    """Lets AWS read the code and hear of its changes. Stored by hand, for all shops; no shop's name starts with a line."""
    return SecretValue.secrets_manager("_platform/github-token")


def site_locales(shop: str) -> list[str]:
    return [l["id"] for l in shop_data(shop, "shop.json")["locales"]]


@jsii.implements(apigw.IAccessLogSettings)
class _AccessLogs:
    def __init__(self, log_group: logs.ILogGroup) -> None:
        self._destination = apigw.LogGroupLogDestination(log_group)

    @property
    def destination(self) -> apigw.IAccessLogDestination:
        return self._destination

    @property
    def format(self) -> apigw_v1.AccessLogFormat:
        # No request bodies or tokens: only who called what, and the outcome.
        return apigw_v1.AccessLogFormat.json_with_standard_fields(
            caller=False, http_method=True, ip=True, protocol=True, request_time=True,
            resource_path=True, response_length=True, status=True, user=True,
        )


def lambda_function(scope: Construct, name: str, handler: str, env: dict[str, str], seconds: int = 10) -> lambda_.Function:
    log_group = logs.LogGroup(
        scope, f"{name}Logs", retention=logs.RetentionDays.ONE_MONTH,
        removal_policy=RemovalPolicy.DESTROY,
    )
    return lambda_.Function(
        scope, name,
        runtime=lambda_.Runtime.PYTHON_3_13,
        architecture=lambda_.Architecture.ARM_64,
        handler=handler,
        code=lambda_.Code.from_asset(str(FUNCTIONS_DIR), exclude=["__pycache__", "*.pyc"]),
        memory_size=256,
        timeout=Duration.seconds(seconds),
        environment=env,
        log_group=log_group,
    )


def data_layer(scope: Construct, name: str, folder: Path, files: list[str], description: str) -> lambda_.LayerVersion:
    return lambda_.LayerVersion(
        scope, name, description=description,
        code=lambda_.Code.from_asset(str(folder), exclude=["*", *(f"!{f}" for f in files)]),
    )


def open_api(scope: Construct, site_origins: list[str]) -> tuple[apigw.HttpApi, apigw.HttpStage]:
    """An API with CORS only for the site's own origins, throttled against abuse."""
    api = apigw.HttpApi(
        scope, "Api",
        create_default_stage=False,
        cors_preflight=apigw.CorsPreflightOptions(
            allow_origins=site_origins,
            allow_methods=[apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST],
            allow_headers=["authorization", "content-type", "x-order-key"],
            max_age=Duration.days(1),
        ),
    )
    access_logs = logs.LogGroup(scope, "ApiAccessLogs", retention=logs.RetentionDays.THREE_MONTHS)
    stage = apigw.HttpStage(
        scope, "DefaultStage",
        http_api=api,
        stage_name="$default",
        auto_deploy=True,
        throttle=apigw.ThrottleSettings(rate_limit=20, burst_limit=40),
        access_log_settings=_AccessLogs(access_logs),
    )
    return api, stage


def slow_down(stage: apigw.HttpStage, routes: list[apigw.HttpRoute], rate: int = 2, burst: int = 10) -> None:
    """A lower limit for these routes, shared by everyone, for what somebody could otherwise try over and over."""
    cfn = stage.node.default_child
    for route in routes:
        cfn.add_property_override(f"RouteSettings.{route.node.default_child.route_key}", {"ThrottlingRateLimit": rate, "ThrottlingBurstLimit": burst})
        # A stage cannot name a route that is not there yet.
        cfn.add_dependency(route.node.default_child)


# What a shop is deployed with from cdk context (see app.py), beside its name.
OPTIONS = (
    "siteOrigins", "authDomainPrefix", "googleClientId", "facebookAppId", "instagramAppId", "pawapay", "stripe", "sms", "whatsapp", "amplifyApp", "amplifyBranch", "github",
)


def options_parameter(shop: str) -> str:
    return f"/shops/{shop}/options"


def remember_options(stack: Stack, shop: str, given: dict[str, str | None]) -> None:
    """Keeps them for its updates (scripts/set_up_shop.py), which would else switch off its payments or messages. None is a secret."""
    ssm.StringParameter(
        stack, "Options", parameter_name=options_parameter(shop), description="What this shop was deployed with",
        string_value=json.dumps({k: str(given[k]) for k in OPTIONS if given.get(k)}, sort_keys=True),
    )


class BackendStack(Stack):
    def __init__(
        self, scope: Construct, construct_id: str, *, site_origins: list[str],
        shop: str = DEFAULT_SHOP, social: SocialSignIn | None = None,
        payments: Payments | None = None, messages: Messages | None = None, site: Site | None = None, **kwargs,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)
        shop_data(shop, "shipping.json")  # Stops here, with the list of shops, when there is no such shop.
        channels = (messages or Messages()).channels()
        made = None
        if site and site.repo:
            # Its settings come last (see below), since they name what is made in between, which has to know its address.
            made = amplify.CfnApp(
                self, "Site", name=shop, platform="WEB", repository=site.repo, access_token=github_token().unsafe_unwrap(),
                custom_rules=[amplify.CfnApp.CustomRuleProperty(source="/<*>", target="/404.html", status="404")],
            )
            site_origins = [f"https://{site.branch}.{made.attr_default_domain}", *site_origins]
        site_app = (made.attr_app_id if made else site.app) if site else ""

        # Data. Encrypted at rest by default; point-in-time recovery for mistakes.
        products = dynamodb.TableV2(
            self, "Products",
            partition_key=dynamodb.Attribute(name="id", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            removal_policy=RemovalPolicy.RETAIN,
        )
        orders = dynamodb.TableV2(
            self, "Orders",
            partition_key=dynamodb.Attribute(name="userId", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="orderId", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            deletion_protection=True,
            # Every change goes to the function that writes to customers, when there is one.
            dynamo_stream=dynamodb.StreamViewType.NEW_AND_OLD_IMAGES if channels else None,
            removal_policy=RemovalPolicy.RETAIN,
            global_secondary_indexes=[
                # Only orders that hold their pieces for a limited time are in it (functions/holds.py).
                dynamodb.GlobalSecondaryIndexPropsV2(
                    index_name="holds",
                    partition_key=dynamodb.Attribute(name="hold", type=dynamodb.AttributeType.STRING),
                    sort_key=dynamodb.Attribute(name="holdUntil", type=dynamodb.AttributeType.STRING),
                    projection_type=dynamodb.ProjectionType.KEYS_ONLY,
                ),
                # The shop's lists (functions/admin.py): every order by status, and those with an open return.
                dynamodb.GlobalSecondaryIndexPropsV2(
                    index_name="status",
                    partition_key=dynamodb.Attribute(name="status", type=dynamodb.AttributeType.STRING),
                    sort_key=dynamodb.Attribute(name="createdAt", type=dynamodb.AttributeType.STRING),
                ),
                dynamodb.GlobalSecondaryIndexPropsV2(
                    index_name="returns",
                    partition_key=dynamodb.Attribute(name="returnsOpen", type=dynamodb.AttributeType.STRING),
                    sort_key=dynamodb.Attribute(name="returnsSince", type=dynamodb.AttributeType.STRING),
                ),
            ],
        )
        # What is left of each product. Apart from the catalogue, so loading that again leaves it alone.
        stock = dynamodb.TableV2(
            self, "Stock",
            partition_key=dynamodb.Attribute(name="id", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            removal_policy=RemovalPolicy.RETAIN,
        )

        # What the shop changed by itself since it was set up (functions/settings.py).
        settings = dynamodb.TableV2(
            self, "Settings",
            partition_key=dynamodb.Attribute(name="doc", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="id", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            removal_policy=RemovalPolicy.RETAIN,
        )

        # The promo codes a shop made, and how often each was used (functions/promos.py).
        promos = dynamodb.TableV2(
            self, "Promos",
            partition_key=dynamodb.Attribute(name="shelf", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="id", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            removal_policy=RemovalPolicy.RETAIN,
        )

        # The photos staff send for their products and pages (functions/photos.py). Nobody sees one without an address
        # signed for it; the site's build copies those that are published into the site.
        photos = s3.Bucket(
            self, "Photos",
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL, encryption=s3.BucketEncryption.S3_MANAGED, enforce_ssl=True,
            object_ownership=s3.ObjectOwnership.BUCKET_OWNER_ENFORCED, removal_policy=RemovalPolicy.RETAIN,
            cors=[s3.CorsRule(allowed_methods=[s3.HttpMethods.POST], allowed_origins=site_origins, allowed_headers=["content-type"], max_age=86400)],
        )

        # Accounts. Cognito stores and checks passwords; this code never sees them.
        user_pool = cognito.UserPool(
            self, "Customers",
            feature_plan=cognito.FeaturePlan.LITE,
            self_sign_up_enabled=True,
            sign_in_aliases=cognito.SignInAliases(email=True),
            auto_verify=cognito.AutoVerifiedAttrs(email=True),
            standard_attributes=cognito.StandardAttributes(
                email=cognito.StandardAttribute(required=True, mutable=True)
            ),
            # The shopper's country (ISO code): decides the currency prices are shown in.
            custom_attributes={"country": cognito.StringAttribute(min_len=2, max_len=2, mutable=True)},
            password_policy=cognito.PasswordPolicy(
                min_length=12, require_lowercase=True, require_uppercase=True, require_digits=True,
                require_symbols=False, temp_password_validity=Duration.days(3),
            ),
            mfa=cognito.Mfa.OPTIONAL,
            mfa_second_factor=cognito.MfaSecondFactor(otp=True, sms=False),
            account_recovery=cognito.AccountRecovery.EMAIL_ONLY,
            deletion_protection=True,
            removal_policy=RemovalPolicy.RETAIN,
        )

        # Functions: Python on ARM (cheaper), each with only the access it needs.
        python_function = partial(lambda_function, self)

        products_fn = python_function("ProductsFunction", "products.handler", {"PRODUCTS_TABLE": products.table_name})
        stock_fn = python_function("StockFunction", "stock.handler", {"STOCK_TABLE": stock.table_name, "PRODUCTS_TABLE": products.table_name})
        modes = (payments or Payments()).modes()
        providers_on = json.dumps(modes, separators=(",", ":"))
        channels_on = json.dumps(channels, separators=(",", ":"))
        orders_fn = python_function("OrdersFunction", "orders.handler", {
            "PRODUCTS_TABLE": products.table_name,
            "ORDERS_TABLE": orders.table_name,
            "STOCK_TABLE": stock.table_name,
            "SETTINGS_TABLE": settings.table_name,
            "PROMOS_TABLE": promos.table_name,
            # Orders only have a time limit when they can be paid.
            "PAYMENT_PROVIDERS": providers_on,
            "MESSAGE_CHANNELS": channels_on,
        })
        # The site's own data files, so both apply the same rules. Each lands in
        # /opt under its name; the rest of its folder is only for the site.
        rules_layer = partial(data_layer, self)

        address_rules = rules_layer("AddressRules", SHARED_DATA / "address", ["formats.json"], "Address and phone rules by country")
        money_rules = rules_layer("MoneyRules", SHARED_DATA, ["wallets.json", "markets.json", "plans.json"], "Mobile money and currency parities by country, and what each plan has")
        shop_rules = rules_layer("ShopRules", SHOPS / shop, ["shop.json", "shipping.json", "payments.json", "returns.json", "home.json"], f"How {shop} sells, delivers and is paid")
        settings_rules = rules_layer("SettingsRules", SHARED_DATA, ["settings.json", "staff.json", "payment-methods.json", "taxonomy.json", "catalogue.json", "timezones.json"], "What a shop can change by itself, and what each role may do")
        region_rules = rules_layer("RegionRules", SHARED_DATA / "address", ["subdivisions.json"], "The regions of each country")
        promo_rules = rules_layer("PromoRules", SHARED_DATA, ["promos.json", "utc-offsets.json"], "What a promo code can give, and the hours of each country")
        orders_fn.add_layers(address_rules, money_rules, shop_rules, settings_rules, promo_rules)
        promos.grant(orders_fn, "dynamodb:GetItem", "dynamodb:UpdateItem")

        payments_fn = python_function("PaymentsFunction", "payments.handler", {
            "ORDERS_TABLE": orders.table_name,
            "SETTINGS_TABLE": settings.table_name,
            "SITE_ORIGINS": ",".join(site_origins),
            "DEFAULT_LOCALE": site_locales(shop)[0],
            "SHOP": shop,
            "PAYMENT_PROVIDERS": providers_on,
        })
        # orders.py, which it shares code with, reads the address rules too.
        payments_fn.add_layers(address_rules, money_rules, shop_rules, settings_rules)
        settings.grant(payments_fn, "dynamodb:GetItem")
        keys = [secretsmanager.Secret.from_secret_name_v2(self, f"{name}Key", f"{shop}/{name}-key") for name in modes]
        for key in keys:
            key.grant_read(payments_fn)
        if modes:
            # Cancels what was not paid in time and puts it back on sale.
            holds_fn = python_function("HoldsFunction", "holds.handler", {
                "ORDERS_TABLE": orders.table_name,
                "STOCK_TABLE": stock.table_name,
                "PROMOS_TABLE": promos.table_name,
                "SHOP": shop,
                "PAYMENT_PROVIDERS": providers_on,
            }, seconds=120)
            holds_fn.add_layers(address_rules, money_rules, shop_rules)
            for key in keys:
                key.grant_read(holds_fn)
            orders.grant(holds_fn, "dynamodb:Query", "dynamodb:GetItem", "dynamodb:UpdateItem")
            stock.grant(holds_fn, "dynamodb:BatchGetItem", "dynamodb:UpdateItem")
            # A cancelled order gives the use of its code back.
            promos.grant(holds_fn, "dynamodb:UpdateItem")
            events.Rule(
                self, "ReleaseHolds", schedule=events.Schedule.rate(Duration.minutes(5)),
                targets=[targets.LambdaFunction(holds_fn, retry_attempts=0)],
            )
        if channels:
            message_rules = rules_layer("MessageRules", SHARED_DATA, ["messages.json", "weekends.json", "utc-offsets.json", "plans.json", "alerts.json"], "What messages say, when alerts leave, the days off and hours of each country, and what each plan has")
            # Whether, and where, a customer wants messages about an order.
            updates_fn = python_function("UpdatesFunction", "updates.handler", {"ORDERS_TABLE": orders.table_name, "MESSAGE_CHANNELS": channels_on})
            # orders.py, which it shares code with, reads the other rules.
            updates_fn.add_layers(address_rules, money_rules, shop_rules)
            orders.grant(updates_fn, "dynamodb:GetItem", "dynamodb:UpdateItem")
            # One row per order and message, gone 90 days after it was due.
            outbox = dynamodb.TableV2(
                self, "Messages",
                partition_key=dynamodb.Attribute(name="orderId", type=dynamodb.AttributeType.STRING),
                sort_key=dynamodb.Attribute(name="event", type=dynamodb.AttributeType.STRING),
                billing=dynamodb.Billing.on_demand(),
                point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                    point_in_time_recovery_enabled=True
                ),
                time_to_live_attribute="expires",
                removal_policy=RemovalPolicy.RETAIN,
                # Only what is still to be sent is in it (functions/messages.py).
                global_secondary_indexes=[dynamodb.GlobalSecondaryIndexPropsV2(
                    index_name="queue",
                    partition_key=dynamodb.Attribute(name="queue", type=dynamodb.AttributeType.STRING),
                    sort_key=dynamodb.Attribute(name="dueAt", type=dynamodb.AttributeType.STRING),
                )],
            )
            messages_fn = python_function("MessagesFunction", "messages.handler", {
                "ORDERS_TABLE": orders.table_name, "MESSAGES_TABLE": outbox.table_name,
                "SETTINGS_TABLE": settings.table_name, "SHOP": shop, "MESSAGE_CHANNELS": channels_on,
            }, seconds=60)
            messages_fn.add_layers(address_rules, shop_rules, message_rules)
            orders.grant(messages_fn, "dynamodb:GetItem")
            # What the shop is called now.
            settings.grant(messages_fn, "dynamodb:GetItem")
            outbox.grant(messages_fn, "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query")
            messages_fn.add_event_source(event_sources.DynamoEventSource(
                orders, starting_position=lambda_.StartingPosition.LATEST, batch_size=5,
                bisect_batch_on_error=True, retry_attempts=5,
                filters=[lambda_.FilterCriteria.filter({"dynamodb": {"NewImage": {"status": {"S": lambda_.FilterRule.exists()}}}})],
            ))
            events.Rule(
                self, "SendMessages", schedule=events.Schedule.rate(Duration.minutes(15)),
                targets=[targets.LambdaFunction(messages_fn, retry_attempts=0)],
            )
            # Who asked to be told when a product is back or cheaper; each row goes as soon as they were told (functions/alerts.py).
            alerts = dynamodb.TableV2(
                self, "Alerts",
                partition_key=dynamodb.Attribute(name="product", type=dynamodb.AttributeType.STRING),
                sort_key=dynamodb.Attribute(name="id", type=dynamodb.AttributeType.STRING),
                billing=dynamodb.Billing.on_demand(),
                point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                    point_in_time_recovery_enabled=True
                ),
                time_to_live_attribute="expires",
                removal_policy=RemovalPolicy.RETAIN,
                # How many one phone number has.
                global_secondary_indexes=[dynamodb.GlobalSecondaryIndexPropsV2(
                    index_name="who",
                    partition_key=dynamodb.Attribute(name="who", type=dynamodb.AttributeType.STRING),
                    projection_type=dynamodb.ProjectionType.KEYS_ONLY,
                )],
            )
            alerts_fn = python_function("AlertsFunction", "alerts.handler", {
                "ALERTS_TABLE": alerts.table_name, "PRODUCTS_TABLE": products.table_name, "STOCK_TABLE": stock.table_name, "MESSAGE_CHANNELS": channels_on,
            })
            alerts_fn.add_layers(address_rules, shop_rules, message_rules)
            alerts.grant(alerts_fn, "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem")
            products.grant(alerts_fn, "dynamodb:GetItem")
            stock.grant(alerts_fn, "dynamodb:BatchGetItem")
            alert_sender_fn = python_function("AlertSenderFunction", "alert_sender.handler", {
                "ALERTS_TABLE": alerts.table_name, "PRODUCTS_TABLE": products.table_name, "STOCK_TABLE": stock.table_name,
                "SETTINGS_TABLE": settings.table_name, "MESSAGE_CHANNELS": channels_on,
            }, seconds=300)
            alert_sender_fn.add_layers(shop_rules, message_rules)
            alerts.grant(alert_sender_fn, "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem")
            products.grant(alert_sender_fn, "dynamodb:GetItem", "dynamodb:BatchGetItem")
            stock.grant(alert_sender_fn, "dynamodb:BatchGetItem")
            settings.grant(alert_sender_fn, "dynamodb:GetItem")
            events.Rule(
                self, "SendAlerts", schedule=events.Schedule.rate(Duration.minutes(10)),
                targets=[targets.LambdaFunction(alert_sender_fn, retry_attempts=0)],
            )
            for sender in (messages_fn, alert_sender_fn):
                if "whatsapp" in channels:
                    secretsmanager.Secret.from_secret_name_v2(sender, "WhatsAppToken", f"{shop}/whatsapp-token").grant_read(sender)
                if "sms" in channels:
                    # A phone number has no ARN: allow publishing, then refuse every topic.
                    sender.add_to_role_policy(iam.PolicyStatement(actions=["sns:Publish"], resources=["*"]))
                    sender.add_to_role_policy(iam.PolicyStatement(effect=iam.Effect.DENY, actions=["sns:Publish"], resources=["arn:aws:sns:*:*:*"]))
        # Customers ask for returns here. The shop moves them on below, or with its own access (scripts/returns.py).
        return_rules = rules_layer("ReturnRules", SHARED_DATA, ["return-rights.json", "return-steps.json", "weekends.json", "utc-offsets.json"], "Returns by law, and the days off and hours of each country")
        returns_fn = python_function("ReturnsFunction", "returns.handler", {
            "ORDERS_TABLE": orders.table_name, "STOCK_TABLE": stock.table_name, "PRODUCTS_TABLE": products.table_name,
        })
        # orders.py, which it shares code with, reads the address rules too.
        returns_fn.add_layers(address_rules, money_rules, shop_rules, return_rules)
        orders.grant(returns_fn, "dynamodb:GetItem", "dynamodb:UpdateItem")
        products.grant(returns_fn, "dynamodb:BatchGetItem")
        stock.grant(returns_fn, "dynamodb:BatchGetItem", "dynamodb:UpdateItem")
        # The people who run shops have accounts of their own, shared by every shop (platform_stack.py).
        staff_table_name, staff_pool_id, staff_client_id = (
            ssm.StringParameter.value_for_string_parameter(self, STAFF_PARAMETERS + name) for name in ("table", "pool", "client")
        )
        # They see and move every order here, each within their role, and nobody else (functions/admin.py).
        admin_rules = rules_layer("AdminRules", SHARED_DATA, ["admin.json", "staff.json", "summary.json"], "The shop's lists of orders, its reasons to cancel, its summary and what each role may do")
        admin_fn = python_function("AdminFunction", "admin.handler", {
            "ORDERS_TABLE": orders.table_name, "STOCK_TABLE": stock.table_name, "PROMOS_TABLE": promos.table_name,
            "SHOP": shop, "STAFF_TABLE": staff_table_name, "STAFF_POOL": staff_pool_id,
        }, seconds=20)
        admin_fn.add_layers(address_rules, money_rules, shop_rules, return_rules, admin_rules)
        # Customers cancel their own order, or ask the shop to (functions/cancel.py). It asks the provider first whether it was paid.
        cancel_fn = python_function("CancelFunction", "cancel.handler", {
            "ORDERS_TABLE": orders.table_name, "STOCK_TABLE": stock.table_name, "PROMOS_TABLE": promos.table_name,
            "SHOP": shop, "PAYMENT_PROVIDERS": providers_on,
        })
        cancel_fn.add_layers(address_rules, money_rules, shop_rules, return_rules, admin_rules)
        orders.grant(cancel_fn, "dynamodb:GetItem", "dynamodb:UpdateItem")
        stock.grant(cancel_fn, "dynamodb:BatchGetItem", "dynamodb:UpdateItem")
        promos.grant(cancel_fn, "dynamodb:UpdateItem")
        for key in keys:
            key.grant_read(cancel_fn)
        promos.grant(admin_fn, "dynamodb:UpdateItem")
        # Sending out writes the courier's link and takes the one before it away.
        orders.grant(admin_fn, "dynamodb:Query", "dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:DeleteItem")
        stock.grant(admin_fn, "dynamodb:BatchGetItem", "dynamodb:UpdateItem")
        # What it sold and earned, read from the orders and the costs of the products; it changes nothing.
        summary_fn = python_function("SummaryFunction", "summary.handler", {
            "ORDERS_TABLE": orders.table_name, "PRODUCTS_TABLE": products.table_name, "SHOP": shop, "STAFF_TABLE": staff_table_name, "STAFF_POOL": staff_pool_id,
        }, seconds=20)
        summary_fn.add_layers(money_rules, shop_rules, return_rules, admin_rules)
        orders.grant(summary_fn, "dynamodb:Query")
        products.grant(summary_fn, "dynamodb:Scan")
        # What the shop changes by itself. Publishing it has the site built again, on the Amplify app from cdk context.
        settings_fn = python_function("SettingsFunction", "settings.handler", {
            "SETTINGS_TABLE": settings.table_name, "PRODUCTS_TABLE": products.table_name, "PHOTOS_BUCKET": photos.bucket_name,
            "SHOP": shop, "STAFF_TABLE": staff_table_name, "STAFF_POOL": staff_pool_id,
            **({"AMPLIFY_APP": site_app, "AMPLIFY_BRANCH": site.branch} if site else {}),
        }, seconds=20)
        settings_fn.add_layers(shop_rules, settings_rules, money_rules, region_rules)
        settings.grant(settings_fn, "dynamodb:Query", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem")
        # The home page names products, and shows photos.
        products.grant(settings_fn, "dynamodb:BatchGetItem")
        settings_fn.add_to_role_policy(iam.PolicyStatement(actions=["s3:GetObject", "s3:PutObject"], resources=[photos.arn_for_objects("photos/*")]))
        settings.grant(orders_fn, "dynamodb:GetItem")
        # Its products. Prices, and which ones are on sale, are in force at once; texts and photos go through a draft,
        # and the site is built again with them.
        catalogue_rules = rules_layer("CatalogueRules", SHARED_DATA, ["catalogue.json", "measures.json", "staff.json", "taxonomy.json", "plans.json", "summary.json"], "Limits for products, the departments, and what each role and plan may do")
        catalogue_shop = rules_layer("CatalogueShop", SHOPS / shop, ["shop.json", "brands.json"], "The shop's languages, currency and brands")
        catalogue_fn = python_function("CatalogueFunction", "catalogue.handler", {
            "PRODUCTS_TABLE": products.table_name, "SETTINGS_TABLE": settings.table_name, "PHOTOS_BUCKET": photos.bucket_name,
            "SHOP": shop, "STAFF_TABLE": staff_table_name, "STAFF_POOL": staff_pool_id,
            **({"AMPLIFY_APP": site_app, "AMPLIFY_BRANCH": site.branch} if site else {}),
        }, seconds=20)
        catalogue_fn.add_layers(catalogue_rules, catalogue_shop)
        products.grant(catalogue_fn, "dynamodb:Scan", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem")
        # Only the drafts and earlier editions of products, not the shop's settings beside them.
        catalogue_fn.add_to_role_policy(iam.PolicyStatement(
            actions=["dynamodb:Query", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"], resources=[settings.table_arn],
            conditions={"ForAllValues:StringLike": {"dynamodb:LeadingKeys": ["product", "product#*"]}},
        ))
        catalogue_fn.add_to_role_policy(iam.PolicyStatement(actions=["s3:GetObject", "s3:PutObject"], resources=[photos.arn_for_objects("photos/*")]))
        # Its promo codes: the staff make and stop them, and shoppers ask what one gives.
        promos_fn = python_function("PromosFunction", "promos.handler", {
            "PROMOS_TABLE": promos.table_name, "SHOP": shop, "STAFF_TABLE": staff_table_name, "STAFF_POOL": staff_pool_id,
        })
        promos_fn.add_layers(catalogue_rules, catalogue_shop, promo_rules)
        promos.grant(promos_fn, "dynamodb:Query", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem")
        # What is left of them, for whoever counts and unpacks (functions/stockroom.py).
        stockroom_fn = python_function("StockroomFunction", "stockroom.handler", {
            "STOCK_TABLE": stock.table_name, "PRODUCTS_TABLE": products.table_name, "ORDERS_TABLE": orders.table_name, "PHOTOS_BUCKET": photos.bucket_name,
            "SHOP": shop, "STAFF_TABLE": staff_table_name, "STAFF_POOL": staff_pool_id,
        }, seconds=20)
        stockroom_fn.add_layers(catalogue_rules, catalogue_shop, return_rules)
        stock.grant(stockroom_fn, "dynamodb:Scan", "dynamodb:GetItem", "dynamodb:UpdateItem")
        products.grant(stockroom_fn, "dynamodb:Scan", "dynamodb:GetItem")
        orders.grant(stockroom_fn, "dynamodb:Query")
        stockroom_fn.add_to_role_policy(iam.PolicyStatement(actions=["s3:GetObject"], resources=[photos.arn_for_objects("photos/*")]))
        if channels:
            # How many people wait for a colour and size, or for a lower price, beside its stock and its price.
            for function in (catalogue_fn, stockroom_fn):
                function.add_environment("ALERTS_TABLE", alerts.table_name)
                alerts.grant(function, "dynamodb:Scan", "dynamodb:Query")
        if site:
            branch = self.format_arn(service="amplify", resource="apps", resource_name=f"{site_app}/branches/{site.branch}")
            for function in (settings_fn, catalogue_fn):
                function.add_to_role_policy(iam.PolicyStatement(actions=["amplify:StartJob"], resources=[f"{branch}/jobs/*"]))
                function.add_to_role_policy(iam.PolicyStatement(actions=["amplify:ListJobs"], resources=[branch, f"{branch}/jobs/*"]))
        staff_pool = cognito.UserPool.from_user_pool_id(self, "StaffPool", staff_pool_id)
        for function in (admin_fn, settings_fn, catalogue_fn, stockroom_fn, promos_fn, summary_fn):
            # Only who works in this shop, or for the platform; never another shop's team, and nothing to change.
            function.add_to_role_policy(iam.PolicyStatement(
                actions=["dynamodb:GetItem"], resources=[self.format_arn(service="dynamodb", resource="table", resource_name=staff_table_name)],
                conditions={"ForAllValues:StringEquals": {"dynamodb:LeadingKeys": [shop, "*"]}},
            ))
            staff_pool.grant(function, "cognito-idp:AdminGetUser")
        # The shop's name, for the console of every shop; it is kept apart from the teams.
        settings_fn.add_to_role_policy(iam.PolicyStatement(
            actions=["dynamodb:PutItem"], resources=[self.format_arn(service="dynamodb", resource="table", resource_name=staff_table_name)],
            conditions={"ForAllValues:StringEquals": {"dynamodb:LeadingKeys": [f"name#{shop}"]}},
        ))
        # Couriers hand parcels over here, with a link instead of an account.
        handover_fn = python_function("HandoverFunction", "handover.handler", {"ORDERS_TABLE": orders.table_name})
        handover_fn.add_layers(shop_rules, money_rules, admin_rules)
        orders.grant(handover_fn, "dynamodb:GetItem", "dynamodb:UpdateItem")
        # What the platform settled with the shop: its plan, and whether it may take orders (functions/terms.py). They read
        # that at every request, and nothing of the team beside it.
        for function in (orders_fn, payments_fn, stock_fn, settings_fn, stockroom_fn, promos_fn, admin_fn, handover_fn, catalogue_fn, summary_fn, *([messages_fn, updates_fn, alerts_fn, alert_sender_fn] if channels else [])):
            function.add_environment("TERMS_TABLE", staff_table_name)
            function.add_environment("SHOP", shop)
            function.add_to_role_policy(iam.PolicyStatement(
                actions=["dynamodb:GetItem"], resources=[self.format_arn(service="dynamodb", resource="table", resource_name=staff_table_name)],
                conditions={"ForAllValues:StringEquals": {"dynamodb:LeadingKeys": [f"terms#{shop}"]}},
            ))
        if site:
            # The platform says when that changed (functions/console.py), and the shop has its own site built again.
            events.Rule(
                self, "TermsChanged", event_pattern=events.EventPattern(source=[TERMS_SOURCE], detail_type=[TERMS_CHANGED], detail={"shop": [shop]}),
                targets=[targets.LambdaFunction(settings_fn, retry_attempts=2)],
            )
        # With the ones above, the only functions that may change an order.
        orders.grant(payments_fn, "dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem")
        products.grant_read_data(products_fn)
        products.grant_read_data(orders_fn)
        orders.grant(orders_fn, "dynamodb:PutItem", "dynamodb:Query", "dynamodb:GetItem")
        stock.grant(orders_fn, "dynamodb:BatchGetItem", "dynamodb:UpdateItem")
        stock.grant(stock_fn, "dynamodb:BatchGetItem")
        products.grant(stock_fn, "dynamodb:BatchGetItem")

        api, stage = open_api(self, site_origins)

        # Social sign-in: a Cognito domain for the OAuth round trip, and each
        # provider whose id is configured. Users come back to the sign-in page
        # of their language on any site origin.
        providers: list[tuple[str, cognito.UserPoolClientIdentityProvider, Construct]] = []
        o_auth = None
        if social:
            domain = user_pool.add_domain(
                "AuthDomain", cognito_domain=cognito.CognitoDomainOptions(domain_prefix=social.domain_prefix)
            )
            if social.google_client_id:
                providers.append(("google", cognito.UserPoolClientIdentityProvider.GOOGLE, cognito.UserPoolIdentityProviderGoogle(
                    self, "Google", user_pool=user_pool, client_id=social.google_client_id,
                    client_secret_value=SecretValue.secrets_manager(f"{shop}/{GOOGLE_SECRET}"),
                    scopes=["openid", "email", "profile"],
                    attribute_mapping=cognito.AttributeMapping(
                        email=cognito.ProviderAttribute.GOOGLE_EMAIL,
                        email_verified=cognito.ProviderAttribute.GOOGLE_EMAIL_VERIFIED,
                        fullname=cognito.ProviderAttribute.GOOGLE_NAME,
                    ),
                )))
            if social.facebook_app_id:
                providers.append(("facebook", cognito.UserPoolClientIdentityProvider.FACEBOOK, cognito.UserPoolIdentityProviderFacebook(
                    self, "Facebook", user_pool=user_pool, client_id=social.facebook_app_id,
                    # A dynamic reference, resolved by CloudFormation at deploy time.
                    client_secret=SecretValue.secrets_manager(f"{shop}/{FACEBOOK_SECRET}").unsafe_unwrap(),
                    scopes=["public_profile", "email"],
                    attribute_mapping=cognito.AttributeMapping(
                        email=cognito.ProviderAttribute.FACEBOOK_EMAIL,
                        fullname=cognito.ProviderAttribute.FACEBOOK_NAME,
                    ),
                )))
            if social.instagram_app_id:
                providers.append(("instagram", cognito.UserPoolClientIdentityProvider.custom("Instagram"),
                                  self._instagram_bridge(shop, social, user_pool, api, python_function)))
            locales = site_locales(shop)
            o_auth = cognito.OAuthSettings(
                flows=cognito.OAuthFlows(authorization_code_grant=True),
                scopes=[cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
                callback_urls=[f"{o}/{l}/account/sign-in/" for o in site_origins for l in locales],
                logout_urls=[f"{o}/{l}/" for o in site_origins for l in locales],
            )
            CfnOutput(self, "AuthDomain", value=f"{social.domain_prefix}.auth.{self.region}.amazoncognito.com")
            CfnOutput(self, "AuthProviders", value=",".join(p[0] for p in providers) or "none")

        web_client = user_pool.add_client(
            "WebClient",
            auth_flows=cognito.AuthFlow(user_srp=True),
            generate_secret=False,  # A browser cannot keep a secret.
            prevent_user_existence_errors=True,
            enable_token_revocation=True,
            access_token_validity=Duration.hours(1),
            id_token_validity=Duration.hours(1),
            refresh_token_validity=Duration.days(30),
            **(
                {
                    "o_auth": o_auth,
                    "supported_identity_providers": [cognito.UserPoolClientIdentityProvider.COGNITO, *(p[1] for p in providers)],
                }
                if o_auth
                else {}
            ),
        )
        for _, _, provider in providers:
            web_client.node.add_dependency(provider)
        signed_in = authorizers.HttpUserPoolAuthorizer(
            "CustomerAuthorizer", user_pool, user_pool_clients=[web_client]
        )
        staff_only = authorizers.HttpUserPoolAuthorizer(
            "StaffAuthorizer", staff_pool, user_pool_clients=[cognito.UserPoolClient.from_user_pool_client_id(self, "StaffClient", staff_client_id)]
        )
        products_integration = integrations.HttpLambdaIntegration("ProductsIntegration", products_fn)
        orders_integration = integrations.HttpLambdaIntegration("OrdersIntegration", orders_fn)
        api.add_routes(path="/products", methods=[apigw.HttpMethod.GET], integration=products_integration)
        api.add_routes(path="/products/{id}", methods=[apigw.HttpMethod.GET], integration=products_integration)
        api.add_routes(
            path="/availability", methods=[apigw.HttpMethod.GET],
            integration=integrations.HttpLambdaIntegration("StockIntegration", stock_fn),
        )
        api.add_routes(
            path="/orders",
            methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST],
            integration=orders_integration,
            authorizer=signed_in,
        )
        api.add_routes(
            path="/orders/{orderId}",
            methods=[apigw.HttpMethod.GET],
            integration=orders_integration,
            authorizer=signed_in,
        )

        # Open to people without an account: the key in the request opens one order (functions/guest.py).
        place = api.add_routes(path="/guest/orders", methods=[apigw.HttpMethod.POST], integration=orders_integration)
        find = api.add_routes(path="/guest/orders/find", methods=[apigw.HttpMethod.POST], integration=orders_integration)
        api.add_routes(path="/guest/orders/{orderId}", methods=[apigw.HttpMethod.GET], integration=orders_integration)
        slow_down(stage, [*place, *find])

        payments_integration = integrations.HttpLambdaIntegration("PaymentsIntegration", payments_fn)
        api.add_routes(path="/guest/orders/{orderId}/payment", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=payments_integration)
        api.add_routes(
            path="/orders/{orderId}/payment",
            methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST],
            integration=payments_integration,
            authorizer=signed_in,
        )
        returns_integration = integrations.HttpLambdaIntegration("ReturnsIntegration", returns_fn)
        api.add_routes(path="/orders/{orderId}/returns", methods=[apigw.HttpMethod.POST], integration=returns_integration, authorizer=signed_in)
        api.add_routes(path="/guest/orders/{orderId}/returns", methods=[apigw.HttpMethod.POST], integration=returns_integration)
        cancel_integration = integrations.HttpLambdaIntegration("CancelIntegration", cancel_fn)
        api.add_routes(path="/orders/{orderId}/cancel", methods=[apigw.HttpMethod.POST], integration=cancel_integration, authorizer=signed_in)
        api.add_routes(path="/guest/orders/{orderId}/cancel", methods=[apigw.HttpMethod.POST], integration=cancel_integration)
        admin_integration = integrations.HttpLambdaIntegration("AdminIntegration", admin_fn)
        api.add_routes(path="/admin/orders", methods=[apigw.HttpMethod.GET], integration=admin_integration, authorizer=staff_only)
        api.add_routes(path="/admin/orders/{orderId}", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=admin_integration, authorizer=staff_only)
        settings_integration = integrations.HttpLambdaIntegration("SettingsIntegration", settings_fn)
        # Open: the site's build asks for it, and the site shows all of it.
        api.add_routes(path="/settings", methods=[apigw.HttpMethod.GET], integration=settings_integration)
        api.add_routes(path="/admin/settings", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=settings_integration, authorizer=staff_only)
        catalogue_integration = integrations.HttpLambdaIntegration("CatalogueIntegration", catalogue_fn)
        # Open too, for the same build.
        api.add_routes(path="/catalogue", methods=[apigw.HttpMethod.GET], integration=catalogue_integration)
        api.add_routes(path="/admin/products", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=catalogue_integration, authorizer=staff_only)
        api.add_routes(path="/admin/products/{id}", methods=[apigw.HttpMethod.GET], integration=catalogue_integration, authorizer=staff_only)
        api.add_routes(path="/admin/stock", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=integrations.HttpLambdaIntegration("StockroomIntegration", stockroom_fn), authorizer=staff_only)
        promos_integration = integrations.HttpLambdaIntegration("PromosIntegration", promos_fn)
        api.add_routes(path="/admin/promos", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=promos_integration, authorizer=staff_only)
        api.add_routes(path="/admin/summary", methods=[apigw.HttpMethod.GET], integration=integrations.HttpLambdaIntegration("SummaryIntegration", summary_fn), authorizer=staff_only)
        # Open to shoppers without an account, and slowed down so that nobody guesses codes.
        slow_down(stage, api.add_routes(path="/promo", methods=[apigw.HttpMethod.POST], integration=promos_integration))
        if modes:
            # Open to the providers. What they send is never trusted, only looked into (functions/payments.py).
            api.add_routes(path="/payments/{provider}", methods=[apigw.HttpMethod.POST], integration=payments_integration)
            CfnOutput(self, "PaymentProviders", value=",".join(modes))

        if channels:
            updates_integration = integrations.HttpLambdaIntegration("UpdatesIntegration", updates_fn)
            api.add_routes(path="/orders/{orderId}/updates", methods=[apigw.HttpMethod.POST], integration=updates_integration, authorizer=signed_in)
            api.add_routes(path="/guest/orders/{orderId}/updates", methods=[apigw.HttpMethod.POST], integration=updates_integration)
            slow_down(stage, api.add_routes(path="/alerts", methods=[apigw.HttpMethod.POST], integration=integrations.HttpLambdaIntegration("AlertsIntegration", alerts_fn)))
            CfnOutput(self, "MessageChannels", value=",".join(channels))

        # Open, since couriers have no account: the secret in the link is the key (functions/handover.py).
        api.add_routes(
            path="/handover", methods=[apigw.HttpMethod.POST],
            integration=integrations.HttpLambdaIntegration("HandoverIntegration", handover_fn),
        )

        # These four become the web app's PUBLIC_* settings (see README).
        CfnOutput(self, "ApiUrl", value=stage.url)
        CfnOutput(self, "Region", value=self.region)
        CfnOutput(self, "UserPoolId", value=user_pool.user_pool_id)
        CfnOutput(self, "UserPoolClientId", value=web_client.user_pool_client_id)
        CfnOutput(self, "PhotosUrl", value=f"https://{photos.bucket_regional_domain_name}")
        CfnOutput(self, "ProductsTableName", value=products.table_name)
        CfnOutput(self, "StockTableName", value=stock.table_name)
        CfnOutput(self, "OrdersTableName", value=orders.table_name)

        if made:
            # A shop made from the console has no folder in the code: its site draws it from these answers (web/scripts/shop-made.mjs).
            answers = SHOPS / shop / "answers.json"
            settings_of_the_site = {
                "SHOP": shop,
                **({"SHOP_ANSWERS": answers.read_text(encoding="utf-8").strip(), "SHOP_URL": site_origins[0]} if answers.exists() else {}),
                "PUBLIC_API_URL": stage.url,
                "PUBLIC_PHOTOS_URL": f"https://{photos.bucket_regional_domain_name}",
                "PUBLIC_AWS_REGION": self.region,
                "PUBLIC_USER_POOL_ID": user_pool.user_pool_id,
                "PUBLIC_USER_POOL_CLIENT_ID": web_client.user_pool_client_id,
                "PUBLIC_STAFF_API_URL": ssm.StringParameter.value_for_string_parameter(self, STAFF_PARAMETERS + "api"),
                "PUBLIC_STAFF_POOL_ID": staff_pool_id,
                "PUBLIC_STAFF_CLIENT_ID": staff_client_id,
                **({"PUBLIC_AUTH_DOMAIN": f"{social.domain_prefix}.auth.{self.region}.amazoncognito.com", "PUBLIC_AUTH_PROVIDERS": ",".join(p[0] for p in providers)} if social and providers else {}),
                **({"PUBLIC_PAYMENT_PROVIDERS": ",".join(modes)} if modes else {}),
                **({"PUBLIC_MESSAGE_CHANNELS": ",".join(channels)} if channels else {}),
            }
            amplify.CfnBranch(
                self, "SiteBranch", app_id=site_app, branch_name=site.branch, stage="PRODUCTION", framework="Astro",
                enable_auto_build=False,  # What is merged reaches a shop when it is updated, not before (functions/versions.py).
                environment_variables=[amplify.CfnBranch.EnvironmentVariableProperty(name=k, value=v) for k, v in settings_of_the_site.items()],
            )
            CfnOutput(self, "SiteApp", value=site_app)
            CfnOutput(self, "SiteUrl", value=site_origins[0])

    def _instagram_bridge(self, shop: str, social: SocialSignIn, user_pool: cognito.UserPool, api: apigw.HttpApi, python_function) -> Construct:
        """The OIDC bridge for Instagram, and the Cognito provider that uses it."""
        instagram_secret = f"{shop}/{INSTAGRAM_SECRET}"
        # The name Cognito uses for itself when it calls the Instagram bridge.
        bridge_client_id = f"{shop}-cognito"
        issuer = f"{api.api_endpoint}/oidc/instagram"
        # Tokens are signed inside KMS; the private key never leaves it.
        signing_key = kms.Key(
            self, "InstagramSigningKey",
            description="Signs the ID tokens of the Instagram sign-in bridge",
            key_spec=kms.KeySpec.RSA_2048, key_usage=kms.KeyUsage.SIGN_VERIFY,
            removal_policy=RemovalPolicy.RETAIN,
        )
        # What Cognito presents to the bridge's token endpoint, generated at deploy.
        client_secret = secretsmanager.Secret(
            self, "InstagramBridgeClientSecret",
            description="Cognito's client secret for the Instagram sign-in bridge",
            generate_secret_string=secretsmanager.SecretStringGenerator(password_length=48, exclude_punctuation=True),
        )
        bridge = python_function("InstagramBridgeFunction", "instagram_oidc.handler", {
            "ISSUER": issuer,
            "COGNITO_REDIRECT_URI": f"https://{social.domain_prefix}.auth.{self.region}.amazoncognito.com/oauth2/idpresponse",
            "CLIENT_ID": bridge_client_id,
            "CLIENT_SECRET_ARN": client_secret.secret_arn,
            "INSTAGRAM_APP_ID": social.instagram_app_id or "",
            "INSTAGRAM_SECRET_NAME": instagram_secret,
            "KMS_KEY_ID": signing_key.key_id,
        })
        signing_key.grant(bridge, "kms:Sign", "kms:GetPublicKey")
        client_secret.grant_read(bridge)
        secretsmanager.Secret.from_secret_name_v2(self, "InstagramAppSecret", instagram_secret).grant_read(bridge)
        api.add_routes(
            path="/oidc/instagram/{proxy+}",
            methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST],
            integration=integrations.HttpLambdaIntegration("InstagramBridgeIntegration", bridge),
        )
        return cognito.UserPoolIdentityProviderOidc(
            self, "Instagram", user_pool=user_pool, name="Instagram",
            client_id=bridge_client_id,
            # A dynamic reference, resolved by CloudFormation at deploy time.
            client_secret=client_secret.secret_value.unsafe_unwrap(),
            issuer_url=issuer,
            endpoints=cognito.OidcEndpoints(
                authorization=f"{issuer}/authorize", token=f"{issuer}/token",
                user_info=f"{issuer}/userinfo", jwks_uri=f"{issuer}/jwks",
            ),
            scopes=["openid", "profile", "email"],
            attribute_request_method=cognito.OidcAttributeRequestMethod.GET,
            attribute_mapping=cognito.AttributeMapping(
                email=cognito.ProviderAttribute.other("email"),
                email_verified=cognito.ProviderAttribute.other("email_verified"),
                fullname=cognito.ProviderAttribute.other("name"),
                preferred_username=cognito.ProviderAttribute.other("preferred_username"),
            ),
        )
