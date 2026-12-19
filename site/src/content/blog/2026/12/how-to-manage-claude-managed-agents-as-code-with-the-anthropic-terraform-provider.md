---
title: "How to Manage Claude Managed Agents and Anthropic Org Settings as Code with the Terraform Provider"
description: "The official anthropics/anthropic Terraform provider (public beta, v0.4.0 as of 2026-12-18) manages workspaces, service accounts and federation rules next to Managed Agents agents, environments, vaults, skills, memory stores and scheduled deployments. Credentials per resource, a full agent stack, write-only secrets, deletion_protection, importing what you already clicked together, the 0.2.0 breaking change and running it keyless from GitHub Actions."
pubDate: 2026-12-19
template: "how-to"
tags:
  - "ai-agents"
  - "llm"
  - "agent-skills"
  - "claude-managed-agents"
  - "terraform"
  - "infrastructure-as-code"
  - "github-actions"
---

To manage Claude Managed Agents and your Anthropic organization from Terraform, declare the provider as `source = "anthropics/anthropic"`, sign in with `ant auth login`, set `organization_id` in the provider block, and describe agents, environments, vaults, skills, memory stores and deployments as `anthropic_beta_*` resources. The same provider also manages organization resources such as `anthropic_workspace`, `anthropic_service_account` and `anthropic_federation_rule`, but those need an `org:admin` credential, while the agent resources need a credential for the workspace. The provider has been in public beta since v0.1.0 on December 3, 2026. The current release is [v0.4.0](https://github.com/anthropics/terraform-provider-anthropic/blob/main/CHANGELOG.md) (December 18, 2026). Anthropic's docs ask for Terraform 1.11 or later, because write-only secrets need it.

Everything below comes from the provider's documentation, changelog and examples at v0.4.0. None of the HCL in this post was applied against a live organization while writing it. Read it as a guided tour of the provider's documented behavior and check each plan yourself.

## Why Terraform when ant apply already exists

In November, Anthropic shipped `ant apply`, a small reconciler built into the `ant` CLI. It reads YAML files and a `claude-lock.json` and syncs agents, skills, environments and memory stores to the Claude Developer Platform. We covered it in [managing Managed Agents as code with ant apply](/2026/11/how-to-manage-claude-managed-agents-skills-and-memory-stores-as-code-with-ant-apply/). It works well when the agents are all you manage.

Teams that already run Terraform usually want more than that:

- **One plan for everything.** The agent's MCP server URL, the environment's allowed hosts and the GitHub repository the deployment mounts often come from Terraform outputs in other modules. With the provider, you pass those outputs in by reference and skip copying them into YAML.
- **Organization resources.** `ant apply` doesn't touch workspaces, service accounts, workload identity federation, RBAC groups, spend limits, compliance settings or telemetry destinations. The provider manages all of them.
- **The Terraform safety net.** You get `plan` review, remote state with locking, `moved` blocks, `import` and policy tools such as Sentinel or OPA that inspect plans.

Pick one tool for each object. If `ant apply` and Terraform both manage the same agent, each sees the other's changes as drift and changes them back.

## Credentials decide which resources you can manage

The trickiest part is authentication, not HCL. One provider block uses one credential, and the [provider docs](https://registry.terraform.io/providers/anthropics/anthropic/latest/docs) list which credential each resource family needs:

| Resources | Credential |
| --- | --- |
| Workspaces, workspace members, external keys, external storage | A profile with the `org:admin` scope, or an Admin API key |
| Service accounts and federation | A profile with the `org:admin` scope |
| Telemetry destinations | An `org:admin` profile (an Admin API key can only read them) |
| RBAC, plugin marketplaces, Claude Tag | An Enterprise Admin API key with that feature's scopes |
| Claude Managed Agents | An API key or profile for the workspace |
| MCP tunnels and certificates | A federation profile with `workspace:manage_tunnels` or `org:admin` |

When the block sets no credential, the provider checks these sources in order: `api_key`, `auth_token` or `profile` in the block; `ANTHROPIC_API_KEY`; `ANTHROPIC_AUTH_TOKEN`; the `ant` profile named in `ANTHROPIC_PROFILE`; the federation environment variables; and finally the `ant` CLI's active profile.

An Admin API key can't manage agents, and a workspace API key can't create workspaces. So a configuration that does both needs two aliased provider blocks:

```hcl
# Terraform >= 1.11, anthropics/anthropic 0.4.0
terraform {
  required_version = ">= 1.11"
  required_providers {
    anthropic = {
      source  = "anthropics/anthropic"
      version = "~> 0.4.0"
    }
  }
}

variable "organization_id" {
  type = string # `ant auth status` prints it
}

# Organization admin: workspaces, service accounts, federation.
provider "anthropic" {
  alias           = "admin"
  organization_id = var.organization_id
  profile         = "admin" # ant auth login --profile admin --admin
}

# Workspace credential: agents and everything they use.
provider "anthropic" {
  organization_id = var.organization_id
  workspace_id    = anthropic_workspace.agents.id
}

resource "anthropic_workspace" "agents" {
  provider = anthropic.admin
  name     = "agents-prod"
  tags = {
    env  = "prod"
    team = "platform"
  }
}
```

`organization_id` is a safety check as well as a setting. If the credential belongs to another organization, the run stops before it changes anything. Since 0.2.0 it also stops with "Resource belongs to another organization" if someone changes `organization_id` and the credentials together, instead of dropping workspaces from state and creating them again elsewhere. Don't set it to `unchecked` unless you have a reason.

One provider block configured from another resource's output can't be initialized until that output exists, so the first apply of a brand-new workspace may need `-target`. Most teams avoid this by creating the workspace in one root module and the agents in another, then passing the ID through a variable.

Be careful with the `ant auth login` flag. Anthropic's Terraform pages say `--scope org:admin`, but the [CLI authentication page](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/authentication) documents `--admin`. Run `ant auth login --help` on your installed version before you script either one.

## A complete agent stack in one file

The provider's [`coding-agent` example](https://github.com/anthropics/terraform-provider-anthropic/tree/main/examples/managed-agents/coding-agent) is the best reference. Here is a smaller version with the same shape: an environment, a vault holding an MCP credential, a skill published from a directory, a memory store and the agent that uses them.

```hcl
# anthropics/anthropic 0.4.0, Managed Agents beta header managed-agents-2026-04-01
variable "github_token" {
  type      = string
  sensitive = true
  ephemeral = true # stays out of saved plan files
}

locals {
  github_mcp_url = "https://api.githubcopilot.com/mcp/"
}

resource "anthropic_beta_environment" "ci" {
  name = "backend-ci"
  config = {
    cloud = {
      networking = {
        limited = {
          allowed_hosts          = ["npm.internal.example.com"]
          allow_mcp_servers      = true
          allow_package_managers = true
        }
      }
      packages = {
        apt = ["ripgrep"]
        npm = ["typescript@5.6.3", "pnpm"]
      }
    }
  }
}

resource "anthropic_beta_vault" "oncall" {
  display_name = "platform-oncall"
}

resource "anthropic_beta_vault_credential" "github" {
  vault_id     = anthropic_beta_vault.oncall.id
  display_name = "github-mcp"
  auth = {
    static_bearer = {
      mcp_server_url   = local.github_mcp_url
      token_wo         = var.github_token
      token_wo_version = 1 # bump after every rotation
    }
  }
}

# Every file under backend-conventions/ ships as one skill.
# The directory name must match `name` in its SKILL.md.
resource "anthropic_skill" "conventions" {
  display_name = "Backend conventions"
  dynamic "file" {
    for_each = fileset(path.module, "backend-conventions/**")
    content {
      path   = file.value
      source = "${path.module}/${file.value}"
    }
  }
}

resource "anthropic_beta_memory_store" "playbook" {
  name        = "backend-playbook"
  description = "Runbooks for the backend monorepo. Read before acting; append what you learn."
}

resource "anthropic_beta_agent" "coder" {
  name = "backend-coder"
  model = {
    id     = "claude-opus-5-5"
    effort = { high = {} }
  }
  system = "Work the assigned issue to a reviewed pull request. Follow the backend-conventions skill."

  mcp_servers = [
    { url = { name = "github", url = local.github_mcp_url } },
  ]

  tools = [
    {
      agent_toolset_20260401 = {
        default_config = { permission_policy = { always_allow = {} } }
        configs = [
          { bash = { permission_policy = { always_ask = {} } } },
          { web_search = { enabled = false } },
        ]
      }
    },
    {
      mcp_toolset = {
        mcp_server_name = "github"
        default_config  = { permission_policy = { always_ask = {} } }
        configs = [
          { name = "get_file_contents", permission_policy = { always_allow = {} } },
          { name = "search_code", permission_policy = { always_allow = {} } },
        ]
      }
    },
  ]

  skills = [
    { custom = { skill_id = anthropic_skill.conventions.id } },
    { anthropic = { skill_id = "pdf" } },
  ]
}
```

Some details here are easy to get wrong:

- **Every MCP server needs a toolset.** The API rejects an entry in `mcp_servers` unless an `mcp_toolset` in `tools` references it by `mcp_server_name`. The limit is 20 servers per agent and 256 tools across all toolsets.
- **The credential matches the server by URL.** The vault credential doesn't name an agent. A session that has the vault attached uses the credential for whichever MCP server has that exact `mcp_server_url`. Copy the URL from the same `local`, or the agent connects with no token.
- **Write-only secrets need a version counter.** `token_wo` never reaches state, so Terraform can't detect that you changed it. To send a rotated token, change `token_wo_version`. This is why the provider needs Terraform 1.11: earlier versions have no write-only arguments.
- **`skills` and `anthropic_skill` aren't the same thing.** The resource publishes a skill. The agent's `skills` list attaches it, along with any Anthropic-provided skills such as `pdf`. Leave out `version` to follow the latest version, or pin one.

The agent's `version` attribute is read-only. It starts at 1 and goes up every time an apply changes the agent. That matters as soon as you add a deployment.

## Scheduled deployments, budgets and memory mounts

`anthropic_beta_deployment` is the resource behind cron-triggered agent runs. Each time the schedule fires, it starts a session with the given environment, vaults and mounted resources, then sends `initial_events`:

```hcl
# anthropics/anthropic 0.4.0
resource "anthropic_beta_deployment" "nightly_triage" {
  name           = "nightly-flaky-test-triage"
  environment_id = anthropic_beta_environment.ci.id
  vault_ids      = [anthropic_beta_vault.oncall.id]

  agent = {
    agent = {
      id      = anthropic_beta_agent.coder.id
      version = anthropic_beta_agent.coder.version # follow every agent edit
    }
  }

  schedule = {
    cron = {
      expression = "0 6 * * 1-5"
      timezone   = "Europe/Bucharest"
    }
  }

  budget = {
    limit = {
      max_list_cost = { amount = "2500", currency = "USD" } # $25.00 per session
    }
  }

  resources = [
    {
      memory_store = {
        memory_store_id = anthropic_beta_memory_store.playbook.id
        access          = "read_write"
        instructions    = "Check /runbooks before improvising; append new lessons."
      }
    },
  ]

  initial_events = [
    {
      user_message = {
        content = [
          { text = { text = "Triage yesterday's flaky test failures and open one issue per root cause." } }
        ]
      }
    }
  ]
}

output "next_runs" {
  value = anthropic_beta_deployment.nightly_triage.schedule.cron.upcoming_runs_at
}
```

Three behaviors to know:

1. **Without `version`, the deployment stays pinned.** If you leave `version` out, the deployment pins whatever version was latest when it was created. Later agent edits never reach the cron runs. Referencing `anthropic_beta_agent.coder.version` makes Terraform update the deployment in the same apply that changes the agent. Use a literal number if you want to promote versions by hand.
2. **`budget` is the only spend cap a session gets.** The amount is a string in minor units, so `"2500"` means $25.00. The cap uses list price whatever your negotiated discount, so it fires at or before the actual charge. With no `budget`, sessions run uncapped. Since 0.4.0 the plan warns about that.
3. **Memory stores attach to sessions, not agents.** The agent has no memory attribute. A store reaches a session through the deployment's `resources` list, or through the session request if you create sessions yourself. `ant apply` has the same split.

A deployment that the platform pauses shows up as `status = "paused"`, with the reason in `paused_reason`. Both are read-only, so `terraform plan -refresh-only` shows a paused deployment without changing anything.

## deletion_protection and what destroy really does

Agents, environments, vaults, skills and memory stores all default to `deletion_protection = true`. A `terraform destroy`, or a change that forces replacement, fails until you apply `deletion_protection = false` in a separate run first. The defaults exist because the deletes are permanent. Destroying an agent archives it, while deleting a vault or memory store removes it along with its contents. The provider's examples all say the same thing at the top: "Destroying this configuration can't be undone."

This also affects renames. Changing some arguments replaces the resource. Plan before you rename anything, and use a `moved` block when you only rename the Terraform address.

## Adopting agents you already built in the Console

Most teams start with a few agents that someone built in the Console. Every resource supports import by ID:

```bash
# Terraform >= 1.11
terraform import anthropic_beta_agent.coder 'agent_011CZkYpogX7uDKUyvBTophP'
terraform import anthropic_beta_environment.ci 'env_011CZkZ9X2dpNyB7HsEFoRfW'
terraform import anthropic_skill.conventions 'skill_01XJ5...'
```

Or use a config-driven `import` block, then let Terraform write a first draft of the HCL:

```hcl
import {
  to = anthropic_beta_agent.coder
  id = "agent_011CZkYpogX7uDKUyvBTophP"
}
```

```bash
terraform plan -generate-config-out=imported.tf
```

Read the first plan after an import line by line. Since 0.2.0, the provider treats a `permission_policy` that the configuration leaves out as the default: `always_allow` for `agent_toolset_20260401` and `always_ask` for an `mcp_toolset`. If someone tightened bash to `always_ask` in the Console and your HCL doesn't say so, the plan loosens it back to `always_allow`. A custom tool with no policy also gets `always_allow`. Either write every policy you care about, or list it under `ignore_changes`.

## The 0.2.0 breaking change that still trips people up

If you started on 0.1.0, single-value settings that were strings are now objects. `effort = "high"` became `effort = { high = {} }`, and `permission_policy = "always_ask"` became `permission_policy = { always_ask = {} }`. `validate` catches the arguments. It does not catch expressions: `model.effort == "high"` still compiles and is now always `false`, so a `count = model.effort == "high" ? 1 : 0` plans to destroy its resource. Search the codebase for string comparisons against these attributes before you upgrade, and rewrite them as `model.effort.high != null`.

The state upgrade runs on its own, but it is one-way. Keep a copy of the 0.1.0 state, and leave `-refresh=false` off the first apply after the upgrade. Otherwise you can hit "Provider produced inconsistent result after apply".

Expect more of this while the provider is in beta. Pin `version = "~> 0.4.0"`, commit `.terraform.lock.hcl`, and read the [changelog](https://github.com/anthropics/terraform-provider-anthropic/blob/main/CHANGELOG.md) before every minor bump. Things are also leaving beta: in 0.4.0, skills and RBAC groups moved to types without `beta_` (`anthropic_skill`, `anthropic_rbac_group`). Switching keeps the object if you add a `moved` block, which needs Terraform 1.8 or later:

```hcl
moved {
  from = anthropic_beta_skill.conventions
  to   = anthropic_skill.conventions
}
```

Remove `betas` from the block, apply the move on its own, and confirm the plan has nothing to add, change or destroy.

## Running it from GitHub Actions without a stored key

A long-lived workspace API key in a CI secret works. Workload identity federation is better, and the provider can create the setup itself. Apply the provider's [`federated-ci` example](https://github.com/anthropics/terraform-provider-anthropic/tree/main/examples/organization/federated-ci) once from a terminal with an admin profile. It creates a service account, adds it to the workspace as `workspace_developer`, registers `https://token.actions.githubusercontent.com` as an issuer, and creates a federation rule. The rule accepts only `push` events on `refs/heads/main` from one repository, matched by numeric `repository_id` and `repository_owner_id`, because someone can take a name after it is renamed or freed.

In the workflow, write the GitHub OIDC token to a file and point a federation profile at it:

```yaml
# .github/workflows/agents.yml -- anthropics/anthropic 0.4.0, Terraform 1.11+
on:
  push:
    branches: [main]
    paths: ["agents/**"]

permissions:
  id-token: write
  contents: read

jobs:
  apply:
    runs-on: ubuntu-latest
    env:
      ANTHROPIC_CONFIG_DIR: ${{ github.workspace }}/.anthropic
      ANTHROPIC_PROFILE: ci
    steps:
      - uses: actions/checkout@v4
      - uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: 1.11.4
      - name: Fetch identity token
        run: |
          mkdir -p "$ANTHROPIC_CONFIG_DIR/configs"
          curl -sSf -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
            "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=https://api.anthropic.com" \
            | jq -r .value > "$RUNNER_TEMP/anthropic-token"
          cat > "$ANTHROPIC_CONFIG_DIR/configs/ci.json" <<EOF
          {
            "version": "1.0",
            "authentication": {
              "type": "oidc_federation",
              "federation_rule_id": "${{ vars.ANTHROPIC_FEDERATION_RULE_ID }}",
              "service_account_id": "${{ vars.ANTHROPIC_SERVICE_ACCOUNT_ID }}",
              "identity_token": { "source": "file", "path": "$RUNNER_TEMP/anthropic-token" }
            },
            "organization_id": "${{ vars.ANTHROPIC_ORGANIZATION_ID }}",
            "workspace_id": "${{ vars.ANTHROPIC_WORKSPACE_ID }}"
          }
          EOF
      - run: terraform -chdir=agents init
      - run: terraform -chdir=agents apply -auto-approve
```

The profile format is the one in Anthropic's [workload identity federation reference](https://platform.claude.com/docs/en/manage-claude/wif-reference). The token request uses GitHub's standard OIDC endpoint. Anthropic's Terraform authentication page lists the steps but gives no workflow file, so treat this YAML as a starting point, not a copy of an official sample. Two rules from that page matter here:

- **Use a profile, not the federation environment variables.** `terraform apply` connects twice, once to plan and once to apply. By default, the API accepts a GitHub Actions identity token only once, so the variable-based path fails on the second connection.
- **Unset `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` in the job.** Both come before `ANTHROPIC_PROFILE` in the lookup order, so a leftover secret silently wins.

Remote state still needs a backend (S3, GCS, HCP Terraform). The same scoping logic from [keeping API keys out of the agent's context](/2026/09/keep-api-keys-out-of-agent-context-with-a-credential-gateway/) applies to the pipeline: the job gets `workspace:developer`, never `org:admin`.

## Gotchas collected in one place

- **State is plaintext.** System prompts, tool schemas, inline skill files, memory content and every agent's MCP server URL end up in state and plan output. Put tokens in vault credentials, never in the URL, and encrypt the backend.
- **Use `ephemeral = true` for secret variables.** Write-only arguments keep secrets out of state, but a saved plan file still contains any secret that passed through an ordinary variable.
- **Only `anthropics/anthropic` is official.** The registry also has third-party providers named `anthropic` from other namespaces. A provider runs with your Anthropic credentials, so check the `source`.
- **Webhook URLs are sensitive since 0.2.0.** A root output that passes on `anthropic_beta_organization_webhook.url` fails until you mark the output `sensitive = true`. If you manage endpoints for [organization webhooks](/2026/11/how-to-subscribe-to-claude-api-organization-webhooks/), expect that error once.
- **`async_tools` on a deployment is sticky.** Removing the attribute keeps the current value. To turn it off, write `async_tools = { disabled = {} }`. The API refuses `enabled` if any model the agent can use lacks support for [async tools](/2026/12/how-to-return-a-long-running-tool-result-from-the-claude-messages-api-with-async-tools/).
- **Environments enforce networking.** `limited` networking blocks every host not listed, which affects the agent's `web_fetch` and package installs. If a fetch fails with `url_not_allowed`, [check `allowed_hosts`](/2026/12/fix-managed-agents-web-fetch-url-not-in-prior-context/) before you suspect the agent.
- **Nothing moves between workspaces.** Agents, skills, vaults and tunnels can't be moved to another workspace, organization or platform. Recreate them, or `terraform state rm` and import the copy that already exists.

## Related

- [Managing Managed Agents, skills and memory stores with `ant apply`](/2026/11/how-to-manage-claude-managed-agents-skills-and-memory-stores-as-code-with-ant-apply/) for the YAML-based alternative
- [Keeping API keys out of a coding agent's context](/2026/09/keep-api-keys-out-of-agent-context-with-a-credential-gateway/), which covers how vault credentials stay outside the sandbox
- [Subscribing to Claude API organization webhooks](/2026/11/how-to-subscribe-to-claude-api-organization-webhooks/)
- [Returning long-running tool results with async tools](/2026/12/how-to-return-a-long-running-tool-result-from-the-claude-messages-api-with-async-tools/)
- [Fixing `url_not_in_prior_context` and `url_not_allowed` in Managed Agents](/2026/12/fix-managed-agents-web-fetch-url-not-in-prior-context/)

## Sources

- [anthropics/anthropic on the Terraform Registry](https://registry.terraform.io/providers/anthropics/anthropic/latest/docs)
- [terraform-provider-anthropic on GitHub](https://github.com/anthropics/terraform-provider-anthropic), including the [CHANGELOG](https://github.com/anthropics/terraform-provider-anthropic/blob/main/CHANGELOG.md) and [examples](https://github.com/anthropics/terraform-provider-anthropic/tree/main/examples)
- [Terraform provider overview](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform) and [authentication](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform/authentication) in the Claude Platform docs
- [Workload identity federation reference](https://platform.claude.com/docs/en/manage-claude/wif-reference)
- [`ant` CLI authentication](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/authentication)
- [Write-only arguments in Terraform](https://developer.hashicorp.com/terraform/language/resources/ephemeral#write-only-arguments)
