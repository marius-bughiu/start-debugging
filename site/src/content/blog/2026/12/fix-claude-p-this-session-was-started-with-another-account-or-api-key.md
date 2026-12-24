---
title: "Fix: claude -p Stops With \"This session was started with ..., and this run would send its history using ...\""
description: "Since Claude Code 2.1.341, claude -p won't resume another account's or API key's session. Unset the stray key, or add --allow-account-switch or --fork-session."
pubDate: 2026-12-24
template: "error-page"
tags:
  - "claude-code"
  - "ai-agents"
  - "errors"
  - "authentication"
  - "headless"
  - "ci"
---

**Short answer:** since Claude Code v2.1.341 (published 2026-12-09), `claude -p --resume` and `claude -p --continue` stop when the session was started on a different account or API key than the one this run would use. First run `claude auth status` in the job's own environment: the usual surprise is an `ANTHROPIC_API_KEY` that `-p` always prefers over your login. Remove it if you didn't mean to use it. If the switch is intentional, add `--allow-account-switch` to keep the same session ID, or `--fork-session` to continue in a copy. On a mixed fleet of CLI versions, `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` is safer, because older versions reject the new flag.

## The error in context

The [error reference](https://code.claude.com/docs/en/errors) lists the message in this form:

```text
This session was started with <sign-in>, and this run would send its history using
```

The rest of the message names the sign-in the current run would use, then the ways out. These strings ship in the 2.1.341 and 2.1.358 binaries:

```text
To continue on the current sign-in, add --allow-account-switch (same session)
 or --fork-session (a copy)
If you can't change the command, run claude --resume
, and choose "Continue, and don't ask again"
```

They are stored as fragments, so I am showing them as fragments. The exact sentence you see depends on which sign-ins are involved and whether each option is available.

You may also have landed here from one of three relatives, which are covered further down:

- `This session belongs to another account` is the interactive terminal dialog.
- `Nothing was sent: this session can't continue on your current sign-in` comes from a session that was already open when the login changed.
- `No conversation found with session ID` is a different problem altogether.

## Why Claude Code refuses to continue the session

A resumed session is not a pointer to something on a server. The Messages API is stateless, so resuming means reading the transcript from disk and sending all of it again: your prompts, Claude's replies, the file contents Claude read and the output of the commands it ran. If the credentials changed in between, that whole history goes to a different account.

The CLI's own dialog states the concern: "Continuing this conversation in a new account shares its history, including the files that Claude read, with that account." Another string in the binary adds that the other organization's admins may be able to read it. Picture a personal Max session resumed on an employer's Console key, or one client's session resumed on another client's key.

The check arrived in stages, which is why reports disagree about when things broke. From the [changelog](https://code.claude.com/docs/en/changelog):

| Version | Change |
| --- | --- |
| 2.1.339 | Terminal prompt before a conversation continues on a different account or organization, plus a "don't ask again" choice and `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` |
| 2.1.341 | `claude -p` stops before continuing another account's or API key's session, marked "rolling out" |
| 2.1.347 | The same prompt for VS Code and background sessions, also "rolling out" |
| 2.1.348 | VS Code and `claude -p` stop before a Claude plan's chat continues on a Console API key |
| 2.1.352 | Fix for an expired claude.ai login wrongly showing "This session belongs to another account" when a Console key or `ant auth login` profile is also saved |

"Rolling out" matters when you debug this. Two machines on the same version can behave differently, and a job can start failing on a day when nobody upgraded anything.

### Where the owner is recorded

Claude Code compares your sign-in with a row in the session transcript. In 2.1.337, the newest version whose bundled JavaScript I could read, the parser expects this shape:

```json
{"type":"session-owner","owner":{"accountUuid":"...","organizationUuid":"...","via":"login"},"sessionId":"..."}
```

`via` is `login` or `console`. For credentials that come from the environment there is no account UUID, so the code uses the name of the source as a label instead: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `apiKeyHelper`. The organization counts as well as the account, so one email address in two organizations is two owners.

This format is internal and can change in any release. It is useful for understanding the error, not something to edit. Rewriting the row to get past the check would leave you with a transcript that lies about its origin, and there are supported ways to do the same thing.

## Minimal repro

You need a session that started on one sign-in and a resume that uses another. The most common version is a developer's subscription login followed by a script that exports a key:

```bash
# Claude Code 2.1.341 or later, signed in with a claude.ai plan
SID=$(uuidgen | tr 'A-Z' 'a-z')
claude -p "Read the failing test and explain it" --session-id "$SID"

# Later, in a script or CI step that loads a .env file
export ANTHROPIC_API_KEY="$CI_KEY"
claude -p "Now propose a fix" --resume "$SID"
```

The second command never touches your subscription. The [authentication docs](https://code.claude.com/docs/en/authentication#authentication-precedence) put it plainly: "In non-interactive mode (`-p`), the key is always used when present." In a terminal you would have been asked to approve the key once. In `-p` nothing asks.

To see what the check protects, I ran the same sequence on Claude Code 2.1.337, which predates it, against a local mock of the Messages API with two dummy keys. The resume exited 0, and the request sent under the second key carried the first key's prompt and reply along with the new prompt. No warning was printed. That is the behaviour 2.1.341 stops. I could not run the newer binary in this environment, so the refusal text above comes from the docs and the shipped strings, not from a captured run.

## Fix 1: put the original sign-in back

Do this when you did not intend to switch, which covers most first encounters. Ask the CLI what it would use, from inside the failing environment (the cron job, the CI step, the container), not from your own shell:

```bash
# Claude Code 2.1.337 output, trimmed
claude auth status
```

```json
{
  "loggedIn": true,
  "authMethod": "api_key",
  "apiProvider": "firstParty",
  "apiKeySource": "ANTHROPIC_API_KEY"
}
```

`authMethod: "api_key"` on a machine where you expected `claude.ai` is your answer. The command exits 0 when signed in and 1 when not, so it also works as a guard at the top of a script.

These sources beat a `/login` subscription, highest first:

1. Cloud provider credentials, when `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX` or `CLAUDE_CODE_USE_FOUNDRY` is set
2. `ANTHROPIC_AUTH_TOKEN`
3. `ANTHROPIC_API_KEY`
4. `apiKeyHelper` from settings
5. `CLAUDE_CODE_OAUTH_TOKEN`
6. Anthropic profiles and federation credentials

To drop a stray variable for one command without changing the rest of the job:

```bash
# Claude Code 2.1.341+
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN \
  claude -p "Now propose a fix" --resume "$SID"
```

Look in the `env` block of your settings files too. A key set there never shows up in `printenv`.

## Fix 2: allow the switch and keep the session

If both accounts are yours, or both belong to the same company and you are allowed to move data between them, say so explicitly:

```bash
# Requires Claude Code 2.1.341 or later, print mode only
claude -p "Now propose a fix" --resume "$SID" --allow-account-switch
```

The session ID stays the same, so tooling that tracks it keeps working. This is the right choice for a rotation script that moves to a second key.

The flag has two limits. It only works with `--print`: there is no interactive equivalent yet, and [issue #119315](https://github.com/anthropics/claude-code/issues/119315) asks for one. It also doesn't exist before 2.1.341. On 2.1.337 I got this, with exit code 1:

```text
error: unknown option '--allow-account-switch'
```

If your runners are not all on the same version, use the environment variable instead:

```bash
# Read by 2.1.339+, ignored by versions that don't know it
export CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1
claude -p "Now propose a fix" --resume "$SID"
```

The 2.1.341 changelog entry confirms that this variable lets `claude -p` continue, despite the name. It isn't in the [environment variables reference](https://code.claude.com/docs/en/env-vars) as of 2026-12-24, so leave a comment next to it. It is also broader than the flag: set globally, it switches the check off for every session on that machine, including the interactive prompt. Scope it to the job.

## Fix 3: continue in a copy

`--fork-session` creates a new session ID and leaves the original untouched:

```bash
# Claude Code 2.1.341+
NEW_SID=$(claude -p "Now propose a fix" --resume "$SID" --fork-session \
  --output-format json | jq -r '.session_id')
```

Capture the new ID, because the next step must resume that one. If you keep resuming the old `$SID`, you hit the same stop and lose the forked turn.

Forking is not a privacy measure. The copy sends the same history to the new account. What it gives you is a clean separation afterwards: the original still belongs to the first account and can be resumed there.

## Fix 4: stop sharing sessions between accounts

If this error appears regularly, the two identities probably shouldn't share a session store at all. The [documented setup for multiple accounts](https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts) is one configuration directory each:

```bash
# Separate settings, history and login per identity
CLAUDE_CONFIG_DIR="$HOME/.claude-ci" claude -p "Nightly triage"
```

Sessions then can't cross over by accident. In my lab, resuming a session ID from another config directory failed with `No conversation found with session ID` and exit code 1. One documented exception: two Claude Console sign-ins without an API key are stored outside the config directory, so this doesn't separate them.

For jobs that never need to resume, `--no-session-persistence` skips writing the session at all.

## Cases that still trip people up

**`--continue` picks up a session you didn't mean.** `claude -p --continue` takes the most recent conversation in the directory. If a developer worked in that checkout on a subscription and the cron job runs with a key, the job was silently absorbing the developer's conversation before this change. Give scheduled jobs their own `--session-id` and use `--resume`.

**Neither option gets past a retention policy.** Some organizations keep conversations for a limited time. The binary carries separate messages for sessions from those organizations, saying the session "opens only on a sign-in to that organization". Treat that as policy and sign in with the original account.

**`--fork-session` can be unavailable.** One variant reads "--fork-session can't help here, because a copy needs a sign-in with a known organization." Sign in properly first, then fork.

**`Nothing was sent: this session can't continue on your current sign-in`.** This one hits a running session after `/login` or a changed credential. Sign in again as the original account, or run `/fork` to continue in a copy. In [issue #118046](https://github.com/anthropics/claude-code/issues/118046), a Team customer reports it in VS Code when moving between seats of the same organization.

**You never switched anything.** On versions before 2.1.352, an expired claude.ai login could look like another account when a Console key was also saved. Update, then run `claude auth login`.

**The first call after a switch costs more.** Prompt caches are [never shared between organizations](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#cache-storage-and-sharing), so a long session that was reading cheaply from cache is processed from scratch on the new account. For a big transcript, starting fresh with a short written summary is often cheaper, and it sends far less history across.

## Which fix to put in a pipeline

Use a dedicated `CLAUDE_CONFIG_DIR` and one credential per job, and this error should never appear. Add `--allow-account-switch` only to the specific command that rotates between accounts you control, where a reviewer can see it. Avoid exporting `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` in a shared profile, since that turns off a warning that exists to stop one client's code from reaching another client's account.

## Related

- [Keep unattended Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/)
- [Fix `claude -p` exiting 1 when auto mode can't check actions behind a gateway](/2026/12/fix-claude-p-exits-1-auto-mode-could-not-check-actions-behind-a-gateway/)
- [Cut the input tokens that claude.ai connectors add to every headless call](/2026/11/how-to-cut-claude-p-input-tokens-from-claude-ai-connectors/)
- [Recover a long headless run that ends with repeated 529 errors](/2026/10/fix-claude-code-repeated-529-overloaded-errors-in-a-headless-run/)

## Sources

- [Claude Code CLI reference: `--allow-account-switch`, `--fork-session`](https://code.claude.com/docs/en/cli-reference#cli-flags)
- [Claude Code changelog, 2.1.339 to 2.1.352](https://code.claude.com/docs/en/changelog)
- [Claude Code authentication precedence](https://code.claude.com/docs/en/authentication#authentication-precedence)
- [Claude Code sessions: resume, branch and transcript storage](https://code.claude.com/docs/en/sessions)
- [Issue #113656: the request that led to the "don't ask again" option and the environment variable](https://github.com/anthropics/claude-code/issues/113656)
