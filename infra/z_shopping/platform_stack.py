"""What every shop shares: the accounts of the people who run them, and who works where.

Deployed once, before the shops. It holds nothing about customers or orders:
each shop's own stack keeps those, and only looks up here whether the person
asking works in that shop (functions/staff.py). Its names are left in SSM
parameters, so a shop can be deployed without touching it.
"""

from __future__ import annotations

import json
from typing import Any

from aws_cdk import CfnOutput, Duration, IgnoreMode, RemovalPolicy, Stack
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_authorizers as authorizers
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_codebuild as codebuild
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_events as events
from aws_cdk import aws_events_targets as targets
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_ssm as ssm
from constructs import Construct

from .backend_stack import SHARED_DATA, SHOPS, STAFF_PARAMETERS, TERMS_SOURCE, data_layer, github_repo, github_token, lambda_function, open_api, shop_data

# As in functions/new_shop.py.
ALL_SHOPS, ASKED_FOR = "all#shops", "Shop asked for"
# As in functions/versions.py.
ALL_UPDATES, UPDATE_ASKED_FOR = "all#updates", "Update asked for"


class PlatformStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, *, site_origins: list[str], github: str | None = None, **kwargs: Any) -> None:
        super().__init__(scope, construct_id, **kwargs)
        rules = json.loads((SHARED_DATA / "staff.json").read_text(encoding="utf-8"))
        # A shop's pages for its staff are on its own site, so every shop may call this. Where shops are made from the
        # console, their addresses are not known here, so any site may ask: what lets someone in is their token, which a
        # browser never sends by itself.
        origins = sorted({*site_origins, *(shop_data(p.name, "shop.json")["url"].rstrip("/") for p in SHOPS.iterdir())})
        if github:
            origins = ["https://*", *(o for o in origins if not o.startswith("https://"))]

        staff = dynamodb.TableV2(
            self, "Staff",
            partition_key=dynamodb.Attribute(name="shop", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="id", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(point_in_time_recovery_enabled=True),
            deletion_protection=True,
            removal_policy=RemovalPolicy.RETAIN,
            # The shops one person works in.
            global_secondary_indexes=[dynamodb.GlobalSecondaryIndexPropsV2(
                index_name="person",
                partition_key=dynamodb.Attribute(name="person", type=dynamodb.AttributeType.STRING),
                sort_key=dynamodb.Attribute(name="shop", type=dynamodb.AttributeType.STRING),
            )],
        )

        shared = data_layer(self, "StaffRules", SHARED_DATA, ["staff.json", "plans.json", "new-shop.json", "settings.json", "locales.json", "rates.json", "utc-offsets.json", "releases.json"], "What each role may do, the plans, what a new shop may be, and the versions")
        # /opt/shops/<shop>/shop.json: which shops there are, their names and addresses.
        shops = lambda_.LayerVersion(
            self, "Shops", description="Every shop's settings",
            code=lambda_.Code.from_asset(str(SHOPS.parent), exclude=["*", "!shops/", "!shops/*/", "!shops/*/shop.json"], ignore_mode=IgnoreMode.GIT),
        )
        mail_fn = lambda_function(self, "InvitationFunction", "console.invitation", {"STAFF_TABLE": staff.table_name})
        mail_fn.add_layers(shared, shops)
        # Only what each shop is called now.
        mail_fn.add_to_role_policy(iam.PolicyStatement(
            actions=["dynamodb:GetItem"], resources=[staff.table_arn], conditions={"ForAllValues:StringLike": {"dynamodb:LeadingKeys": ["name#*"]}},
        ))
        mail_fn.add_to_role_policy(iam.PolicyStatement(
            actions=["dynamodb:Query"], resources=[staff.table_arn], conditions={"ForAllValues:StringEquals": {"dynamodb:LeadingKeys": [ALL_SHOPS]}},
        ))

        # Nobody signs up here: an owner invites them.
        pool = cognito.UserPool(
            self, "StaffPool",
            feature_plan=cognito.FeaturePlan.LITE,
            self_sign_up_enabled=False,
            sign_in_aliases=cognito.SignInAliases(email=True),
            standard_attributes=cognito.StandardAttributes(email=cognito.StandardAttribute(required=True, mutable=True)),
            # Which shop invited them last and in which language, for the email.
            custom_attributes={"invite": cognito.StringAttribute(max_len=80, mutable=True)},
            password_policy=cognito.PasswordPolicy(
                min_length=12, require_lowercase=True, require_uppercase=True, require_digits=True, require_symbols=False,
                temp_password_validity=Duration.days(rules["inviteDays"]),
            ),
            # Asked of everyone who set it up; the APIs refuse a role that needs it without (functions/staff.py).
            mfa=cognito.Mfa.OPTIONAL,
            mfa_second_factor=cognito.MfaSecondFactor(otp=True, sms=False),
            account_recovery=cognito.AccountRecovery.EMAIL_ONLY,
            lambda_triggers=cognito.UserPoolTriggers(custom_message=mail_fn),
            deletion_protection=True,
            removal_policy=RemovalPolicy.RETAIN,
        )
        client = pool.add_client(
            "Console",
            auth_flows=cognito.AuthFlow(user_srp=True),
            generate_secret=False,  # A browser cannot keep a secret.
            prevent_user_existence_errors=True,
            enable_token_revocation=True,
            access_token_validity=Duration.minutes(30),
            id_token_validity=Duration.minutes(30),
            refresh_token_validity=Duration.days(7),
        )

        console_fn = lambda_function(self, "ConsoleFunction", "console.handler", {"STAFF_TABLE": staff.table_name, "STAFF_POOL": pool.user_pool_id}, seconds=20)
        console_fn.add_layers(shared, shops)
        staff.grant(
            console_fn, "dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:ConditionCheckItem",
        )
        pool.grant(
            console_fn, "cognito-idp:AdminGetUser", "cognito-idp:AdminCreateUser", "cognito-idp:AdminDeleteUser", "cognito-idp:AdminUpdateUserAttributes",
        )

        # Says that a shop's plan changed, or that it was suspended or reopened; the shop's own stack does the rest.
        bus = events.EventBus.from_event_bus_name(self, "Bus", "default")
        console_fn.add_to_role_policy(iam.PolicyStatement(
            actions=["events:PutEvents"], resources=[bus.event_bus_arn], conditions={"StringEquals": {"events:source": TERMS_SOURCE}},
        ))

        if github:
            self._set_up_shops(github, site_origins, staff, console_fn)

        api, stage = open_api(self, origins)
        signed_in = authorizers.HttpUserPoolAuthorizer("StaffAuthorizer", pool, user_pool_clients=[client])
        console = integrations.HttpLambdaIntegration("ConsoleIntegration", console_fn)
        api.add_routes(path="/me", methods=[apigw.HttpMethod.GET], integration=console, authorizer=signed_in)
        api.add_routes(path="/shops", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=console, authorizer=signed_in)
        api.add_routes(path="/updates", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=console, authorizer=signed_in)
        api.add_routes(path="/shops/{shop}", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=console, authorizer=signed_in)
        api.add_routes(path="/shops/{shop}/team", methods=[apigw.HttpMethod.GET, apigw.HttpMethod.POST], integration=console, authorizer=signed_in)

        for name, value in (("table", staff.table_name), ("pool", pool.user_pool_id), ("client", client.user_pool_client_id), ("api", stage.url)):
            ssm.StringParameter(self, f"Staff{name.capitalize()}Name", parameter_name=STAFF_PARAMETERS + name, string_value=value)
        # These three become every site's PUBLIC_STAFF_* settings (see README).
        CfnOutput(self, "StaffApiUrl", value=stage.url)
        CfnOutput(self, "StaffPoolId", value=pool.user_pool_id)
        CfnOutput(self, "StaffClientId", value=client.user_pool_client_id)

    def _set_up_shops(self, github: str, site_origins: list[str], staff: dynamodb.TableV2, console_fn: lambda_.Function) -> None:
        """Builds the backend and the site of a shop as soon as the console asks for it, new or updated (scripts/set_up_shop.py).

        The job may do what `cdk deploy` does, which is nearly everything in this
        account. So nothing can start it with orders of its own: the console only
        says which shop is asked for, and the rule passes on that name and whether
        it is new or updated. Which code runs is looked up on the main branch.
        """
        owner, repo = github_repo(github)
        # Also reads the code once the repository is private.
        access = codebuild.GitHubSourceCredentials(self, "GitHub", access_token=github_token())
        image = codebuild.BuildEnvironment(build_image=codebuild.LinuxBuildImage.STANDARD_7_0, compute_type=codebuild.ComputeType.MEDIUM)
        tools = ["n 24", "npm install --global pnpm@10.20.0", "pip install uv"]
        job = codebuild.Project(
            self, "SetUpShop", description="Builds the backend and the site of a shop, new or updated",
            source=codebuild.Source.git_hub(owner=owner, repo=repo, branch_or_ref="main", webhook=False, clone_depth=0),  # With its history, to find a version in.
            environment=image,
            environment_variables={
                "STAFF_TABLE": codebuild.BuildEnvironmentVariable(value=staff.table_name),
                "GITHUB_REPO": codebuild.BuildEnvironmentVariable(value=f"https://github.com/{owner}/{repo}"),
            },
            timeout=Duration.minutes(45),
            build_spec=codebuild.BuildSpec.from_object({
                "version": "0.2",
                "phases": {
                    "install": {"commands": [
                        *tools,
                        'VERSION="$(uv run --quiet --project infra --directory infra python -m scripts.set_up_shop --commit "$SHOP")"',
                        'git checkout --quiet --detach "$VERSION"',
                        "pnpm install --frozen-lockfile",
                    ]},
                    # The name was checked by the console, and is again by the script.
                    "build": {"commands": ['pnpm shop:setup "$SHOP"']},
                },
            }),
        )
        # What `cdk deploy` works through: the roles `cdk bootstrap` made for it.
        job.add_to_role_policy(iam.PolicyStatement(actions=["sts:AssumeRole"], resources=[f"arn:{self.partition}:iam::{self.account}:role/cdk-*"]))
        job.add_to_role_policy(iam.PolicyStatement(
            actions=["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem"], resources=[staff.table_arn],
            conditions={"ForAllValues:StringEquals": {"dynamodb:LeadingKeys": [ALL_SHOPS, ALL_UPDATES]}},
        ))
        # Which version each site is built from, and building it.
        sites = self.format_arn(service="amplify", resource="apps", resource_name="*/branches/*")
        job.add_to_role_policy(iam.PolicyStatement(actions=["amplify:GetBranch", "amplify:UpdateBranch"], resources=[sites]))
        job.add_to_role_policy(iam.PolicyStatement(actions=["amplify:StartJob"], resources=[f"{sites}/jobs/*"]))
        # What each shop was deployed with, so that an update takes nothing away.
        job.add_to_role_policy(iam.PolicyStatement(actions=["ssm:GetParameter"], resources=[self.format_arn(service="ssm", resource="parameter", resource_name="shops/*/options")]))
        events.Rule(
            self, "ShopAskedFor", event_pattern=events.EventPattern(source=[TERMS_SOURCE], detail_type=[ASKED_FOR, UPDATE_ASKED_FOR]),
            targets=[targets.CodeBuildProject(job, retry_attempts=2, event=events.RuleTargetInput.from_object({
                "environmentVariablesOverride": [{"name": "SHOP", "type": "PLAINTEXT", "value": events.EventField.from_path("$.detail.shop")}, {"name": "WHAT", "type": "PLAINTEXT", "value": events.EventField.detail_type}],
            }))],
        )
        console_fn.add_environment("SHOP_SETUP", "on")

        # The platform goes first: a new version is offered on the Updates page once this stack knows of it.
        ahead = codebuild.Project(
            self, "UpdatePlatform", description="Deploys what the shops share when there is a new version",
            source=codebuild.Source.git_hub(owner=owner, repo=repo, branch_or_ref="main", clone_depth=1, webhook=True, webhook_filters=[
                codebuild.FilterGroup.in_event_of(codebuild.EventAction.PUSH).and_branch_is("main").and_file_path_is(r"^web/src/data/releases\.json$"),
            ]),
            environment=image,
            environment_variables={
                "GITHUB_REPO": codebuild.BuildEnvironmentVariable(value=f"https://github.com/{owner}/{repo}"),
                "SITE_ORIGINS": codebuild.BuildEnvironmentVariable(value=",".join(site_origins)),
            },
            concurrent_build_limit=1, timeout=Duration.minutes(45),
            build_spec=codebuild.BuildSpec.from_object({
                "version": "0.2",
                "phases": {
                    "install": {"commands": [*tools, "pnpm install --frozen-lockfile"]},
                    "build": {"commands": ['pnpm platform:deploy --require-approval never -c github="$GITHUB_REPO" -c siteOrigins="$SITE_ORIGINS"']},
                },
            }),
        )
        ahead.node.add_dependency(access)  # Without it, GitHub cannot be told to say when something is pushed.
        ahead.add_to_role_policy(iam.PolicyStatement(actions=["sts:AssumeRole"], resources=[f"arn:{self.partition}:iam::{self.account}:role/cdk-*"]))
