"""Z-Shopping backend: catalogue and orders API, customer accounts, data."""

from __future__ import annotations

import json
from pathlib import Path

import jsii
from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
from aws_cdk import aws_apigateway as apigw_v1
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_authorizers as authorizers
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from constructs import Construct

FUNCTIONS_DIR = Path(__file__).resolve().parent.parent / "functions"
# The storefront's data files are the single source for delivery prices and countries.
WEB_DATA = Path(__file__).resolve().parents[2] / "web" / "src" / "data"


def delivery_environment() -> dict[str, str]:
    methods = json.loads((WEB_DATA / "shipping.json").read_text(encoding="utf-8"))
    settings = json.loads((WEB_DATA / "settings.json").read_text(encoding="utf-8"))
    # Only what pricing needs; labels stay in the web app.
    slim = [{k: m[k] for k in ("id", "price", "freeOver") if k in m} for m in methods]
    return {
        "SHIPPING_METHODS": json.dumps(slim, separators=(",", ":")),
        "SHIP_TO_COUNTRIES": json.dumps(settings["shipToCountries"], separators=(",", ":")),
    }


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


class BackendStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, *, site_origins: list[str], **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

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
            removal_policy=RemovalPolicy.RETAIN,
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
        web_client = user_pool.add_client(
            "WebClient",
            auth_flows=cognito.AuthFlow(user_srp=True),
            generate_secret=False,  # A browser cannot keep a secret.
            prevent_user_existence_errors=True,
            enable_token_revocation=True,
            access_token_validity=Duration.hours(1),
            id_token_validity=Duration.hours(1),
            refresh_token_validity=Duration.days(30),
        )
        cognito.CfnUserPoolGroup(
            self, "AdminGroup", user_pool_id=user_pool.user_pool_id, group_name="admin",
            description="Staff who will manage the catalogue",
        )

        # Functions: Python on ARM (cheaper), each with only the access it needs.
        def python_function(name: str, handler: str, env: dict[str, str]) -> lambda_.Function:
            log_group = logs.LogGroup(
                self, f"{name}Logs", retention=logs.RetentionDays.ONE_MONTH,
                removal_policy=RemovalPolicy.DESTROY,
            )
            return lambda_.Function(
                self, name,
                runtime=lambda_.Runtime.PYTHON_3_13,
                architecture=lambda_.Architecture.ARM_64,
                handler=handler,
                code=lambda_.Code.from_asset(str(FUNCTIONS_DIR), exclude=["__pycache__", "*.pyc"]),
                memory_size=256,
                timeout=Duration.seconds(10),
                environment=env,
                log_group=log_group,
            )

        products_fn = python_function("ProductsFunction", "products.handler", {"PRODUCTS_TABLE": products.table_name})
        orders_fn = python_function(
            "OrdersFunction", "orders.handler",
            {"PRODUCTS_TABLE": products.table_name, "ORDERS_TABLE": orders.table_name, **delivery_environment()},
        )
        products.grant_read_data(products_fn)
        products.grant_read_data(orders_fn)
        orders.grant(orders_fn, "dynamodb:PutItem", "dynamodb:Query", "dynamodb:GetItem")

        # API. CORS only for the site's own origins; throttled against abuse.
        api = apigw.HttpApi(
            self, "Api",
            create_default_stage=False,
            cors_preflight=apigw.CorsPreflightOptions(
                allow_origins=site_origins,
                allow_methods=[apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST],
                allow_headers=["authorization", "content-type"],
                max_age=Duration.days(1),
            ),
        )
        access_logs = logs.LogGroup(self, "ApiAccessLogs", retention=logs.RetentionDays.THREE_MONTHS)
        stage = apigw.HttpStage(
            self, "DefaultStage",
            http_api=api,
            stage_name="$default",
            auto_deploy=True,
            throttle=apigw.ThrottleSettings(rate_limit=20, burst_limit=40),
            access_log_settings=_AccessLogs(access_logs),
        )

        signed_in = authorizers.HttpUserPoolAuthorizer(
            "CustomerAuthorizer", user_pool, user_pool_clients=[web_client]
        )
        products_integration = integrations.HttpLambdaIntegration("ProductsIntegration", products_fn)
        orders_integration = integrations.HttpLambdaIntegration("OrdersIntegration", orders_fn)
        api.add_routes(path="/products", methods=[apigw.HttpMethod.GET], integration=products_integration)
        api.add_routes(path="/products/{id}", methods=[apigw.HttpMethod.GET], integration=products_integration)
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

        # These four become the web app's PUBLIC_* settings (see README).
        CfnOutput(self, "ApiUrl", value=stage.url)
        CfnOutput(self, "Region", value=self.region)
        CfnOutput(self, "UserPoolId", value=user_pool.user_pool_id)
        CfnOutput(self, "UserPoolClientId", value=web_client.user_pool_client_id)
        CfnOutput(self, "ProductsTableName", value=products.table_name)
