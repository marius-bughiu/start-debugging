---
title: "How to Publish a Cursor Cloud-Agent-Built Internal App with Live Apps: Security Checks, SSO Sharing and Admin Approval"
description: "Cursor's Live Apps (Apps in the cloud agent docs, launched 2026-11-05) lets a cloud agent build, host and publish an internal web app behind Cursor sign-in. How to prompt for it, what the four always-on publish checks and the AI security review block, how sharing and Viewer/Editor roles work, what team admins can approve and what they cannot, secrets, API-key access with x-cursor-app-token, and a local pre-flight script."
pubDate: 2026-12-05
template: how-to
tags:
  - "cursor"
  - "ai-agents"
  - "cloud-agents"
  - "security"
  - "internal-tools"
---

**Short answer:** start a **cloud agent** (not a local one) and say explicitly that you want an app: "Build an internal app where my team can submit bug reports and track their status." The agent scaffolds the code, provisions Postgres if it needs one, puts the app behind Cursor sign-in, and opens a tray where you preview it and click publish. On publish you pick the URL, and four always-on checks run (secrets in files, credential files, `.env` files, source maps) plus an AI security review. If anything blocks, tell the agent to fix it and publish again. Then set **Who can access** (people you invite, the whole team, or public where allowed) and give collaborators **Viewer** or **Editor**. Team admins can approve a publish the AI review blocked, except for malicious code, hardcoded secrets or exposed credentials, which nobody can override.

This post is written against the [Build Live Apps changelog entry](https://cursor.com/changelog/build-live-apps) of 2026-11-05 and the [Cloud Agents Apps docs](https://docs.grok.com/build/agents-window/cloud-agent/apps) last updated 2026-11-23. One naming note before anything else: `cursor.com` now carries a "Cursor is now Grok Build" banner and `cursor.com/docs/cloud-agent/apps` redirects to `docs.grok.com`, so the docs say "Grok Build" where the changelog says "Cursor". It is the same feature, and the HTTP header is still called `x-cursor-app-token`. There is no Cursor account behind this post, so the in-product steps come from the docs and changelog, not from a live publish. The pre-flight script near the end was run locally (details there).

## What Live Apps actually adds to a cloud agent

Before November, a cloud agent's output was a branch or a PR. Getting an internal dashboard in front of colleagues meant someone wiring hosting, a database, auth and secrets by hand. Live Apps moves all four into the agent run:

- **Hosting**: each app is deployed into a dedicated hosting account created for your team (or for you, on an individual plan), isolated from every other team's.
- **Database**: if the app needs one, a Postgres database is provisioned automatically.
- **Auth**: private and team apps sit behind Cursor (Grok Build) sign-in. You do not write a login page.
- **Secrets**: when the app needs your resources (the docs' example is a data warehouse), you are prompted for the values, and "the agent never sees the values."

The source lives either in a new repo on [Cursor Origin](/2026/09/migrate-a-cursor-cloud-agent-workflow-off-github-to-cursor-origin/) (when you start from scratch) or in an existing GitHub repository you ask it to deploy. The changelog says other git providers, GitLab first, are "coming soon". Availability is every paid plan with cloud agents enabled.

The feature only works in cloud agents. If you prompt the local agent in the IDE with "build me an app", you get code on disk and nothing hosted.

## Step 1: prompt the cloud agent for an app, not for code

The docs are blunt: "Be explicit that you want Grok Build to build an app." A prompt that only describes behaviour can produce a perfectly good PR and no app. These are the shapes the docs suggest:

```text
# Cursor cloud agent, Live Apps (changelog 2026-11-05)
Build an app that shows our weekly signups as a dashboard,
with a chart and a table I can filter by plan.

Build an internal app where my team can submit bug reports
and track their status.

Deploy this repo as an app.
```

For an internal tool, put the constraints that would otherwise surface at publish time into the first prompt. The agent then builds toward the checks instead of failing them:

```text
# Cursor cloud agent, Live Apps
Build an internal app where my team can submit bug reports and track status.
- Store reports in the app's Postgres database.
- Read the Linear API token from an app secret named LINEAR_TOKEN.
  Never write it into a file, a fixture, or a test.
- No .env files in the repo; config comes from app secrets only.
- The app is team-only. Do not add a public landing page or signup form.
- Production build without source maps.
```

The `LINEAR_TOKEN` line matters most. When the agent asks for a secret it gives you a prompt to fill, but if you paste the token into the chat instead, it ends up in the agent's context and can end up in a file. That is exactly what the first publish check blocks.

If the cloud agent environment itself is slow to start, the same tricks from [cutting cloud agent startup time with Builds](/2026/08/how-to-cut-cursor-cloud-agent-startup-time-with-builds/) apply here, since every iteration of "fix it and publish again" is another agent turn.

## Step 2: publish, and read what the checks block

When the app is ready, the agent shows a tray with a preview and a publish button. On publish you pick the app's URL (it can be changed later), and two layers of checks run.

### The four always-on checks

These run before every publish and stay on even when a team has the AI security review turned off:

| Check | What it does |
|---|---|
| Block secrets written in app files | Stops the publish if a file contains an API key or access token |
| Block credential files | Stops the publish if it includes private keys, service-account keys, or files with auth tokens |
| Never publish `.env` files | Leaves `.env` files out of what ships |
| Never publish source maps | Removes source maps so visitors cannot read the original source |

Note the difference in behaviour. The first two **stop** the publish. The last two **strip** files and let the publish continue. That second pair creates a quiet failure mode: an app that reads `DATABASE_URL` from a `.env` file works in the preview and then fails at runtime once published, because the file never shipped. Config has to come from the app's **Secrets**, not from `.env`.

### The AI security review

On top of the deterministic checks, an AI security review reads the app's files and blocks "serious issues" before the app goes live. The docs do not publish its rule list. What they do say:

- Team admins can add their own instructions to the review prompt in the Apps dashboard.
- Custom instructions can add rules, but they cannot remove the built-in checks.

So a team that wants, for example, every app that writes to the database to enforce a per-user ownership check can encode that as a review instruction:

```text
# Apps dashboard -> security review instructions (team admin)
Block the publish if:
- any route that writes to the database does not check the signed-in user;
- the app calls an external HTTP API with a URL taken from request input;
- the app renders user-submitted HTML without escaping it.
```

When a check fails, the publish is stopped and you get a list of what to fix. The documented loop is: tell the agent to fix the issues, then publish again. Nothing goes live until the checks pass **and** you explicitly publish.

## Step 3: share it with the right people

Once checks pass, the app is live at the URL you chose. Access is set in the **Access** section on the app's page in the Apps dashboard, under **Who can access**:

| Visibility | Who can open it |
|---|---|
| People you invite | You, or specific team members and groups signed in |
| Team | Your entire team, signed in |
| Public | Anyone with the link |

Public is the one that varies by plan. On individual plans you can share publicly without any sign-in. On Teams and Enterprise, **public sharing is disabled by default** and a team admin has to turn it on in the Apps dashboard. If an admin later disallows public apps, existing public apps are moved back to team visibility, so a public link you handed out stops working for outsiders.

Then **Add people or groups** and give each a role:

- **Viewer**: can open the app while it is private.
- **Editor**: can open the app and republish it from their own agents.

Editor is a much bigger grant than the name suggests. The docs warn that Editors "can change the app's code, including code that uses your secrets and API keys, and publish it to the app's address." An Editor cannot read the secret values in the dashboard (they see a read-only page with a "Shared with you" banner, without actions, secrets or access settings), but they can ship code that uses those secrets, which amounts to the same thing for a determined person. Give Editor only to people you would give the underlying keys to. Only the owner can change the app's settings.

## Step 4: let scripts and bots call the app

Private and team apps sit behind interactive sign-in, which a cron job or CI step cannot complete. The answer is an API key sent in a header:

```bash
# Live Apps API-key access (docs updated 2026-11-23)
# The key only works as a header: no query parameter, no cookie.
curl -sf -H "x-cursor-app-token: $CURSOR_API_KEY" \
  "$APP_URL/api/reports?status=open"   # APP_URL = the URL you picked at publish
```

The rules:

- **Personal API keys** open the apps their owner can open.
- **Team API keys** open only the team apps they have been given access to.
- Public apps open for either key.
- A key that is not allowed in is treated like a user with no access, so it gets the sign-in redirect, not a `401`.

That last point bites in scripts: `curl` without `-L` sees a redirect status, and with `-L` it sees an HTML sign-in page with a `200`. Check for the content type you expect instead of trusting the status code:

```bash
# Fail a CI step when the key was not accepted (redirect to sign-in)
ct=$(curl -s -o /tmp/reports.json -w '%{content_type}' \
  -H "x-cursor-app-token: $CURSOR_API_KEY" \
  "$APP_URL/api/reports")
case "$ct" in
  application/json*) echo "ok" ;;
  *) echo "key rejected or wrong URL (got $ct)"; exit 1 ;;
esac
```

Requests made with a key are marked as automated and identify the key, never a person, so an app's audit trail shows "key X" rather than whoever owns it. Admins can also turn key access to apps off for the whole team, and all keys tied to apps are listed in the Apps dashboard.

## Secrets: add them to the app, not to the repo

To give an already-published app a saved secret, open the app's **Secrets** section in the Apps dashboard and click **Add secret**. A new deployment with the secret starts immediately, so adding a secret is itself a redeploy. If the secret is currently limited to other apps, **Widen and add** grants this app access too. Read that as "this widens the blast radius of that secret", and prefer a dedicated secret per app for anything with write access.

In most teams, an admin creates team secrets in the Apps dashboard and users with permission can add personal ones. This is the same principle as [keeping secrets out of a coding agent's settings files](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/): the agent should reference a secret by name and never handle the value.

## What team admins control, and what they cannot override

From the docs, team admins can:

1. See every app and every secret on the team, and unpublish any app.
2. Turn Apps on or off for the team.
3. Allow or disallow public apps.
4. Allow or disallow API keys opening apps.
5. Add rules to the AI security review prompt.
6. **Approve publishes the review blocked**, except for **malicious code, hardcoded secrets, or exposed credentials**.
7. On Enterprise, set an app retention period of 60 to 365 days under **Data retention**. Apps with no activity for that long are unpublished, and the owner is emailed 30 days before.

All of these setting changes land in the team's audit log.

Item 6 is the admin approval path the queue title refers to, and its limit is the important part. An admin can unblock a false positive from the AI review ("this route is intentionally unauthenticated, it is a health check"). An admin cannot wave through a hardcoded token, and the four always-on checks are not something the review prompt can switch off. If a publish keeps failing on a secret, the fix is in the code, not in the dashboard. The docs do not describe a separate request-and-approve queue UI for blocked publishes, so expect to coordinate that with your admin directly.

Item 7 has a sharp edge: "An unpublished app's secrets and database can't be recovered." On Enterprise, an internal tool that nobody opens for the retention period loses its Postgres data. Export anything you need to keep, or have a scheduled job touch the app if that counts as activity for your use case (the docs do not define "activity", so verify that before relying on it).

## A local pre-flight before you hit publish

The always-on checks are not exposed as a CLI, so you cannot run Cursor's own implementation locally. You can still catch the obvious failures before spending another agent turn. This script approximates the four checks with a handful of common token shapes. It is not Cursor's rule set and will miss things the real checks catch:

```bash
#!/usr/bin/env bash
# precheck.sh -- local approximation of the four always-on Live Apps checks.
# Tested with macOS bash 3.2.57 and BSD grep 2.6.0 / ugrep 7.8.4.
set -u
root="${1:-.}"
fail=0

# 1. Secrets written in app files (a few common token shapes)
if grep -rInE --exclude-dir=node_modules --exclude-dir=.git \
  '(sk-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|xox[bp]-[A-Za-z0-9-]{10,})' \
  "$root"; then
  echo "BLOCK: token-shaped string in app files"; fail=1
fi

# 2. Credential files
if grep -rIl --exclude-dir=node_modules --exclude-dir=.git \
  -e '-----BEGIN [A-Z ]*PRIVATE KEY-----' -e '"type": "service_account"' "$root"; then
  echo "BLOCK: credential file"; fail=1
fi

# 3. .env files (Live Apps strips them; make sure the app does not depend on them)
find "$root" -name node_modules -prune -o -name '.env*' -print | grep . \
  && echo "WARN: .env files will not ship, move values to app Secrets"

# 4. Source maps (stripped on publish)
find "$root" -name node_modules -prune -o -name '*.map' -print | grep . \
  && echo "WARN: source maps will be removed on publish"

exit $fail
```

Run against a throwaway folder seeded with a fake `sk-ant-` string in `src/db.ts`, a PEM header in `deploy.pem`, a `.env` and a `dist/app.js.map`, it flagged all four and exited `1`. With the token and PEM removed it still printed the two warnings and exited `0`, which mirrors the block-versus-strip split described above. You can also ask the cloud agent to run it as its last step before showing the publish tray.

## Gotchas worth knowing up front

- **Cloud agent only.** The local agent never produces a hosted app.
- **Git providers.** Origin and GitHub only for now; GitLab is announced, not shipped.
- **`.env` works in preview, not in production.** Stripped on publish; use app Secrets.
- **Editor equals secret access in practice.** Editors can ship code that uses your secrets.
- **Rejected API keys redirect.** Check content type, not just status code.
- **Turning public off is retroactive.** Existing public apps fall back to team visibility.
- **Unpublished means gone** for the database and secrets on retention expiry.
- **No published limits.** The docs list no Postgres size, backup policy, request quota or custom-domain support. Do not put anything on it you cannot rebuild until those are documented.
- **Terms.** The docs state hosting is provided "as is" and an app may be removed for policy, business, financial or legal reasons. For a team dashboard that is fine; for anything customer-facing, weigh it against your own hosting.

If your organisation already restricts where agents can run tools, read [keeping Cursor agent tool execution inside your own network](/2026/09/how-to-keep-cursor-agent-tool-execution-inside-your-own-network/) alongside this: Live Apps hosting runs in Cursor's dedicated accounts, not on your self-hosted workers.

## Related

- [Migrate a Cursor cloud agent workflow off GitHub to Cursor Origin](/2026/09/migrate-a-cursor-cloud-agent-workflow-off-github-to-cursor-origin/), where from-scratch apps get their repo.
- [How to cut Cursor cloud agent startup time with Builds](/2026/08/how-to-cut-cursor-cloud-agent-startup-time-with-builds/)
- [Cursor cloud agents vs GitHub Copilot coding agent for background PRs](/2026/07/cursor-cloud-agents-vs-github-copilot-coding-agent-for-background-prs/)
- [How to keep Cursor agent tool execution inside your own network](/2026/09/how-to-keep-cursor-agent-tool-execution-inside-your-own-network/)
- [How to keep secrets out of Claude Code's settings.local.json](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/)

## Sources

- [Build Live Apps in Cursor](https://cursor.com/changelog/build-live-apps), changelog, 2026-11-05.
- [Cloud Agents: Apps](https://docs.grok.com/build/agents-window/cloud-agent/apps), docs, last updated 2026-11-23 (redirect target of `cursor.com/docs/cloud-agent/apps`).
- [Cursor Origin code hosting](https://cursor.com/changelog/origin-code-hosting), changelog.
