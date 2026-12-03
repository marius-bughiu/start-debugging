---
title: "How to Let Copilot Fix Failing Checks and Merge Conflicts on a PR with Agent Merge"
description: "Agent Merge (\"Watch and fix\" in the pull request merge box) makes the Copilot cloud agent watch a PR and fix failed GitHub Actions workflows, merge conflicts with the base branch, or both, until the PR is mergeable. Requirements, the per-PR and default settings, pairing it with auto-merge, the workflow-approval setting that stalls the loop, billing, and the fork and stacked-PR limits."
pubDate: 2026-12-03
template: how-to
tags:
  - "github-copilot"
  - "ai-agents"
  - "github-actions"
  - "pull-requests"
  - "ci-cd"
---

To have Copilot keep a pull request green on its own, open the PR on GitHub.com, click **Watch and fix** in the merge box, and pick **Fix failed Actions workflows**, **Resolve merge conflicts**, or both. That turns on Agent Merge, which [shipped in the PR merge box on October 28, 2026](https://github.blog/changelog/2026-10-28-agent-merge-watches-and-fixes-pull-requests-in-the-cloud/): the Copilot cloud agent watches the PR and starts a fix session every time one of those blockers appears. It does not merge anything by itself. If you want "fix, then merge", turn on auto-merge as well, and make sure workflows triggered by Copilot's pushes are not stuck waiting for approval, because that one setting decides whether the loop actually closes.

This post covers what Agent Merge watches, the plan and policy requirements, the per-PR and account-wide switches, the auto-merge pairing, the workflow-approval trap, how it bills, and the cases it refuses to handle. Everything below is based on GitHub's documentation and changelog as of December 2026; none of it was run against a live repository for this article.

## What Agent Merge watches and what it leaves alone

The [Agent Merge docs](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/get-pull-requests-ready-to-merge) describe it as part of Copilot in the cloud: it "watches a pull request for blockers you choose and starts work automatically when it finds one." In the cloud version there are exactly two kinds of blocker:

- **Failed GitHub Actions workflows.** A required or non-required check that comes back red from an Actions run. Checks posted by third-party CI (CircleCI, Buildkite, Azure Pipelines status checks) are not in scope; the option is literally named "Fix failed Actions workflows".
- **Merge conflicts with the base branch.** When `main` moves and your branch no longer merges cleanly, Copilot reconciles the PR branch with its base.

Review comments are not on that list. The [GitHub Copilot app's version of Agent Merge](https://docs.github.com/en/copilot/how-tos/github-copilot-app/managing-issues-and-pull-requests) can also address review comments, and it merges the PR "as soon as GitHub allows", but the docs state plainly that addressing review comments "is not supported in the cloud." So on GitHub.com the split is:

| Blocker | Agent Merge in the cloud (merge box) | Agent Merge in the Copilot app |
| --- | --- | --- |
| Failed Actions workflows | Yes | Yes |
| Merge conflicts with base | Yes | Yes |
| Unresolved review comments | No | Yes |
| Merges the PR itself | No, pair with auto-merge | Yes, once GitHub allows |
| Keeps running when your laptop is closed | Yes | Background, survives app restarts, but tied to the app |

That distinction matters for how you use it. The cloud version is a janitor for the mechanical reasons a PR goes stale: a lint rule that tightened on `main`, a snapshot test that changed, a lockfile that now conflicts. It is not a reviewer and does not replace the repository's merge requirements. Required approvals, CODEOWNERS and rulesets still apply exactly as before.

If you have used [Fix with Copilot on a failing Actions run](/2026/06/how-to-auto-fix-a-failing-github-action-with-fix-with-copilot/), the difference is that Fix with Copilot is a one-shot button you press after a failure. Agent Merge is a standing instruction: every new failure or conflict on that PR starts a new session without anyone clicking.

## Requirements before the button shows up

Three things have to be true:

1. **A paid Copilot plan with access to Copilot in the cloud.** The changelog says it is "available to users with a paid Copilot plan, subject to applicable organization and enterprise policies." If your seat comes from an organization or enterprise, that org's policies must allow you to use Copilot in the cloud (the cloud agent).
2. **The repository's Enable automations Copilot policy is on.** This is the same policy that gates other unattended Copilot work, such as the [comment-triggered Copilot automations](/2026/08/copilot-automations-now-trigger-on-issue-and-pr-comments/). If the merge box has no **Watch and fix** entry on a PR in an org repo, check this policy first.
3. **The PR is a normal same-repository PR.** The docs say Agent Merge "does not support stacked pull requests or pull requests opened from a fork." Fork PRs are excluded for the obvious reason that Copilot would need to push to someone else's repository. Stacked PRs are excluded because resolving conflicts against a base that is itself another moving PR branch is a different problem.

## Turning it on for a single pull request

On the PR page, scroll to the merge box at the bottom:

1. Click **Watch and fix**.
2. Select **Fix failed Actions workflows**, **Resolve merge conflicts**, or both.

From that point the merge box gets an **Agent Merge** section that shows its status. When a blocker appears and Copilot starts working, a timeline event is added to the PR saying why: a failed workflow or a merge conflict. The fix itself happens in a Copilot cloud agent session, and the resulting commits land on the PR branch like any other push.

To stop it, click **Unassign Copilot** in the merge box. You can do that if you are the one who enabled Agent Merge on that PR, or if you have write access to the repository. That second clause is useful on a team: a maintainer can switch it off on a teammate's PR when the agent is clearly going in circles.

## Turning it on for every PR you open

If you want this behavior by default, go to your personal settings rather than the repository:

1. Profile picture, then **Settings**.
2. In the sidebar, **Copilot**, then **Cloud**.
3. Select **Enable Agent Merge automatically for pull requests I create**.
4. Use the **Fix failed Actions workflows** and **Resolve merge conflicts** switches to choose which blockers it handles.

This is a per-user default, not a repository policy. It applies to PRs you create, and the AI credits are billed to you (more on that below). It does not opt your teammates in, and there is no repository-level "enable for every PR" switch in the docs at the time of writing.

## Pairing Agent Merge with auto-merge

The docs are explicit that "enabling Agent Merge does not enable auto-merge." The two features are complementary:

- Agent Merge gets the PR into a mergeable state and keeps it there as `main` moves.
- Auto-merge merges the PR once all required reviews and status checks pass.

Turned on together, the changelog's description is that "Copilot gets and keeps your pull request ready to merge, and GitHub merges it as soon as all requirements are met." Auto-merge has to be allowed in the repository (**Settings**, **General**, **Allow auto-merge**) and is enabled per PR. From the merge box, use **Enable auto-merge**. From a terminal, the GitHub CLI does the same thing:

```bash
# GitHub CLI 2.x: queue PR 482 to squash-merge once requirements pass
gh pr merge 482 --auto --squash

# Check what is still blocking it
gh pr view 482 --json mergeStateStatus,reviewDecision,statusCheckRollup \
  --jq '{state: .mergeStateStatus, review: .reviewDecision,
         failing: [.statusCheckRollup[] | select(.conclusion == "FAILURE") | .name]}'
```

Be deliberate about this combination. With auto-merge on, a commit Copilot pushes to fix a failing test can reach `main` without a human reading that specific diff, as long as the rest of your merge requirements are satisfied. If your branch rules require an approval and the approval was given before Copilot's push, check whether your ruleset dismisses stale approvals on new commits. With "Dismiss stale pull request approvals when new commits are pushed" turned on, a Copilot fix forces a fresh review, which is usually what you want for anything beyond formatting.

## The workflow-approval setting that stalls the whole loop

This is the part most likely to make Agent Merge look broken. By default, GitHub Actions workflows do not run automatically when the Copilot cloud agent pushes to a pull request. A human has to click **Approve and run workflows** in the merge box first. That guardrail exists because an agent's commit could otherwise modify a workflow and reach repository secrets.

For Agent Merge, the default means:

1. A check fails.
2. Agent Merge starts, Copilot pushes a fix.
3. The checks that would prove the fix never start, because they are waiting for approval.
4. The PR sits there showing the old red state, and auto-merge never fires.

You have two options. Keep the default and treat **Approve and run workflows** as your review gate: you read Copilot's diff, then release CI. That keeps a human in the loop but means the PR is not truly unattended. Or, since [March 13, 2026](https://github.blog/changelog/2026-03-13-optionally-skip-approval-for-copilot-coding-agent-actions-workflows/), a repository admin can turn that approval off: in the repository's Copilot cloud agent settings, under **Actions workflow approval**, disable **Require approval for workflow runs** (see [configuring settings for Copilot cloud agent](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/configuring-agent-settings)).

The second option is the one that makes Agent Merge plus auto-merge fully hands-off, and it is also a real security trade-off. GitHub's own warning on that toggle is that workflows running on unreviewed Copilot code can get write access to the repository or reach Actions secrets. If you disable it, do the hardening that should exist anyway:

```yaml
# .github/workflows/ci.yml -- GitHub Actions, December 2026
# Least-privilege token for jobs that run on agent-authored commits
name: ci
on:
  pull_request:

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - run: npm ci
      - run: npm test
```

Keep deploy jobs and anything that needs secrets out of `pull_request` triggers, and protect `.github/workflows/**` with a CODEOWNERS entry plus a ruleset that requires code owner review. Then a Copilot commit that edits a workflow cannot reach `main` without a person, even with auto-merge on.

## Making the agent's fixes actually pass

Agent Merge does not run in a special sandbox. The docs say the work happens in "an GitHub Actions-based development environment, not a cloud sandbox," and it uses the same customizations as other Copilot cloud agent tasks:

- `.github/workflows/copilot-setup-steps.yml` to install toolchains and dependencies before the agent starts,
- repository custom instructions (`.github/copilot-instructions.md` and path-specific instruction files),
- repository agent skills.

The cheapest way to raise the fix rate is to make the agent's environment match CI. If your tests need a specific SDK, a generated client, or a database container, put that in the setup steps. Otherwise Copilot will spend its session failing to build the project it is supposed to repair.

```yaml
# .github/workflows/copilot-setup-steps.yml -- Copilot cloud agent, December 2026
# The job must be named copilot-setup-steps for Copilot to pick it up.
name: "Copilot Setup Steps"
on: workflow_dispatch

jobs:
  copilot-setup-steps:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
```

Custom instructions are where you put the rules a fix must follow, especially for conflict resolution, which is the riskiest of the two jobs:

```markdown
<!-- .github/copilot-instructions.md -->
## Fixing failed checks and merge conflicts
- Never delete, skip, or weaken a failing test to make CI pass. Fix the code,
  or stop and explain why the test is wrong.
- Never edit files under .github/workflows/ to make a check pass.
- When resolving conflicts in package-lock.json or pnpm-lock.yaml, take the
  base branch version and regenerate the lockfile; never hand-merge it.
- Database migrations: if both sides added a migration, renumber ours to come
  after the base branch's newest migration.
```

The first rule is not paranoia. "Make the check green" is an easy objective to satisfy the wrong way, and an agent that marks a test as skipped has technically fixed the failed workflow. Reading the diff of Copilot's commits, at least until you trust how it behaves in your codebase, is the price of the feature.

## Billing: who pays for the sessions

From the docs: "The AI credits used by Agent Merge are charged to the user who enables it for the pull request, not necessarily the pull request's author." Two practical consequences:

- If a maintainer enables **Watch and fix** on a contributor's PR to help it land, the maintainer's credits pay for every session on that PR until it is merged or Copilot is unassigned.
- Each blocker can start a new session. A PR that keeps going red because `main` is busy and conflicts every hour costs a session every time. A long-lived branch in an active monorepo is the worst case. Unassigning Copilot stops further sessions.

Because the work runs in an Actions-based environment, the setup steps and the agent run also consume Actions minutes in the usual way. If you need hard caps on what a single agent run can spend, [session-level AI credit limits](/2026/07/set-ai-credit-session-limits-in-github-copilot-cli-and-sdk/) and org budgets are the controls to look at.

## Gotchas and edge cases

**The Watch and fix entry is missing.** Check, in order: you have a paid plan with Copilot in the cloud, your org allows the cloud agent, the repository's **Enable automations** policy is on, and the PR is not from a fork or stacked on another PR.

**Checks from other CI systems are ignored.** Only failed GitHub Actions workflows trigger a fix. A red status from an external CI provider leaves Agent Merge idle.

**Copilot fixed it but the PR is still red.** Almost always the workflow-approval gate. Look for **Approve and run workflows** in the merge box.

**It keeps trying on a genuinely flaky test.** Agent Merge starts work when the selected blocker appears, and a flaky test produces that blocker again and again. Quarantine the test or fix the flakiness yourself; the agent cannot see an environmental cause the logs do not show.

**It does not touch review comments.** In the cloud, review feedback stays yours. If you want an agent to address comments too, either use the Copilot app's Agent Merge, which supports it, or use a comment-triggered automation.

**Conflict resolution is semantic, not textual.** A clean merge that compiles is not the same as a correct merge. For conflicts in domain logic, read the resolution commit with the same care as a human's.

For broader context on where this agent fits, see [Cursor cloud agents vs the Copilot coding agent for background PRs](/2026/07/cursor-cloud-agents-vs-github-copilot-coding-agent-for-background-prs/) and [how to set the reasoning level for a Copilot cloud agent per task](/2026/08/how-to-set-the-reasoning-level-for-a-github-copilot-cloud-agent-per-task/), which affects how hard the agent thinks during each fix session. And if you let [Copilot code review approve pull requests](/2026/09/copilot-code-review-can-now-approve-pull-requests/), think carefully before combining all three: an agent fixing, an agent approving, and auto-merge merging is a pipeline with no human in it at all.

## Sources

- [Agent Merge watches and fixes pull requests in the cloud (GitHub Changelog, 2026-10-28)](https://github.blog/changelog/2026-10-28-agent-merge-watches-and-fixes-pull-requests-in-the-cloud/)
- [Getting pull requests ready to merge with Agent Merge (GitHub Docs)](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/get-pull-requests-ready-to-merge)
- [Managing issues and pull requests with the GitHub Copilot app (GitHub Docs)](https://docs.github.com/en/copilot/how-tos/github-copilot-app/managing-issues-and-pull-requests)
- [Optionally skip approval for Copilot coding agent Actions workflows (GitHub Changelog, 2026-03-13)](https://github.blog/changelog/2026-03-13-optionally-skip-approval-for-copilot-coding-agent-actions-workflows/)
- [Configuring settings for GitHub Copilot cloud agent (GitHub Docs)](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/configuring-agent-settings)
- [Automatically merging a pull request (GitHub Docs)](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request)
- [Community discussion #211009 on Agent Merge](https://github.com/orgs/community/discussions/211009)
