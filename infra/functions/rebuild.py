"""Has the site built again on Amplify, after the shop changed something its pages were built with."""

from __future__ import annotations

import os

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from common import logger


def start_update(reason: str) -> bool:
    """Whether a build that will show the change is on its way. The change is saved either way, so a failure here can be tried again."""
    app, branch = os.environ.get("AMPLIFY_APP"), os.environ.get("AMPLIFY_BRANCH", "")
    if not app:
        return False
    amplify = boto3.client("amplify")
    try:
        # One that has not begun yet will read what was just saved. One under way may have read it before.
        if any(job["status"] == "PENDING" for job in amplify.list_jobs(appId=app, branchName=branch, maxResults=10)["jobSummaries"]):
            return True
    except (BotoCoreError, ClientError):
        logger.exception("The builds of the site could not be listed")
    try:
        amplify.start_job(appId=app, branchName=branch, jobType="RELEASE", jobReason=reason)
    except (BotoCoreError, ClientError):
        logger.exception("The site could not be updated")
        return False
    return True
