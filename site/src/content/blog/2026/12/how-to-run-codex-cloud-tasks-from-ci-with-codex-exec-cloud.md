---
title: "How to Run Codex Cloud Tasks from CI with codex exec --cloud and Parse the JSON Stream"
description: "Codex CLI 0.175.0 removed codex cloud and codex apply and moved scripted Cloud runs to codex exec --cloud. Here is how to authenticate a CI runner, pick an environment, read the --json event stream with jq or Python, resume a thread by UUID, and handle the exits that are not plain failures."
pubDate: 2026-12-18
tags:
  - "ai-agents"
  - "codex"
  - "openai"
  - "ci-cd"
  - "github-actions"
---

To run a Codex Cloud task from a script or CI job, use `codex exec --cloud --env <ENV_ID> --json "<prompt>"` on Codex CLI 0.175.0 or later (0.179.0 is current as of December 17, 2026). The runner must be signed in with a ChatGPT account through a saved `auth.json`, because Cloud does not accept `CODEX_API_KEY`. The JSONL stream on stdout gives you the Cloud thread UUID in the first `thread.started` event, the answer in the last `item.completed` event whose item `type` is `agent_message`, and success or failure in `turn.completed` or `turn.failed`. Any error, including a thread that stops to wait for approval, exits with status 1.

## Why your old codex cloud scripts stopped working

Before December 9, 2026, scripting Codex Cloud meant `codex cloud exec` to submit a task and `codex apply` to pull its diff into the local checkout. [Codex CLI 0.175.0](https://github.com/openai/codex/releases/tag/rust-v0.175.0) removed both (PRs [#65173](https://github.com/openai/codex/pull/65173) and [#65586](https://github.com/openai/codex/pull/65586)). The release notes put it in one line: "Use `codex exec --cloud` for non-interactive Cloud runs." A pinned CI script that still calls `codex cloud` now fails at argument parsing with an unrecognized-subcommand error.

The replacement is not just a rename. `codex exec --cloud` runs on the same event pipeline as local `codex exec`, so you get one JSONL format for both, and you can resume a Cloud thread by UUID. There is no CLI replacement for `codex apply`, though. If your pipeline pulled the Cloud diff down and pushed it from the runner, that half has to be redesigned (more on that below).

The interactive side landed a release earlier: 0.174.0 added `codex --cloud` and `codex resume --cloud` for the TUI. Everything in this post is about the non-interactive `exec` path.

## The minimal invocation

```bash
# Codex CLI 0.179.0 (exec --cloud requires >= 0.175.0)
npm install -g @openai/codex@0.179.0

codex exec --cloud --env "$CODEX_CLOUD_ENV_ID" --json \
  "Find why the integration tests in tests/api time out and propose a fix" \
  > codex-events.jsonl
```

Three things are going on in that one line.

`--cloud` switches `exec` from the in-process local agent to a connection to Codex Cloud. The task runs in the Cloud container for that environment, not on the runner. The runner only submits the prompt and streams events back.

`--env` picks a saved Cloud environment by ID. It is only valid together with `--cloud`. Without `--cloud` the CLI rejects it with `--env requires --cloud`.

`--json` turns stdout into one JSON object per line. Without it, progress goes to stderr and only the final message goes to stdout, which is fine for a human but hard to parse.

### Picking the environment without --env

If you omit `--env` on a new thread, the CLI infers a project from the working directory's Git origin. In [`cloud_project.rs`](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/app-server-client/src/cloud_backend/cloud_project.rs) at rust-v0.179.0 the inference only accepts `github.com` remotes (HTTPS, SSH, or `ssh.github.com:443`). It maps `github.com/<owner>/<repo>` to a project whose working directory in the container is `/workspace/<owner>/<repo>`. A GitLab, Azure DevOps, or GitHub Enterprise Server origin infers nothing, so pass `--env` explicitly there.

The [Cloud environments docs](https://learn.chatgpt.com/codex/environments/cloud-environments) list environments by name, not ID. The simplest way to get the ID is to run `codex --cloud` once on a workstation in that repository and select the environment in the picker. The TUI saves the choice per project and per ChatGPT user under the `tui.default_cloud_environments` table in `~/.codex/config.toml`, and the value stored there is the environment ID. Copy it into a CI variable.

`--cloud` also keeps the local Git check: outside a Git repository the run stops with "Not inside a trusted directory and --skip-git-repo-check was not specified." In CI you are normally inside the checkout anyway.

## Authenticating the runner: ChatGPT login, not an API key

This is the step that trips most people. The [authentication docs](https://learn.chatgpt.com/docs/auth) say plainly that Codex Cloud requires signing in with ChatGPT. `CODEX_API_KEY` works for local `codex exec` in CI, but the Cloud backend checks the saved ChatGPT login when it connects. The source comment in [`exec/src/lib.rs`](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/exec/src/lib.rs) says it directly: "Cloud checks the saved ChatGPT login at connection time." PR #65586 also added a regression test so that setting `CODEX_API_KEY` no longer clears a saved ChatGPT login during a Cloud run. Leaving an API key in the environment is harmless, but it does not authenticate you.

The supported pattern is the one in the [CI/CD auth guide](https://learn.chatgpt.com/codex/auth/ci-cd-auth):

1. On a trusted machine, set `cli_auth_credentials_store = "file"` in `config.toml`, run `codex login`, and confirm `auth.json` shows `auth_mode` as `"chatgpt"` with a refresh token.
2. Put that `auth.json` on the runner at `${CODEX_HOME:-$HOME/.codex}/auth.json` with the directory at `chmod 700` and the file at `chmod 600`.
3. Let Codex refresh it. When `last_refresh` is older than about eight days, a normal run refreshes the tokens and writes them back to `auth.json`. Keep the refreshed file. Do not re-seed from the original secret on every job, or you will eventually be holding a stale refresh token.

That third point decides the runner design. You need a persistent `CODEX_HOME` (a self-hosted runner with a fixed home directory) or a restore-then-write-back step around every job, plus one `auth.json` per runner or per serialized job stream so two jobs don't race on the same refresh. The guide limits this to trusted private infrastructure. Do not use it in public repositories or in workflows that run code from forks, because whoever controls the job controls a ChatGPT session.

## A GitHub Actions job on a self-hosted runner

```yaml
# .github/workflows/codex-cloud-triage.yml
# Codex CLI 0.179.0, self-hosted runner with a persistent CODEX_HOME
name: codex-cloud-triage
on:
  workflow_dispatch:
    inputs:
      task:
        description: "Prompt for Codex Cloud"
        required: true

concurrency:
  group: codex-auth-${{ runner.name }}   # one refresh writer at a time
  cancel-in-progress: false

jobs:
  run:
    runs-on: [self-hosted, codex]
    permissions:
      contents: read
    env:
      CODEX_HOME: /opt/codex-home        # holds auth.json, survives jobs
    steps:
      - uses: actions/checkout@v5
      - run: npm install -g @openai/codex@0.179.0
      - name: Run the Cloud task
        env:
          TASK: ${{ inputs.task }}
          CODEX_CLOUD_ENV_ID: ${{ vars.CODEX_CLOUD_ENV_ID }}
        run: |
          set -o pipefail
          codex exec --cloud --env "$CODEX_CLOUD_ENV_ID" --json \
            -o final.md "$TASK" | tee events.jsonl
      - name: Summarize
        if: always()
        run: python3 scripts/codex_summary.py events.jsonl >> "$GITHUB_STEP_SUMMARY"
```

Two details are deliberate. The prompt goes in through an environment variable rather than being interpolated into the `run:` script, which is the standard defence against expression injection. And `set -o pipefail` keeps the job red when `codex` exits 1, because otherwise `tee` would hide the exit status.

`-o final.md` (`--output-last-message`) writes the final agent message to a file as well as streaming events. On failure, PR #65586 makes the CLI preserve whatever file was already at that path rather than truncating it, so check the exit code before trusting the file's contents.

## What the JSONL stream contains

The event types are defined in [`exec_events.rs`](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/exec/src/exec_events.rs). Every line has a top-level `type`:

| `type` | Payload | What to do with it |
|---|---|---|
| `thread.started` | `thread_id` | Save it. This is the Cloud thread UUID you resume later. |
| `turn.started` | (empty) | Mark the start. |
| `item.started` / `item.updated` / `item.completed` | `item` with `id`, `type` and type-specific fields | Progress and results. |
| `turn.completed` | `usage` | Success. Token counts are here. |
| `turn.failed` | `error.message` | The turn failed. |
| `error` | `message` | A stream-level error. |

`usage` carries `input_tokens`, `cached_input_tokens`, `cache_write_input_tokens`, `output_tokens` and `reasoning_output_tokens`.

Item `type` values are snake_case: `agent_message` (with `text` and an optional `phase`), `reasoning`, `command_execution` (`command`, `aggregated_output`, `exit_code`, `status`), `file_change` (`changes` as a list of `path` and `kind`, plus `status`), `mcp_tool_call`, `web_search`, `todo_list`, `collab_tool_call`, and `error`. The format has grown since 0.175.0. In [0.176.0](https://github.com/openai/codex/releases/tag/rust-v0.176.0), `--json` started reporting message phases and subagent creation. [0.178.0](https://github.com/openai/codex/releases/tag/rust-v0.178.0) added `tool_call`, `function_call_output`, `hook_prompt` and `sub_agent_activity` items, and labels warnings so scripts can tell them apart from errors: an `error` item with `"severity": "warning"` is not fatal.

The practical rule: switch on the event `type`, ignore item types you don't recognize, and never treat an `error` item as a failure unless `severity` is missing.

A Cloud stream for one turn has this shape (illustrative, using the field names from `exec_events.rs` at rust-v0.179.0, not captured output):

```json
{"type":"thread.started","thread_id":"6f1c2a4e-9b7d-4c1e-8f2a-3d5b7c9e1f20"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"item_0","type":"reasoning","text":"Reading tests/api ..."}}
{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"npm test -- tests/api","aggregated_output":"","exit_code":null,"status":"in_progress"}}
{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"npm test -- tests/api","aggregated_output":"...","exit_code":1,"status":"failed"}}
{"type":"item.completed","item":{"id":"item_2","type":"file_change","changes":[{"path":"tests/api/setup.ts","kind":"update"}],"status":"completed"}}
{"type":"item.completed","item":{"id":"item_3","type":"agent_message","text":"The fixture never closes the pool ..."}}
{"type":"turn.completed","usage":{"input_tokens":48211,"cached_input_tokens":30976,"cache_write_input_tokens":0,"output_tokens":2140,"reasoning_output_tokens":1312}}
```

Cloud runs have one extra behavior: if the stream drops items, the CLI recovers the completed reply from Cloud history. It emits the recovered final message as an `item.completed` without repeating an answer it already streamed. If recovery fails on a completed turn, the run stops with "Could not recover the Cloud reply" and exits 1. You don't need to deduplicate messages yourself.

## Parsing it: jq for one-liners, Python for the summary

For the thread ID and the final answer, `jq` is enough:

```bash
# jq 1.7
THREAD_ID=$(jq -r 'select(.type=="thread.started") | .thread_id' events.jsonl)
FINAL=$(jq -rs 'map(select(.type=="item.completed" and .item.type=="agent_message"))
               | last | .item.text // empty' events.jsonl)
jq -e -s 'any(.type=="turn.completed")' events.jsonl >/dev/null || echo "turn did not complete"
```

For a step summary that lists commands, touched files and token usage, a short stdlib script is easier to maintain than a pile of `jq`:

```python
#!/usr/bin/env python3
# scripts/codex_summary.py -- Python 3.10+, Codex CLI 0.179.0 --json events
import json, sys

thread_id, final, usage, failure = None, None, None, None
commands, files, warnings = [], set(), []

with open(sys.argv[1], encoding="utf-8") as f:
    for line in f:
        line = line.strip()
        if not line.startswith("{"):
            continue                      # tolerate stray non-JSON lines
        ev = json.loads(line)
        t = ev.get("type")
        if t == "thread.started":
            thread_id = ev["thread_id"]
        elif t == "item.completed":
            item = ev["item"]
            kind = item.get("type")
            if kind == "agent_message":
                final = item["text"]      # keep the last one
            elif kind == "command_execution":
                commands.append((item["command"], item.get("exit_code")))
            elif kind == "file_change":
                files.update(c["path"] for c in item.get("changes", []))
            elif kind == "error":
                if item.get("severity") == "warning":
                    warnings.append(item["message"])
                else:
                    failure = item["message"]
            # unknown item types: ignore, the schema grows between releases
        elif t == "turn.completed":
            usage = ev["usage"]
        elif t in ("turn.failed", "error"):
            failure = ev.get("error", ev).get("message")

print(f"### Codex Cloud thread `{thread_id}`\n")
if failure:
    print(f"**Failed:** {failure}\n")
for cmd, code in commands:
    print(f"- `{cmd}` exited {code}")
if files:
    print("\n**Files changed in the Cloud container:** " + ", ".join(sorted(files)))
for w in warnings:
    print(f"\n> warning: {w}")
if usage:
    print(f"\nTokens: {usage['input_tokens']} in "
          f"({usage['cached_input_tokens']} cached), {usage['output_tokens']} out")
if final:
    print("\n---\n" + final)
sys.exit(1 if failure or not usage else 0)
```

Note what `file_change` gives you: paths and a `kind`, not the patch. That is the gap left by `codex apply`. The changes live in the Cloud thread, and the CLI has no command to download them. If the job needs to land code, the workable options are to review the thread in Codex and ship the change from there, or to run the code-writing part with local `codex exec` on the runner. The latter is covered in [running Codex CLI against Vertex AI](/2026/11/how-to-run-codex-cli-against-google-cloud-vertex-ai/) and [the untrusted-directory pitfall for `codex exec`](/2026/12/fix-codex-exec-ignores-project-config-and-mcp-servers-in-an-untrusted-directory/).

## Resuming a Cloud thread in a later job

The `thread_id` from `thread.started` is the Cloud thread UUID. A follow-up job can continue the conversation:

```bash
# Codex CLI 0.179.0
codex exec --cloud --json resume "$THREAD_ID" \
  "The fix works locally. Now add a regression test for the pool leak." \
  | tee events-2.jsonl
```

The resume rules for Cloud are stricter than for local threads, and each one is a hard error:

- `--last` and `--all` are rejected. Cloud resume requires an explicit UUID ("remote resume requires a thread UUID").
- `--env`, `--model` and `-c model=...` are rejected on resume with "Cloud resume uses the thread's saved environment and model". The model is fixed when the thread is created.
- `codex exec fork` and `codex exec review` are not supported with `--cloud` at all.
- If someone else already has a turn running on that thread (another client, or the web UI), the CLI stops with "remote thread already has an active turn" rather than queueing behind it.

Because `--cloud` is a global flag on `exec`, `codex exec --cloud resume <uuid>` and `codex exec resume --cloud <uuid>` both parse.

## Exits that are not ordinary failures

The validation in [`cloud_options.rs`](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/utils/cli/src/cloud_options.rs) and `exec/src/remote.rs` rejects anything the Cloud backend can't enforce. That matters if you share one wrapper script between local and Cloud runs. `--sandbox`, `--dangerously-bypass-approvals-and-sandbox`, `--add-dir`, `--oss`, profiles, `--worktree`, `--trust`, `--ephemeral`, `--ignore-rules`, `--output-schema` and `--remote` all fail with `--cloud`. `-c` overrides are limited to `model`, a few login keys and `tui.*`. Reasoning effort isn't forwarded on Cloud runs. Image attachments with `-i` work, capped at 4 MiB in total.

At runtime, three situations end the run with exit status 1 and a specific message. Your pipeline should treat each one differently:

**The thread is waiting for a human.** If the Cloud thread hits an approval or asks for input, `exec` does not wait. It prints "Cloud thread `<id>` is waiting for approval or user input. Open it in an interactive client to continue." and exits. The thread is still alive. Retrying the job submits a new turn and doesn't fix it. Post the thread ID somewhere a person will see it, then resume after they answer. The same design question comes up with Claude Code, covered in [keeping headless Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/).

**Submission failed partway.** If the turn request fails after the thread was created, the error says "Check Cloud thread `<id>` (message `<id>`) before retrying submission". The CLI attaches a client message ID to every Cloud turn because the prompt may have been accepted even though the response was lost. A blind retry can run the same task twice, so check the thread first.

**The job was interrupted.** On Ctrl+C or SIGINT, the CLI marks the output as truncated, exits 1, and does not write the last-message file. A cancelled CI job therefore never leaves a half answer in `final.md` that looks like success.

## How this compares to the other background-agent APIs

`codex exec --cloud` sits in the same slot as triggering the [GitHub Copilot coding agent from the REST API](/2026/06/trigger-github-copilot-coding-agent-task-from-rest-api/) or starting a Cursor Cloud Agent. A CI job hands off a task, and the work runs on the vendor's infrastructure. The differences are in the plumbing. Copilot and Cursor authenticate with a token and report results as a pull request. Codex Cloud authenticates with a ChatGPT session file and reports results as a typed event stream that you parse yourself, which is more work to set up and much easier to feed into a step summary or a bot comment. If you are choosing between the hosted options rather than wiring one up, [Cursor Cloud Agents vs the Copilot coding agent](/2026/07/cursor-cloud-agents-vs-github-copilot-coding-agent-for-background-prs/) covers the PR-centric side of that comparison.

Pin the CLI version in CI. The JSONL format gained new event data in two of the four releases since `--cloud` arrived (0.176.0 and 0.178.0), and the release notes, not the docs, are where those changes show up first.

## Sources

- [Codex CLI 0.175.0 release notes](https://github.com/openai/codex/releases/tag/rust-v0.175.0) and [PR #65586, "Support non-interactive Cloud runs in `codex exec`"](https://github.com/openai/codex/pull/65586)
- [Codex CLI 0.176.0](https://github.com/openai/codex/releases/tag/rust-v0.176.0), [0.178.0](https://github.com/openai/codex/releases/tag/rust-v0.178.0) and [0.179.0](https://github.com/openai/codex/releases/tag/rust-v0.179.0) release notes
- [`exec_events.rs` at rust-v0.179.0](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/exec/src/exec_events.rs) (JSONL schema)
- [`cloud_options.rs`](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/utils/cli/src/cloud_options.rs), [`remote.rs`](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/exec/src/remote.rs) and [`cloud_project.rs`](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/app-server-client/src/cloud_backend/cloud_project.rs) (flag validation and project inference)
- [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [authentication](https://learn.chatgpt.com/docs/auth) and [CI/CD auth](https://learn.chatgpt.com/codex/auth/ci-cd-auth) docs
