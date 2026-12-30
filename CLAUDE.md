# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An AWS CDK (Python) app that deploys a single Node.js Lambda which pushes Synapse's health to
StatusPage.io (https://synapse.statuspage.io/). EventBridge triggers it on a rate schedule
(5 minutes in prod). The Lambda polls the Synapse repo status API and the Synapse portal, then
PATCHes the two corresponding StatusPage components.

Two languages, two layers:
- `app.py` + `synapse_status/synapse_status_stack.py` — CDK infrastructure (Python 3.11).
- `lambda/statuspage_updater.mjs` — the runtime handler (Node 26, ESM, zero dependencies; uses
  global `fetch`). `Code.from_asset("lambda")` ships the directory as-is — there is no bundler,
  no `package.json`, and no npm install step, so the handler must stay dependency-free.

## Commands

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt          # aws-cdk-lib, constructs
pip install -r requirements-dev.txt      # pytest
npm install -g aws-cdk                   # cdk CLI

node --test tests/*.test.mjs             # Lambda tests (fetch is stubbed)
python -m pytest tests                   # stack synth test, no AWS creds needed

cdk synth                                # requires env vars below + AWS creds
cdk diff
cdk deploy --require-approval never
```

`cdk synth`/`diff`/`deploy` all require the full env var set, because `app.py` raises on any
missing value at synth time:

`STATUSPAGE_API_KEY`, `STATUSPAGE_PAGE_ID`, `STATUSPAGE_REPO_COMPONENT_ID`,
`STATUSPAGE_WEBSITE_COMPONENT_ID`, `VPC_ID`, `AVAILABLE_ZONES` (comma-delimited),
`EXEC_SCHEDULE_EXPRESSION` (e.g. `"5 minutes"` — `<positive int> seconds|minutes|hours`, converted
to `rate(...)`), plus `CDK_DEFAULT_ACCOUNT` and `CDK_DEFAULT_REGION`.

Note: the README calls the schedule variable `EXEC_SCHEDULE_MIN`; the code reads
`EXEC_SCHEDULE_EXPRESSION`. The code is authoritative.

They also require live AWS credentials even for a plain `synth`: the stack calls
`ec2.Vpc.from_lookup`, a context lookup that hits the account. `tests/test_stack.py` synthesizes
offline instead: in-process, the lookup returns a dummy VPC with AZs `dummy1a`/`dummy1b`.

Keep tests out of `lambda/`, since that whole directory is deployed.

## Deployment

`.github/workflows/test.yml` runs the tests on PRs, and again as a gate before each deploy.

Push to `main` triggers `.github/workflows/deploy.yml`, which assumes an OIDC role in the Sage
prod account (us-east-1) and runs `cdk deploy`. Prod values (VPC, page/component IDs, schedule)
are hardcoded in that workflow; only `STATUSPAGE_API_KEY` comes from the `prod` environment
secrets. Changing prod config means editing `deploy.yml`, not just the stack.

The Lambda Errors alarm notifies an SNS topic imported via `Fn.import_value` from the CloudFormation
export `us-east-1-synapse-prod-global-resources-NotificationTopic` (owned by another stack). The
export must exist in the target account/region or the deploy fails.

## Status mapping (the actual business logic)

In `lambda/statuspage_updater.mjs`:
- Repo: JSON `status === "READ_WRITE"` → `operational`, anything else → `under_maintenance`.
- Website: HTTP `200` → `operational`, anything else → `major_outage`.
- `getStatus` branches on whether the endpoint equals `REPO_STATUS_ENDPOINT` to decide whether to
  parse JSON; a parse failure degrades to the raw-text shape rather than throwing.
- The handler runs both updates even if the first fails, then rethrows — one combined error if
  both failed. Keep that "update both, fail loudly afterwards" behavior: a thrown error is what
  surfaces the problem in CloudWatch, since nothing else alerts.

The repo and website endpoints are hardcoded as Lambda environment values in the stack
(`repo-prod.prod.sagebase.org/repo/v1/status`, `https://www.synapse.org`), so they always point at
prod regardless of which account the stack is deployed to.

The Lambda runs in private-with-egress subnets of an existing VPC, restricted to the availability
zones passed in; outbound internet (NAT) is required for both the Synapse and StatusPage calls.
