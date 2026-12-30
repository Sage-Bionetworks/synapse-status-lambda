import aws_cdk as cdk
from aws_cdk.assertions import Template
from synapse_status.synapse_status_stack import SynapseStatusStack


def test_stack_synthesizes():
    # With no cached context, Vpc.from_lookup returns a dummy VPC with AZs dummy1a/dummy1b.
    stack = SynapseStatusStack(
        cdk.App(), "Test",
        env=cdk.Environment(account="123456789012", region="us-east-1"),
        statuspage_api_key="key", statuspage_page_id="page",
        statuspage_repo_component_id="repo", statuspage_website_component_id="website",
        vpc_id="vpc-123", available_zones=["dummy1a"],
        exec_schedule_expression="rate(5 minutes)",
    )
    Template.from_stack(stack).has_resource_properties(
        "AWS::Lambda::Function", {"Handler": "statuspage_updater.handler", "Runtime": "nodejs26.x"})
