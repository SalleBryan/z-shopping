import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

from z_shopping.backend_stack import BackendStack


@pytest.fixture(scope="module")
def template():
    app = cdk.App()
    stack = BackendStack(app, "Test", site_origins=["https://shop.example.com"])
    return Template.from_stack(stack)


def test_tables_are_on_demand_with_point_in_time_recovery(template):
    template.resource_count_is("AWS::DynamoDB::GlobalTable", 2)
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


def test_no_function_can_delete_update_or_wildcard_dynamodb(template):
    actions = set()
    for policy in template.find_resources("AWS::IAM::Policy").values():
        for statement in policy["Properties"]["PolicyDocument"]["Statement"]:
            listed = statement["Action"]
            actions.update(listed if isinstance(listed, list) else [listed])
    assert actions & {"dynamodb:DeleteItem", "dynamodb:UpdateItem", "dynamodb:*"} == set()
    assert "dynamodb:PutItem" in actions


def test_orders_function_prices_delivery_from_the_storefront_data(template):
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "Handler": "orders.handler",
            "Environment": {
                "Variables": Match.object_like({
                    "SHIPPING_METHODS": Match.string_like_regexp('"id":"standard"'),
                    "SHIP_TO_COUNTRIES": Match.string_like_regexp('"FR"'),
                })
            },
        },
    )
