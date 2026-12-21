---
title: "How to Steer a Running Cursor Cloud Agent from Slack, Teams or a GitHub PR Comment with Multiplayer Agents and Team Followups"
description: "Since 2026-12-07 Cursor (now Grok Build) Cloud Agents are multiplayer by default: teammates can add context to or steer an agent that is already running from a Slack or Teams thread, a Linear or Jira comment, or an @cursor comment on GitHub. How the mention syntax differs per surface, the three Team Followups options and their per-plan defaults, Slack Reply mode, what team-owned service accounts change about secrets, skills, billing and PR credit, the fallback rules, and how to steer the same agent from a script with POST /v1/agents/{id}/runs and delivery: steer."
pubDate: 2026-12-21
template: how-to
tags:
  - "cursor"
  - "ai-agents"
  - "cloud-agents"
  - "slack"
  - "team-workflows"
---

**Short answer:** reply in the agent's own thread. In Slack, `@Build <instruction>` in the thread adds a follow-up to the running agent (and with the default "Follow threads" reply mode, a plain reply does too). In Microsoft Teams, reply in the thread with another `@Build` mention. In Linear, mention `@Build` in a comment or reply in the agent session. In Jira, send follow-ups through Rovo chat on the work item. On GitHub, the trigger is an `@cursor` comment on the PR or issue. Whether a teammate other than the starter is allowed to do any of this is decided by the **Team Followups** setting in the Cloud Agents dashboard: "Disabled", "On Service Account Agents" (Enterprise default) or "On All Team Member Agents" (default for every other plan).

This post is written against the Cursor changelog entry [Multiplayer Agents Everywhere you Work](https://cursor.com/changelog/multiplayer-slack), dated 2026-12-07, and the Cloud Agents docs as served in December 2026. A naming note: `cursor.com` now shows a "Cursor is now Grok Build" banner and every `cursor.com/docs` URL 308-redirects to `docs.grok.com/build`. The Slack bot is now "Build (fka Cursor)" and is mentioned as `@Build`; the GitHub, Teams and Jira apps are still named "Cursor". This post says "Cursor" for the product, and uses whichever mention name each surface documents. There is no Cursor team account behind this post, so the in-product behaviour comes from the docs and changelog, not from a live thread. The API script near the end was syntax-checked locally but not run against the live API (details there).

## What "multiplayer by default" changed on 2026-12-07

Before this release, an agent you started from Slack was your agent. It ran under your account, loaded your personal secrets and skills, and only you could talk to it. A teammate who spotted that it was editing the wrong module had two options: ping you, or start a second agent and race it.

The December release flips three things at once:

1. **Agents started on shared surfaces run under a team-owned service account**, not under the person who typed the mention. The changelog lists Slack, Microsoft Teams, Linear, GitHub and Jira as those surfaces.
2. **Teammates can follow up on and steer the running agent in the same thread**, "instead of interrupting it", as the changelog puts it.
3. **Each message carries its sender's identity.** The person who sends a follow-up uses their own MCP connections and approvals, gets the PR and commit credit for that turn, and pays for that turn's usage.

The third point is what makes the second one safe to turn on. A shared agent that billed everything to whoever started it, and used that person's tokens for every teammate's request, would be a credential-sharing feature in disguise.

## The mention syntax is different on every surface

This is the part that trips teams up: the same idea ("reply to the agent") has five different spellings.

| Surface | Start an agent | Follow up on a running agent | Inline options |
| --- | --- | --- | --- |
| Slack | `@Build <prompt>` | `@Build <prompt>` in the agent's thread, "Add follow-up" in the (⋯) menu, or a plain reply in "Follow threads" mode | `key=value` |
| Microsoft Teams | `@Build <prompt>` | Another `@Build` mention in the agent's thread, or the "Add follow-up" card action | `key=value` |
| Linear | Assign the issue to "Build" or `@Build` in a comment | `@Build` in a comment, or reply in the agent session | `[key=value]` |
| Jira | Assign the work item to "Cursor" or `@Cursor` in a comment | Rovo chat opened from the work item | `key=value` |
| GitHub | `@cursor` comment on a PR or issue | `@cursor` comment (option syntax not documented) | none documented |

Two details from that table are worth spelling out.

**Teams does not listen to plain replies.** The Teams page says to "reply in the agent's thread with another `@Build` mention to add follow-up instructions". A teammate who types "use the v2 endpoint instead" without the mention in a Teams thread is talking to humans only. In Slack, the same message reaches the agent, unless an admin changed the reply mode (next section).

**Linear uses bracket options.** Slack, Teams and Jira take bare `repo=acme/backend`. Linear wants `[repo=acme/backend]`. Pasting a Slack-style prompt into a Linear comment leaves the option as plain text in the prompt.

Here are the same instructions written for each surface:

```text
# Slack, Cursor / Grok Build Cloud Agents, December 2026
# Start (inline options override the channel's settings-modal defaults):
@Build env=Platform branch=dev model=opus autopr=false Fix the login redirect loop

# Later, in the same thread, a teammate steers it:
@Build The loop only happens when the session cookie is SameSite=Strict. Check middleware/session.ts first.

# Force a second, separate agent in the same thread instead of steering the first one:
@Build agent Write a regression test for the redirect loop

# Microsoft Teams (plain replies are ignored; mention again):
@Build The loop only happens when the session cookie is SameSite=Strict.

# Linear comment (bracket syntax):
@Build please also cover the logout path [branch=fix/login-loop]
```

The Slack docs add two parsing rules that matter once prompts get longer. Options inside triple-backtick code blocks are ignored, so you can paste a config snippet containing `branch=main` without retargeting the agent. And `env` beats `repo`: if both are present, the environment's repository wins. Natural language works too (`@Build with opus, fix the login bug in backend-api`), but explicit options are easier to review in a busy thread.

On GitHub, the cloud agent docs document the `@cursor` trigger on a PR or issue (and `@build` on Bitbucket PRs) but do not describe how review comments or inline review threads interact with a running agent. If your team relies on PR comments as the steering channel, test with one agent before writing it into a runbook. For an agent you started from a Jira ticket, the workflow in [assigning a Jira ticket to a Cursor cloud agent](/2026/05/how-to-assign-a-jira-ticket-to-a-cursor-cloud-agent-and-get-a-pr-back/) still applies; follow-ups just moved to Rovo chat.

## Team Followups decides who is allowed to steer

Being in the thread is not enough. The Slack docs say it directly: who can follow up "is controlled by Team follow-ups, not ownership alone". The setting lives in the Cloud Agents security settings of the dashboard (`cursor.com/dashboard/cloud-agents`, which now redirects to `grok.com/dashboard/cloud-agents`), and the settings page notes that "all security options require admin privileges".

| Option | Who can follow up |
| --- | --- |
| Disabled | Only the person who started the agent |
| On Service Account Agents | Any team member, on agents that run under a service account: multiplayer-surface agents (Slack, Teams, Jira) plus automation and API service accounts. Personal agents stay private to their starter. |
| On All Team Member Agents | Any team member, on any agent on the team |

If no admin has picked a value, **Enterprise teams default to "On Service Account Agents" and all other teams default to "On All Team Member Agents"**. The starter can always follow up, whatever the setting.

The default for non-Enterprise teams deserves a second look. Under "On All Team Member Agents", a teammate can steer an agent you started from the IDE or the web, and that agent runs on a machine with *your* personal secrets loaded. The settings page warns that teammates could make such an agent exfiltrate them, and suggests treating the setting with the care you would give shared SSH keys. If your developers keep personal tokens in their Cloud Agent secrets, switch the team to "On Service Account Agents". You keep thread steering on Slack, Teams, Jira and Linear, and personal agents stay personal.

If the setting is "Disabled" and a teammate still wants to contribute, the escape hatch is `@Build agent <prompt>` in the same Slack thread, which starts a separate agent rather than steering the existing one.

There is also a visibility prerequisite that has nothing to do with Team Followups: a teammate must be on the same team *and* have their own access to the agent's repository, which means connecting their own source control account under Integrations. A teammate who can see the Slack thread but has never linked GitHub cannot open or steer the agent.

## Slack Reply mode: when a plain reply becomes an instruction

Slack has a second admin setting, under Preferences in the Slack section of the dashboard's Integrations page (members see it read-only):

- **Follow threads** (default): plain replies in an agent's thread can become follow-ups and steer the agent.
- **Mentions only**: plain replies are ignored. `@Build` mentions, answers to questions the agent asked, and DMs still reach it.

"Follow threads" is convenient in a dedicated `#agents` channel. In a channel where people also discuss the work ("this looks wrong, @dana can you check?"), it means side conversation is fed to the agent as instructions. If your incident or review channels are chatty, switch to "Mentions only" and make `@Build` the explicit signal.

## What the service account changes about secrets, skills and billing

The service account is what makes thread steering reasonable, and it also breaks some existing workflows. The changelog says it plainly: "Multiplayer agents no longer load personal secrets, personal files, or personal skills. Move any workflow that depends on them to team-level or environment-level configuration."

In practice:

- **Secrets**: only team secrets and environment secrets that admins approved reach the VM. Secrets are injected when the agent starts, so a running agent does not pick up a secret added halfway through a thread. Start a new agent after adding it.
- **Skills and files**: personal skills do not load. If your Slack-started agents depended on a skill in your personal store, move it into the repository or a team-level configuration.
- **MCP and approvals**: each message uses its sender's own MCP connections, and approval prompts route privately to the person who sent the steering message. If you steer an agent into a step that needs an MCP server you have not connected, that turn cannot use it, even if the starter has it. This is the multiplayer version of the problem covered in [distributing team MCP config across Cursor cloud agents and the IDE](/2026/07/distribute-team-mcp-config-across-cursor-cloud-agents-and-ide/): shared agents are where team-level MCP config pays off.
- **Attribution**: the PR is opened as the sender, and commits credit the sender of the turn that produced them.
- **Billing**: usage bills to the sender of each message. A teammate's follow-up on an automation or API service-account agent switches PR credit, commit credit and usage to that teammate. Note the Jira FAQ for Teams plans: with individual authentication off, "the service account has no included usage", so usage-based billing must be on.

The changelog and the Slack, Teams and Jira pages list the cases where the agent **falls back to running under the starter's personal account**: a personal self-hosted machine, a personal environment, a team that restricts Cloud Agent access to individual users, or a repository whose GitHub App is not linked to the team. When that happens, the agent is a personal agent. Under "On Service Account Agents" your teammates lose the ability to steer it, and your personal secrets are back on the VM. If a Slack-started agent unexpectedly refuses teammates' follow-ups, check those four conditions first.

## Steer the same agent from a script

Everything the threads do is also exposed by the Cloud Agents API v1 (public beta), which is useful when a CI job, a bot or an on-call tool should add context to an agent a human started. The endpoint is `POST /v1/agents/{id}/runs`. Without a `delivery` field it queues a new run, and returns `409 agent_busy` if a run is already `CREATING`, `RUNNING` or `WAITING_FOR_BACKGROUND_WORK`. With `"delivery": "steer"` it injects the prompt into the active run and returns `202` with `{"delivery": "steered", "runId": "..."}`, or `{"delivery": "queued"}` if nothing was running.

```bash
#!/usr/bin/env bash
# steer-agent.sh -- Cloud Agents API v1 (public beta, docs as of December 2026)
# Usage: CURSOR_API_KEY=... ./steer-agent.sh bc-<uuid> "Also cover the error path"
set -euo pipefail

agent_id="$1"
text="$2"
api="https://api.cursor.com/v1"

# 1. Look at the agent: ACTIVE means a turn is running, IDLE accepts follow-ups.
status=$(curl -fsS -u "${CURSOR_API_KEY}:" "$api/agents/$agent_id" | jq -r '.status')
echo "agent status: $status"

# 2. Steer. With delivery=steer the body must contain ONLY prompt and delivery,
#    any other top-level field returns 400 validation_error.
body=$(jq -n --arg t "$text" '{prompt: {text: $t}, delivery: "steer"}')

curl -fsS -u "${CURSOR_API_KEY}:" \
  -H "Content-Type: application/json" \
  -X POST "$api/agents/$agent_id/runs" \
  -d "$body" | jq .
# => {"delivery":"steered","runId":"..."}  or  {"delivery":"queued"}
```

The script was syntax-checked with `bash -n` (GNU bash 3.2.57, macOS), and the `jq` body construction was run locally with jq 1.7.1 to confirm quotes in the prompt are escaped. It was not run against a live Cursor team, so the responses shown are the documented shapes, not captured output. The API docs show every example with HTTP Basic auth (`-u KEY:`) and state that Bearer auth is also accepted; the service-accounts page uses `Authorization: Bearer` with a service account key.

Three API gotchas from the reference:

- **Steering is not idempotent.** A steer request that fails with a network error may still have landed, so a naive retry can deliver the same prompt twice. If a retry matters, check the run's stream (`GET /v1/agents/{id}/runs/{runId}/stream`, server-sent events) before resending.
- **You cannot steer a subagent.** Steering a subagent returns 400; steer the parent.
- **Whose key you use is whose turn it is.** A personal API key makes the follow-up yours (billing, credit). A service account key (Enterprise only, created under Settings → API Keys → Service Accounts, and shown only once) bills the team pool and respects that account's per-period spend limit, failing with "Service account spend limit reached" when it is hit.

## A rollout checklist that avoids the surprises

Before you tell a team "just reply in the thread":

1. Pick the Team Followups value explicitly instead of inheriting the per-plan default. "On Service Account Agents" is the conservative choice for any team where people keep personal secrets in Cloud Agents.
2. Decide Slack Reply mode per how your channels are used. Chatty channels want "Mentions only".
3. Move personal skills, files and secrets that shared agents rely on into the repository, a team configuration or an environment.
4. Have every teammate who will steer connect their own source control account and the MCP servers they expect to use.
5. Make sure every target repository's GitHub App is linked to the team, otherwise agents silently fall back to personal accounts.
6. Teach the per-surface syntax: Teams needs `@Build` in every follow-up, Linear needs `[key=value]`, Jira steering happens in Rovo chat.

Cursor is not the only product converging on this "the thread is the control surface" model. GitHub went the same way with [shared agentic work in Copilot for Slack](/2026/09/run-shared-agentic-work-with-github-copilot-in-slack/), and Anthropic's [Claude Tag brings Claude into Slack](/2026/11/what-is-claude-tag-and-how-does-it-bring-claude-into-slack/) with its own identity model. If you are still choosing a background-PR agent, the trade-offs in [Cursor cloud agents vs GitHub Copilot coding agent](/2026/07/cursor-cloud-agents-vs-github-copilot-coding-agent-for-background-prs/) now include who can steer and who pays per turn. And if your agents build internal tools rather than PRs, the same service-account rules apply to [publishing a cloud-agent-built app with Live Apps](/2026/12/how-to-publish-a-cursor-cloud-agent-app-with-live-apps/).

## Sources

- [Cursor changelog: Multiplayer Agents Everywhere you Work (2026-12-07)](https://cursor.com/changelog/multiplayer-slack)
- [Cloud Agents overview](https://docs.grok.com/build/agents-window/cloud-agent)
- [Cloud Agents settings, including Team Followups](https://docs.grok.com/build/agents-window/cloud-agent/settings)
- [Slack integration](https://docs.grok.com/build/agents-window/integrations/slack)
- [Microsoft Teams integration](https://docs.grok.com/build/agents-window/integrations/microsoft-teams)
- [Linear integration](https://docs.grok.com/build/agents-window/integrations/linear)
- [Jira integration](https://docs.grok.com/build/agents-window/integrations/jira)
- [GitHub integration](https://docs.grok.com/build/agents-window/integrations/github)
- [Service accounts](https://docs.grok.com/build/agents-window/account/enterprise/service-accounts)
- [Cloud Agents API v1 endpoints](https://docs.grok.com/build/agents-window/cloud-agent/api/endpoints)
