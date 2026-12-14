---
title: "How to Add Dynamic Per-Request HTTP Headers to Claude Code Model Calls with customHeadersHelper"
description: "Claude Code 2.1.341 added customHeadersHelper, a settings key that runs your command and adds the JSON headers it prints to every model request. The output contract, the forbidden header names, when it reruns (TTL, expiring JWTs, 401/403), why it only works from user or managed settings, and how it differs from apiKeyHelper and ANTHROPIC_CUSTOM_HEADERS."
pubDate: 2026-12-14
template: "how-to"
tags:
  - "claude-code"
  - "llm"
  - "ai-agents"
  - "llm-gateway"
  - "authentication"
---

**Short answer:** set `"customHeadersHelper"` in your user settings (`~/.claude/settings.json`) or in managed settings to a command that prints a JSON object of string values, such as `{"X-Gateway-Token": "eyJ..."}`. Claude Code adds those headers to every model request. It caches them and reruns the command when they are more than five minutes old (`CLAUDE_CODE_CUSTOM_HEADERS_HELPER_TTL_MS` changes that), when a JWT in them is about to expire, or after a `401`/`403`. The command must exit 0 within 30 seconds and must not set `Authorization`, `Host`, `x-api-key`, `If-*` or `anthropic-*` headers. Those headers belong to `apiKeyHelper`. The key was added in Claude Code v2.1.341 (published to npm on 2026-12-09). Everything below follows the [settings reference](https://code.claude.com/docs/en/settings-reference#customheadershelper) as of v2.1.346, the latest release on 2026-12-14.

## Why a static header and apiKeyHelper were not enough

Before 2.1.341, Claude Code had two ways to put something extra on a model request. Neither covered a common gateway setup.

[`ANTHROPIC_CUSTOM_HEADERS`](https://code.claude.com/docs/en/env-vars) (v2.1.227 and later) takes `Name: Value` pairs separated by newlines. Its value is fixed when the process starts. That works for a routing hint like `X-Team: platform`. It fails for a token that expires in 15 minutes, because a long interactive session outlives it, and so does an overnight `claude -p` loop.

[`apiKeyHelper`](https://code.claude.com/docs/en/settings-reference#apikeyhelper) is dynamic, cached and refreshed. But it produces one thing: the credential. Claude Code sends that output as both `X-Api-Key` and `Authorization: Bearer`. If your gateway wants its own API key in `Authorization` plus a second short-lived token in `X-Workspace-Token`, `apiKeyHelper` has nowhere to put the second value.

That two-credential shape is common. Some corporate LLM proxies take a static service key and a per-user identity assertion minted by an internal STS. Some API gateways want a signed request-context header next to the upstream key. In a multi-tenant setup the gateway key may identify the tool while a separate token identifies the person. The [changelog entry for 2.1.341](https://code.claude.com/docs/en/changelog) describes the target exactly: a command that adds HTTP headers to model requests "for gateways that need a short-lived token".

Here is how the three mechanisms compare:

| | `ANTHROPIC_CUSTOM_HEADERS` | `apiKeyHelper` | `customHeadersHelper` |
|---|---|---|---|
| Value | Static string | Command output | Command output |
| Format | `Name: Value` lines | Raw credential, nothing else | JSON object of strings |
| Headers it sets | Any | `Authorization` and `X-Api-Key` | Any except `Authorization`, `Host`, `x-api-key`, `If-*`, `anthropic-*` |
| Refresh | Never | 5 min TTL, 401/403, expired JWT | 5 min TTL, 401/403, JWT expiring within 30 s |
| Settings scopes | Env or any settings file | Any file | User or managed only |
| Minimum version | 2.1.227 | Older | 2.1.341 |

The `customHeadersHelper` block list matches the `apiKeyHelper` job almost exactly. The two helpers are designed to run side by side: one owns authentication, the other owns everything else.

## The output contract your command has to meet

The settings reference states the rules in a few sentences. Spelled out:

1. **Print one JSON object whose values are all strings.** `{"X-Gateway-Token": "abc", "X-Workspace": "acme"}` is valid. A number (`{"X-Retry": 1}`), a nested object, or a log line before the JSON is not. Write diagnostics to stderr.
2. **Exit 0.** A nonzero exit counts as a failure.
3. **Finish in under 30 seconds.** If your token endpoint is slow, that limit matters more than you expect, because the first run happens before the first request of the session.
4. **Do not set reserved headers.** `Authorization`, `Host`, `x-api-key`, any `If-*` header and any `anthropic-*` header make the command fail. You cannot use this helper to override `anthropic-beta` or `anthropic-version`.
5. **The value is a string:** an absolute path to an executable or a shell command line. Unlike the `apiKeyHelper` entry, the `customHeadersHelper` entry does not name the shell. An absolute path to a script with a shebang works the same everywhere, so prefer that.

A minimal helper that trades a client credential for a short-lived token looks like this:

```sh
#!/bin/sh
# /usr/local/bin/gateway-headers.sh
# Claude Code 2.1.341+ customHeadersHelper. Prints a JSON object of string headers on stdout.
set -eu

# Client credential lives in the macOS keychain, not in a settings file.
client_secret=$(security find-generic-password -s llm-gateway -a "$USER" -w)

token=$(curl -sf --max-time 10 \
  -d grant_type=client_credentials \
  -d client_id=claude-code \
  --data-urlencode "client_secret=${client_secret}" \
  https://sts.internal.example.com/oauth2/token \
  | jq -r '.access_token')

[ -n "$token" ] && [ "$token" != "null" ] || { echo "no token from STS" >&2; exit 1; }

jq -cn --arg t "$token" --arg ws "${GATEWAY_WORKSPACE:-default}" \
  '{"X-Gateway-Token": $t, "X-Workspace": $ws}'
```

Then wire it up in `~/.claude/settings.json`:

```json
{
  "customHeadersHelper": "/usr/local/bin/gateway-headers.sh",
  "env": {
    "ANTHROPIC_BASE_URL": "https://llm-gateway.internal.example.com"
  }
}
```

Three details in that script do real work. `curl --max-time 10` keeps a hung STS from hitting the 30-second limit, so the helper fails fast with a readable error instead. `jq -cn` builds the JSON, so a token with a quote or backslash in it cannot break the output. And the guard against an empty or `null` token makes the script exit nonzero. That is better than printing `{"X-Gateway-Token": "null"}`, which the gateway would reject with a `401` that is harder to trace.

If the gateway also needs its own key in `Authorization`, add `apiKeyHelper` next to it. The two run independently, and each has its own cache:

```json
{
  "apiKeyHelper": "/usr/local/bin/gateway-api-key.sh",
  "customHeadersHelper": "/usr/local/bin/gateway-headers.sh",
  "env": {
    "ANTHROPIC_BASE_URL": "https://llm-gateway.internal.example.com"
  }
}
```

## Check the helper before Claude Code runs it

When the helper fails on its first run, requests go out without its headers. You see the gateway's `401` and an error in `/status`. It is faster to check the contract from a shell first. This script tests the documented rules: exit code, the 30-second limit, a JSON object of strings, and no reserved names.

```sh
#!/bin/sh
# check-headers-helper.sh: validate a customHeadersHelper command (Claude Code 2.1.341+ contract).
# Usage: ./check-headers-helper.sh /usr/local/bin/gateway-headers.sh
cmd="$1"
start=$(date +%s)
out=$(sh -c "$cmd") || { echo "FAIL: exit code $?"; exit 1; }
elapsed=$(( $(date +%s) - start ))
[ "$elapsed" -lt 30 ] || { echo "FAIL: took ${elapsed}s (limit 30s)"; exit 1; }
printf '%s' "$out" | jq -e 'type == "object" and all(.[]; type == "string")' >/dev/null 2>&1 \
  || { echo "FAIL: stdout is not a JSON object of string values"; exit 1; }
bad=$(printf '%s' "$out" | jq -r 'keys[] | ascii_downcase
  | select(. == "authorization" or . == "host" or . == "x-api-key"
           or startswith("if-") or startswith("anthropic-"))')
[ -z "$bad" ] || { echo "FAIL: reserved header(s): $bad"; exit 1; }
echo "OK in ${elapsed}s: $(printf '%s' "$out" | jq -c 'keys')"
```

This checker was run on macOS 27.0.1 with jq 1.7.1 against four small helpers. A helper printing two string headers passed. A helper that set `Authorization` failed with `reserved header(s): authorization`. Two more failed with "not a JSON object of string values": one printed `starting` before the JSON, the other printed a number as a value. These runs test the checker against the documented contract. They do not test Claude Code's own validation, which may differ in details such as how it compares header names.

## Where the key is allowed to live

`customHeadersHelper` has the [`User or managed`](https://code.claude.com/docs/en/settings) scope. Claude Code reads it from `~/.claude/settings.json` and from managed settings (the managed settings file, MDM policy or server-managed settings). It ignores the key in a repository's `.claude/settings.json`, and the reference does not list `.claude/settings.local.json` either. That is on purpose. A key that runs a command and attaches its output to traffic sent to a URL is a natural place to plant exfiltration. A cloned repo should not be able to set it.

`apiKeyHelper` is different. It can come from any file, and it waits for the workspace trust prompt when it comes from project or local settings. If your team keeps the gateway config in the repo, the auth half can travel with it. The header half has to be set on each machine or pushed by an administrator.

There are three precedence rules to know:

- **Managed `ANTHROPIC_CUSTOM_HEADERS` beats a user helper.** If managed settings set `ANTHROPIC_CUSTOM_HEADERS`, Claude Code ignores `customHeadersHelper` outside managed settings. A user who tries to add a helper on a managed machine sees nothing happen. That is policy, not a bug.
- **A helper next to `forceLoginGatewayUrl` beats server-managed settings.** A command set in the same managed settings file or MDM policy as `forceLoginGatewayUrl` takes precedence over server-managed settings.
- **Desktop-provisioned sessions ignore it.** Sessions that get their provider from Claude Desktop's configuration or the Enterprise Admin Console ignore the key completely.

## When the command reruns

Claude Code caches the helper's output. It reruns the command before a request in three cases:

1. **The headers are older than the TTL.** That is five minutes by default. Set `CLAUDE_CODE_CUSTOM_HEADERS_HELPER_TTL_MS` (also added in 2.1.341) to change it. This is separate from `CLAUDE_CODE_API_KEY_HELPER_TTL_MS`, so each helper refreshes on its own schedule.
2. **A JWT in the headers is about to expire.** If a header value is a JWT that expires within 30 seconds, Claude Code refreshes it, as long as the token had more than 30 seconds left when the command printed it. That condition matters. A helper that returns a token with 10 seconds of life does not trigger a refresh loop on every request. The token simply goes out as it is.
3. **A request fails with `401` or `403`.** Claude Code reruns the command. If the new headers differ from the old ones, it resends the request once. If they are identical, there is no retry, and the error surfaces.

The JWT rule means you rarely need to tune the TTL for JWT-based gateways. Expiry already triggers a refresh. Lower the TTL when the token is opaque (not a JWT) and lives less than five minutes. Raise it when the STS is rate-limited and tokens last an hour:

```sh
# Opaque 2-minute tokens: refresh every 90 seconds. Claude Code 2.1.341+
export CLAUDE_CODE_CUSTOM_HEADERS_HELPER_TTL_MS=90000
```

The variable can also go in the `env` block of the same settings file.

## What happens when the helper fails

A failure means a nonzero exit, more than 30 seconds, invalid output, or a reserved header. What happens next depends on why the command was running:

| Why it ran | What requests do |
|---|---|
| Routine rerun after the TTL | Keep the previous headers |
| First run of the session | Go out **without** the helper's headers; `/status` shows the error |
| Rerun for an expiring JWT, `401` or `403` | Go out **without** the helper's headers; `/status` shows the error |

The first row is the forgiving one. A blip in your STS during a routine refresh does not break the session, because the cached token is still good. The other two rows are strict, because the cached headers are known to be stale or rejected. When a session suddenly gets `401`s from the gateway, check `/status` before you debug the gateway.

## Gotchas

**The headers go to every model request, not only gateway ones.** The reference says Claude Code adds them to model requests "including ones that don't go to your gateway". Configurations that send some model traffic straight to Anthropic or to a cloud provider still carry your token. Do not put anything in these headers that only the gateway should see. If your token is sensitive, the gateway should be the only model endpoint in the config.

**Other traffic does not carry them.** MCP requests, WebFetch, plugin marketplace fetches and telemetry are excluded. If your MCP servers sit behind the same gateway and need the same token, this helper will not supply it. MCP auth is configured separately; the [gateway headers post](/2026/08/route-mcp-traffic-through-a-gateway-with-mcp-method-and-mcp-name-headers/) covers routing MCP traffic. The one extension: when the key comes from managed settings or MDM, the headers also go on Claude apps gateway requests such as sign-in.

**Redirects are not followed.** A request that carries the helper's headers does not follow a `3xx`. This keeps the token from leaking to whatever host the redirect names. It also means a gateway that redirects (for example from `http` to `https`, or to a regional host) breaks. Point `ANTHROPIC_BASE_URL` at the final URL.

**Header names are case-insensitive in HTTP.** The checker above lowercases names before comparing, because `X-API-Key` is the same header as `x-api-key` on the wire. Assume Claude Code rejects every spelling.

**Keep secrets out of the settings file.** The helper exists so that the long-lived secret stays somewhere better than JSON on disk. Read it from the OS keychain, `pass`, 1Password's `op read`, or a cloud secret manager inside the script. The settings file then holds only a path. The same pattern for other keys is covered in [keeping secrets out of Claude Code settings files](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/).

**Bedrock and Vertex strip `Authorization`, not your custom headers.** Without the `CLAUDE_CODE_SKIP_*_AUTH` variables, Claude Code removes any `Authorization` header from `apiKeyHelper`, `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_CUSTOM_HEADERS` on Bedrock and Vertex paths, as the [gateway connection guide](https://code.claude.com/docs/en/llm-gateway-connect) explains. `customHeadersHelper` cannot set `Authorization` anyway, so its headers are not affected by that stripping.

**Version check first.** On a Claude Code older than 2.1.341 the key is unknown and nothing runs. Check with `claude --version` before you blame the script.

## Related

- [Keeping API keys out of an agent's context with a credential gateway](/2026/09/keep-api-keys-out-of-agent-context-with-a-credential-gateway/) explains the gateway pattern that this helper feeds.
- [Fixing `claude -p` exiting 1 when auto mode cannot check actions behind a gateway](/2026/12/fix-claude-p-exits-1-auto-mode-could-not-check-actions-behind-a-gateway/) covers another way gateway setups fail in headless runs.
- [Keeping secrets out of Claude Code's settings files](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/) shows where the long-lived credential behind the helper should live.
- [Routing MCP traffic through a gateway with `Mcp-Method` and `Mcp-Name` headers](/2026/08/route-mcp-traffic-through-a-gateway-with-mcp-method-and-mcp-name-headers/) is the MCP-side counterpart, since MCP requests do not carry these headers.
- [Claude Code 2.1.346 and `sandbox.allowNewRepositories`](/2026/12/claude-code-2-1-346-sandbox-allownewrepositories-git-clone-on-macos/) covers the current release this post was checked against.

## Sources

- [Claude Code settings reference: `customHeadersHelper` and `apiKeyHelper`](https://code.claude.com/docs/en/settings-reference#customheadershelper)
- [Claude Code environment variables: `CLAUDE_CODE_CUSTOM_HEADERS_HELPER_TTL_MS`, `ANTHROPIC_CUSTOM_HEADERS`](https://code.claude.com/docs/en/env-vars)
- [Connecting Claude Code to an LLM gateway](https://code.claude.com/docs/en/llm-gateway-connect)
- [Claude Code settings scopes](https://code.claude.com/docs/en/settings)
- [Claude Code changelog (2.1.341)](https://code.claude.com/docs/en/changelog)
- [`@anthropic-ai/claude-code` on npm (2.1.341 published 2026-12-09)](https://www.npmjs.com/package/@anthropic-ai/claude-code)
