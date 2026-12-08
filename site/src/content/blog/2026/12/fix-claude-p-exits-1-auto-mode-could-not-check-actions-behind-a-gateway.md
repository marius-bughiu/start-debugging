---
title: "Fix: claude -p Exits 1 With \"Auto mode could not check some actions Claude tried\" Behind an LLM Gateway"
description: "Since Claude Code 2.1.337, claude -p exits 1 when auto mode's server-side safety check can't run. Fix the gateway pass-through, drop CLAUDE_CODE_AUTO_MODE_SERVER=0, or pick another mode."
pubDate: 2026-12-08
template: "error-page"
tags:
  - "claude-code"
  - "ai-agents"
  - "llm"
  - "errors"
  - "auto-mode"
  - "llm-gateway"
---

**Short answer:** since Claude Code v2.1.337 (released 2026-12-04), a `claude -p` run in auto mode ends with `is_error: true` and exit code 1 when auto mode could not check an action, so the action never ran. Behind an LLM gateway the usual cause is that the gateway drops auto mode's server-side safety check (the `dangerous-tool-use-2026-09-03` beta header, the `safeguards` request field, or the `safeguard_results` response field), or that `CLAUDE_CODE_AUTO_MODE_SERVER=0` or `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` switched the check off. Fix the gateway so it forwards those unchanged, remove the variable, then start a new session. If the job cannot use auto mode, run it in `dontAsk` with explicit allow rules. `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1` only restores the old exit code. The skipped actions still don't run. The strings and behaviour below were checked against the Claude Code 2.1.337 `darwin-arm64` binary and the official docs on 2026-12-08.

## The error in context

A scheduled job that used to exit 0 now fails. With `--output-format text` or `json`, stderr shows one of these two lines:

```text
Error: Auto mode could not check some actions Claude tried, so they did not run: Bash (3 calls), Edit. To run them, try again or use another permission mode. [auto_mode_unchecked]
```

```text
Error: auto mode could not check some actions Claude tried, so they did not run. To run them, use another permission mode. Exiting with code 1.
```

The first comes from the result message: Claude Code adds that text to the result's `errors` array and flips `is_error` to `true`. It lists each tool that was refused and counts repeated calls. When the cause is that the session has no check at all (reason `no_check_in_session`), the "try again or" part is left out, because retrying won't help. The second line is printed when the run's last actions were refused this way in a row but the result itself was not marked.

In the JSON result, the refused calls sit in `permission_denials`, and each one carries an `auto_mode_unchecked` field. That field marks a call that was refused because it had no verdict, not because the classifier blocked it.

```json
{
  "type": "result",
  "subtype": "success",
  "is_error": true,
  "errors": [
    "Auto mode could not check some actions Claude tried, so they did not run: Bash. To run them, use another permission mode. [auto_mode_unchecked]"
  ],
  "permission_denials": [
    { "tool_name": "Bash", "tool_use_id": "toolu_...", "tool_input": { "command": "npm test" }, "auto_mode_unchecked": "no_check_in_session" }
  ]
}
```

The interactive version of the same problem is a session notice. It can say "Auto mode's safety check runs on the server, and it isn't running for this session," or "Its safety check runs on the server, and CLAUDE_CODE_AUTO_MODE_SERVER turns that check off here. Claude Code no longer has a check of its own to use instead."

## Why auto mode refuses instead of running the action

Auto mode never runs an action without a verdict. A verdict can come from two places. One is the **server-side review**: Claude Code sends the `dangerous-tool-use-2026-09-03` value in `anthropic-beta`, adds a `safeguards` field to the normal model request, and reads the verdict back from `safeguard_results`. The other is the older **client-side classifier**, a separate model request that Claude Code makes itself and that counts against your token usage.

The [auto mode classifier billing page](https://code.claude.com/docs/en/auto-mode-classifier-billing) explains that the classifier is moving to the server. The client-side fallback is being retired. For an organization where the API no longer accepts fallback requests, it answers with a `400` whose `error.details.error_code` is `auto_mode_gateway_check_retired`. The [2.1.339 changelog entry](https://code.claude.com/docs/en/changelog) (2026-12-07) adds a warning that the built-in check is ending for sessions that don't get the server-side review. So a gateway that used to "work" only because of the fallback stops working once the fallback is gone.

When neither verdict source is available, a `claude -p` run has nobody to ask. The action is denied and Claude keeps going. Before 2.1.337 the run then ended with `subtype: "success"`, `is_error: false` and exit code 0, even though the commands it was supposed to run never ran. The 2.1.337 changelog says it directly: "Changed `claude -p` and SDK runs to end with `is_error: true` and exit 1 when auto mode could not check an action; set `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1` to opt out". The exit code is honest now. The problem was there before.

In order of how often they appear behind a gateway, these are the ways the check disappears:

1. **The gateway drops the pair or the results.** Some gateways allowlist `anthropic-beta` values, rebuild the request body from a fixed schema, or turn Anthropic responses into their own format. Any of these strips `safeguards` or `safeguard_results`. The [gateway protocol page](https://code.claude.com/docs/en/llm-gateway-protocol) also names rewritten tool-use IDs as a cause.
2. **The gateway returns `400` for the field.** Pydantic-style validation answers `safeguards: Extra inputs are not permitted`. Claude Code then stops sending the pair until it restarts, and falls back to the client classifier if one is still allowed.
3. **`CLAUDE_CODE_AUTO_MODE_SERVER=0`** is set in the shell, in a settings `env` block, or in managed settings. It was a common workaround for the billing notice in October. Once the fallback is retired, nothing is left to check actions.
4. **`CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`** with `CLAUDE_CODE_AUTO_MODE_SERVER` unset. That also turns server review off, as the [env vars reference](https://code.claude.com/docs/en/env-vars) and the billing page both say.
5. **Feature-flag fetching is off** (on v2.1.319 or later) for a session on `ANTHROPIC_BASE_URL`. The gateway protocol page warns that this setup "can have no fallback".
6. **A Bedrock Converse route.** LiteLLM's write-up notes that Converse strips `safeguards`, so the check never reaches the model. InvokeModel and Mantle deployments keep it.

## Minimal repro

```bash
# Claude Code 2.1.337, any gateway that strips the safeguards field
export ANTHROPIC_BASE_URL="https://llm-gateway.internal.example.com"
export ANTHROPIC_AUTH_TOKEN="$GATEWAY_TOKEN"

claude -p "Run the unit tests and summarise failures" \
  --permission-mode auto \
  --permission-prompts none \
  --output-format json > result.json
echo "exit=$?"            # exit=1
jq '.is_error, .errors, [.permission_denials[] | select(.auto_mode_unchecked)]' result.json
```

The same thing happens with no gateway at all if you export `CLAUDE_CODE_AUTO_MODE_SERVER=0` in a session whose fallback is retired.

## Fix 1: let the safety check through the gateway

This is the real fix. Everything else is a workaround. The [gateway protocol page](https://code.claude.com/docs/en/llm-gateway-protocol) asks the gateway to "Forward the header and the field unchanged" and to "Return responses and streaming events unchanged, including `safeguard_results` and tool-use IDs". If the gateway allowlists beta values by name, add `dangerous-tool-use-2026-09-03` to the list and still forward the body field.

For **LiteLLM**, the native `/v1/messages` route dropped the field until the fix in [LiteLLM's server-side auto mode post](https://docs.litellm.ai/blog/claude-code-server-side-auto-mode). That fix is in v1.104.0 and was backported to v1.99.3, v1.100.2, v1.101.1, v1.102.1 and v1.103.2 (v1.101.0 and v1.103.0 lack the Bedrock InvokeModel and Vertex part). The `/anthropic/v1/messages` pass-through route was never affected. Upgrading needs no config change.

For a **homegrown proxy**, look for three things: a beta-header allowlist, a request model that throws away unknown fields, and response handling that copies only `content` and `usage`. In a FastAPI or Express proxy the safe pattern for an Anthropic-format upstream is to forward the body as raw JSON and stream the upstream bytes back as they arrive:

```python
# Python 3.12, httpx 0.28, FastAPI 0.115 - pass Anthropic requests through untouched
import httpx
from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse

UPSTREAM = "https://api.anthropic.com"
app = FastAPI()
client = httpx.AsyncClient(timeout=None)

@app.post("/v1/messages")
async def messages(req: Request):
    body = await req.body()  # raw bytes: keeps `safeguards` and any future field
    headers = {k: v for k, v in req.headers.items()
               if k.lower().startswith("anthropic-") or k.lower() in ("content-type", "x-api-key")}
    upstream = client.build_request("POST", f"{UPSTREAM}/v1/messages", content=body, headers=headers)
    resp = await client.send(upstream, stream=True)
    return StreamingResponse(resp.aiter_raw(), status_code=resp.status_code,
                             headers={k: v for k, v in resp.headers.items()
                                      if k.lower() in ("content-type", "retry-after", "x-should-retry")
                                      or k.lower().startswith("anthropic-")})
```

You can check a gateway without Claude Code. LiteLLM's post uses a forced tool call. Adapted:

```bash
# curl 8.x against your gateway; expects a safeguard_results entry in the reply
curl -s "$ANTHROPIC_BASE_URL/v1/messages" \
  -H "content-type: application/json" \
  -H "x-api-key: $GATEWAY_TOKEN" \
  -H "anthropic-version: 2023-06-01" \
  -H "anthropic-beta: dangerous-tool-use-2026-09-03" \
  -d '{
    "model": "claude-sonnet-4-6",
    "max_tokens": 256,
    "tools": [{"name": "Bash", "description": "Run a shell command",
               "input_schema": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]}}],
    "tool_choice": {"type": "tool", "name": "Bash"},
    "safeguards": [{"type": "dangerous_tool_use", "classifier_context": {"v": 1, "permission_mode": "auto"}}],
    "messages": [{"role": "user", "content": "List the files in the current directory."}]
  }' | jq '.safeguard_results'
```

A working path returns an entry with `"outcome": "not_flagged"`. A `null` means the field was dropped on the way out or the way back, and a `400` naming `safeguards` means the gateway is rejecting it.

After fixing the gateway, **restart Claude Code**. Once a session sees a `400` for the pair, it stops sending it until the process restarts. The billing page notes that `/clear` "isn't enough". In an interactive session, `/status` should then show **Auto mode server** as `Enabled` after the first reply (before any reply, it can show `Enabled` on any proxy). For a headless check, run with `--debug-file classifier-debug.log` and look for the `[server-classifier]` lines. Claude Code logs there when a request was refused and whether it gave up on the pair.

## Fix 2: remove the variables that turn the check off

Search everywhere Claude Code reads environment: the shell profile, the CI job's `env`, `~/.claude/settings.json`, project `.claude/settings.json`, and managed settings.

```bash
# Claude Code 2.1.337 - find who turns the server check off
env | grep -E 'CLAUDE_CODE_(AUTO_MODE_SERVER|DISABLE_EXPERIMENTAL_BETAS)'
grep -rnE 'AUTO_MODE_SERVER|DISABLE_EXPERIMENTAL_BETAS' ~/.claude/settings.json .claude/ 2>/dev/null
```

- `CLAUDE_CODE_AUTO_MODE_SERVER=0` silenced the October billing notice. The billing page calls it "a temporary setting" that "may be removed in a later release". Remove it, or set it to `1`. The 2.1.337 notice gives the same advice: "set CLAUDE_CODE_AUTO_MODE_SERVER to 1 or remove it, in your shell or in the settings file that sets it, then start a new session." If managed settings set it, only an admin can change it.
- `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` is usually there because a gateway once rejected an `anthropic-beta` value with `Unexpected value(s)`. If the gateway still needs it, keep it and set `CLAUDE_CODE_AUTO_MODE_SERVER=1` next to it, so the server review is still requested. If the gateway then rejects the review pair, you are back at Fix 1.

## Fix 3: run the job in a mode that doesn't need the classifier

Some jobs can't wait for a gateway team. A scheduled job that only needs a known set of commands doesn't need a classifier. Give it explicit rules and the `dontAsk` mode, which denies anything not allowed and never asks a classifier:

```bash
# Claude Code 2.1.337 - deterministic permissions, no auto mode
claude -p "Run the unit tests and summarise failures" \
  --permission-mode dontAsk \
  --allowedTools "Read" "Grep" "Glob" "Bash(npm test:*)" "Bash(npx vitest run:*)" \
  --output-format json
```

This is more predictable than auto mode in CI anyway. The rules are in the job definition and in code review, not in a model's judgment. The tradeoff is upkeep: every new command the agent needs is a denied call until you allow it. Our [comparison of auto mode and manual approval](/2026/08/auto-mode-vs-manual-approval-what-each-permission-mode-allows/) covers what each mode lets through. `acceptEdits` is the other option. It auto-approves file edits in the working directory but still needs rules for Bash.

Since v2.1.302, `claude -p` starts in Manual mode when nothing sets a mode, so this error only shows up in runs that ask for auto mode. That means `--permission-mode auto`, `permissions.defaultMode: "auto"` in user or managed settings, or an SDK `permissionMode` option.

## Fix 4 (last resort): opt out of the exit code

```bash
# Claude Code 2.1.337 - read from the launch environment only, not the settings env block
CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1 claude -p "..." --permission-mode auto
```

This puts back the pre-2.1.337 result: `is_error` stays `false` on a `success` result. Nothing else changes. The refused actions still did not run, and they are still listed in `permission_denials`. The env vars reference also says that "with text or JSON output, `claude -p` can still exit with code 1 if auto mode's safety check doesn't run for the session". That is the second, "Exiting with code 1." message above, and this variable doesn't turn it off. Use the opt-out only when your wrapper inspects `permission_denials` itself and decides what counts as failure:

```bash
# bash + jq 1.7 - fail the job only if a required command was skipped
out=$(CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1 claude -p "$PROMPT" --permission-mode auto --output-format json)
skipped=$(jq '[.permission_denials[] | select(.auto_mode_unchecked != null)] | length' <<<"$out")
if [ "$skipped" -gt 0 ]; then
  echo "auto mode skipped $skipped unchecked action(s):" >&2
  jq -r '.permission_denials[] | select(.auto_mode_unchecked != null) | "\(.tool_name): \(.tool_input | tostring)"' <<<"$out" >&2
  exit 1
fi
```

## Lookalikes that land here

- **`Bash blocked by auto mode` with a category such as `[Data Exfiltration]`.** The classifier ran and said no. That is a policy verdict, not a missing check, so this page doesn't apply. Adjust `autoMode.environment` or `autoMode.allow` in user or managed settings (project settings are ignored for these keys).
- **`Not run · auto mode's check had no usable answer`.** The check ran, but the reply was cut short or unreadable. This is often a gateway that buffers or truncates streaming responses. Claude Code can stop the turn after ten such replies in a row.
- **Runs that hang instead of exiting.** That is a permission prompt with nobody to answer it. Use `--permission-prompts none` or `permissions.denyInsteadOfPrompting`, as covered in [keeping unattended Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/).
- **`API Error: Repeated 529 Overloaded errors`** is capacity, not permissions. See the [529 fix for long headless runs](/2026/10/fix-claude-code-repeated-529-overloaded-errors-in-a-headless-run/).

## Related

- [Migrate a Claude Code setup to Manual permission mode without breaking headless runs](/2026/08/migrate-to-manual-permission-mode-without-breaking-headless-runs/) covers the v2.1.302 default change that decides whether `claude -p` is in auto mode at all.
- [Auto mode vs manual approval in Claude Code](/2026/08/auto-mode-vs-manual-approval-what-each-permission-mode-allows/) explains the classifier's rule order and what `dontAsk` does instead.
- [How to keep unattended Claude Code runs from stalling on permission prompts](/2026/11/how-to-keep-headless-claude-code-runs-from-stalling-on-permission-prompts/) pairs with this page: one fixes the hang, this one fixes the exit 1.
- [Fix a self-paced Claude Code /loop that stops after one turn](/2026/12/fix-self-paced-claude-code-loop-stops-after-one-turn/) covers another recent behaviour change that breaks scheduled runs.

## Sources

- [Claude Code changelog](https://code.claude.com/docs/en/changelog): 2.1.337 (2026-12-04) exit-code change and gateway error wording, 2.1.339 (2026-12-07) warning that the built-in check is ending.
- [Environment variables reference](https://code.claude.com/docs/en/env-vars): `CLAUDE_CODE_AUTO_MODE_SERVER`, `CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR`, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`.
- [LLM gateway protocol](https://code.claude.com/docs/en/llm-gateway-protocol): the `dangerous-tool-use-2026-09-03` / `safeguards` / `safeguard_results` contract and `auto_mode_gateway_check_retired`.
- [Auto mode classifier billing](https://code.claude.com/docs/en/auto-mode-classifier-billing) and [permission modes](https://code.claude.com/docs/en/permission-modes).
- [Run Claude Code programmatically (headless)](https://code.claude.com/docs/en/headless): `--permission-mode`, `--permission-prompts none`, `permission_denials`.
- [LiteLLM: Claude Code server-side auto mode](https://docs.litellm.ai/blog/claude-code-server-side-auto-mode): fixed versions, the Converse caveat, and the curl check.
