---
title: "Fix: \"Code Mode (experimental) isn't available\" in Claude Code"
description: "Read the reason after the colon, then fix that one blocker: an API key helper, a gateway, an alias model, --restricted or an old version. Exact 2.1.337 reason strings and fixes."
pubDate: 2026-12-09
template: "error-page"
tags:
  - "claude-code"
  - "ai-agents"
  - "errors"
  - "code-mode"
  - "llm-gateway"
---

**Short answer:** the line `Code Mode (experimental) isn't available: <reason>. Starting with the ordinary tools.` means Claude Code read `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` but one start-up check failed, so the session runs with the normal tool set. Only the first failing check is printed. Fix that one (the most common are an `apiKeyHelper` or `ANTHROPIC_AUTH_TOKEN` on a direct Anthropic connection, a gateway `ANTHROPIC_BASE_URL`, a model that is not Opus 5.5 / Sonnet 5.5 or later, or `--restricted`), quit, and start a fresh session. If the reason mentions OpenTelemetry, agent teams, a plugin or a mod, you are on a build older than v2.1.333: update instead of turning those features off. The strings below come from the Claude Code 2.1.337 `darwin-arm64` binary and the [Code Mode docs](https://code.claude.com/docs/en/code-mode), checked on 2026-12-09.

## The error in context

You exported the variable, started `claude`, and instead of the "is on" banner the top of the session shows one of these:

```text
Code Mode (experimental) isn't available: for now it doesn't work with an API key helper, ANTHROPIC_AUTH_TOKEN or custom auth headers on the Anthropic API. Starting with the ordinary tools.

Code Mode (experimental) isn't available: it isn't offered yet through a gateway or proxy, or with Claude for Government. Starting with the ordinary tools.

Code Mode (experimental) isn't available: for now it only works with Opus 5.5, Sonnet 5.5 and later models. Starting with the ordinary tools.
```

The same reason appears in `/status`, prefixed with `off ·`. When it works, the banner reads `Code Mode (experimental) is on · this session can be resumed only with Code Mode on`, and `/status` shows `on (experimental) · CLAUDE_CODE_EXPERIMENTAL_CODE_MODE in user settings` (or `the shell environment`, or `--settings`), which also tells you where the `1` came from.

If you see no Code Mode line at all, this page is the wrong one: that means the variable never reached Claude Code, or a `0` somewhere is overriding it. The setup side, including why the project `.claude/settings.json` cannot switch it on, is covered in [how to turn on Code Mode in Claude Code](/2026/11/how-to-turn-on-code-mode-in-claude-code-and-block-it-org-wide/).

## Why Code Mode refuses to start

Code Mode replaces the model's individual tool calls with scripts that call tools as functions, and it is gated more tightly than an ordinary setting. At launch, Claude Code runs a chain of checks and stops at the first one that fails. In 2.1.337 the chain is, roughly in order:

1. **Build and platform**: native build only (`runtime`), Git for Windows on Windows (`no_bash`).
2. **Where the session runs**: not a cloud, remote or prewarmed session, and not the Desktop app's Code tab or the VS Code panel (`entrypoint`); not a background job, a teammate in a split pane, or a Remote Control session (`unattended`).
3. **Launch options**: `--restricted`, a `--tools` list without `REPL`, `--disallowedTools REPL`, or a `REPL` deny rule (`tools`).
4. **Connection**: no gateway, proxy base URL or Claude for Government (`provider`), and no helper-issued credentials on the Anthropic API (`credentials`).
5. **Organization**: policy readable (`admin_unread`), not disabled by a managed `0` (`admin`), not a HIPAA organization (`compliance`).
6. **Model**: Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.2 or later (`model`).
7. **Server gate**: the account-level switch Anthropic controls (`gate`), plus saving your yes in `~/.claude.json` (`unsaved`).

The practical consequence of the ordering: fixing one reason can surface the next one on the following launch. Someone behind a corporate gateway who also uses an alias model will see the gateway reason first and the model reason only after the gateway is gone. Budget for two or three restarts.

## Minimal repro

The most common trigger is an API key helper. This is a typical user settings file for a team that mints short-lived keys from a vault:

```json
// ~/.claude/settings.json, Claude Code 2.1.337
{
  "apiKeyHelper": "~/bin/get-anthropic-key.sh",
  "env": {
    "CLAUDE_CODE_EXPERIMENTAL_CODE_MODE": "1"
  }
}
```

```bash
# Claude Code 2.1.337, macOS / Linux / WSL
claude
# Code Mode (experimental) isn't available: for now it doesn't work with an API key helper,
# ANTHROPIC_AUTH_TOKEN or custom auth headers on the Anthropic API. Starting with the ordinary tools.
```

Swap the helper for an `ANTHROPIC_BASE_URL` pointing at LiteLLM or another gateway and you get the `provider` reason instead. Start with `--model sonnet` on a cloud provider where `sonnet` still resolves to an older model and you get the `model` reason.

## Fix each reason

Read the text after the colon and jump to the matching row. All fixes take effect only in a new session: Code Mode is decided once at start-up, and an already running session never switches into it.

### "for now it doesn't work with an API key helper, ANTHROPIC_AUTH_TOKEN or custom auth headers on the Anthropic API"

Claude Code cannot tie helper-issued or bearer credentials to the account the Code Mode check runs against, so it refuses. Remove all three sources:

```bash
# Claude Code 2.1.337: find every credential source that blocks Code Mode
grep -n -E '"apiKeyHelper"|ANTHROPIC_AUTH_TOKEN|ANTHROPIC_CUSTOM_HEADERS' \
  ~/.claude/settings.json ~/.claude/settings.local.json .claude/settings*.json 2>/dev/null
env | grep -E '^ANTHROPIC_(AUTH_TOKEN|CUSTOM_HEADERS)='
```

Delete `apiKeyHelper`, unset `ANTHROPIC_AUTH_TOKEN`, and strip any `Authorization` or `X-Api-Key` header from `ANTHROPIC_CUSTOM_HEADERS` (other custom headers are fine). Then sign in with `/login` or set a plain `ANTHROPIC_API_KEY`. If the helper exists because you did not want a key sitting in a settings file, keep the key in your shell's secret store and export it per session; the trade-offs are in [keeping secrets out of Claude Code settings files](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/). If the helper is deployed by your administrator through managed settings, you cannot remove it locally, and Code Mode is off for you until they change it.

### "it isn't offered yet through a gateway or proxy, or with Claude for Government"

Any `ANTHROPIC_BASE_URL` that is not Anthropic's API counts as a gateway. A plain forward proxy does not: `HTTPS_PROXY` and `HTTP_PROXY` can stay.

```bash
# Claude Code 2.1.337: start once without the gateway to confirm it is the only blocker
env -u ANTHROPIC_BASE_URL -u ANTHROPIC_AUTH_TOKEN \
  CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 claude
```

If you signed in through a Claude apps gateway, also delete its entries from user settings and run `/logout`. Note that `/logout` also drops saved MCP server logins and plugin secrets, so you will re-authenticate those. If the gateway is mandatory at your company, there is no workaround: set the variable back to `0` so the line stops appearing. The same gateway also affects auto mode in headless runs, covered in [the `claude -p` exit 1 behind a gateway fix](/2026/12/fix-claude-p-exits-1-auto-mode-could-not-check-actions-behind-a-gateway/).

On a cloud provider (Bedrock, Google Cloud's Agent Platform, Microsoft Foundry) without a gateway, the docs say you need v2.1.331 or later; older builds print `it only works directly with the Anthropic API`. With an Enterprise Admin Console sign-in, run `/status` and look at `API provider`. `Microsoft Foundry` and `Amazon Bedrock (Mantle)` are ruled out entirely for now.

### "for now it only works with Opus 5.5, Sonnet 5.5 and later models"

The check runs against the resolved model ID, not the alias. Pass a full name:

```bash
# Claude Code 2.1.337
CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 claude --model claude-opus-5-5
# or claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2
```

Aliases like `sonnet` can still map to older models on some providers, and a `model` key in settings or `ANTHROPIC_MODEL` in the environment silently wins over what you think you are using. On Foundry, or with a Bedrock application inference profile, pass the deployment or profile name and confirm with whoever owns it that it points at a 5.x model. If your organization pins models with `availableModels`, check that a supported one is on the list; the mechanics are in [restricting Claude Code to an allowlist of models](/2026/06/claude-code-enforce-available-models-allowlist/).

### "this launch's tool options (--restricted, --tools, --disallowedTools or a deny rule) leave it out"

Code Mode runs through a tool named `REPL`. Anything that removes it from the tool set disables Code Mode:

```bash
# Claude Code 2.1.337: keep REPL in an explicit tool list
claude --tools "Read,Edit,Bash,REPL"
```

Remove `--restricted`, add `REPL` to any `--tools` list, and drop `REPL` from `--disallowedTools` and from `permissions.deny` in every settings file. The same applies to subagents: a subagent with a `tools:` list in its frontmatter needs `REPL` in that list (`tools: Read, Bash, REPL`) to use Code Mode, although that does not cause the start-up message.

### "for now it doesn't work in background jobs, in teammates' panes or with Remote Control"

Start in the foreground without `--remote-control`. With agent teams, teammates get Code Mode only in the default in-process display mode. If you set `teammateMode` to `tmux`, `iterm2` or `auto` inside tmux, each split-pane teammate starts without it and prints this reason in its own pane, while the lead stays in Code Mode.

### "for now it only works in the terminal, with claude -p, and in Agent SDK apps, and not in cloud, remote, or prewarmed sessions"

You launched from the Desktop app, the VS Code panel, or a cloud session. Use a terminal. A related 2.1.337 reason, `claude -p and Agent SDK apps get it only when CLAUDE_CODE_EXPERIMENTAL_CODE_MODE is in the env block of --settings`, means a headless or SDK launch inherited the variable from the shell. Headless launches only honour it from a `--settings` file (the SDK's `settings` option):

```bash
# Claude Code 2.1.337, headless
cat > /tmp/code-mode.json <<'EOF'
{ "env": { "CLAUDE_CODE_EXPERIMENTAL_CODE_MODE": "1" } }
EOF
claude -p "summarize the open TODOs in src/" --settings /tmp/code-mode.json
```

The public docs currently describe Code Mode as interactive-terminal only, so treat headless support as newer than the docs and check the changelog before relying on it in CI.

### Organization reasons

- `your organization's settings don't allow it`: managed settings contain `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0`. Only an administrator can change that.
- `Claude Code couldn't read your organization's settings or policy (starting Claude Code again may help)`: the policy fetch failed. Restart; if your Enterprise Admin Console sign-in expired, run `claude auth login` and pick the organization; if the network blocks `api.anthropic.com`, get that host allowed.
- `it isn't offered yet to organizations under HIPAA`: no fix on your side. Zero data retention organizations are excluded as well.

### "Anthropic has turned it off for now (updating Claude Code, or starting it again later, may help)"

This is the server-side switch. Update with `claude update`, check your network, and try again later. Older builds phrase the same thing as `it isn't open to your account yet`; on anything older than v2.1.323 that message just means the build predates Code Mode.

### "Claude Code couldn't save your answer in ~/.claude.json"

Your "Yes, turn on Code Mode" answer is stored in `~/.claude.json`. If that file is read-only (a dotfiles symlink into a read-only checkout, a container mount, wrong ownership after `sudo claude`), fix the permissions:

```bash
# macOS / Linux
ls -l ~/.claude.json
sudo chown "$USER" ~/.claude.json && chmod u+w ~/.claude.json
```

### Settings-location reasons

- `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE must be 1 to turn it on`: the variable holds something other than `1`, such as `true` or `yes`. Only `1` turns it on.
- `it has to be turned on in ~/.claude/settings.json (in its env block) or with --settings, because managed settings or ~/.claude.json also set CLAUDE_CODE_EXPERIMENTAL_CODE_MODE`: the variable is also present in a source Claude Code does not accept as the switch. Move the `1` into the user settings `env` block.
- `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE has an off value in the environment, in ~/.claude/settings.json, or in ~/.claude.json, which overrides --settings`: a `0` anywhere wins. Look in old shell profiles first.

## Reasons that mean "update", not "turn things off"

Several reasons from the first Code Mode builds no longer exist in 2.1.337 at all: `OpenTelemetry is on`, `OpenTelemetry tracing is on` and `it can't be used together with agent teams yet`, plus `it doesn't yet work with the plugin` / `with an installed mod` and `it needs settings that Claude Code downloads from Anthropic`. The [requirements](https://code.claude.com/docs/en/code-mode#requirements) list when each limitation was lifted:

| Reason on an older build | Lifted in |
| --- | --- |
| `it can't be used together with agent teams yet` | v2.1.326 |
| `it doesn't yet work with the plugin` / `with an installed mod` | v2.1.327 |
| `OpenTelemetry is on`, `it needs settings that Claude Code downloads from Anthropic` (`DISABLE_TELEMETRY`) | v2.1.329 |
| `OpenTelemetry tracing is on` | v2.1.333 |

So the right fix is `claude update`, not unsetting `CLAUDE_CODE_ENABLE_TELEMETRY`, `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` or disabling plugins. If you are on the `stable` channel and an update does not reach the version you need, switch to `latest`. Only if you must stay pinned to an older build do the docs' workarounds apply: unset `CLAUDE_CODE_ENABLE_TELEMETRY` and `ENABLE_BETA_TRACING_DETAILED` (or the `*_ENHANCED_TELEMETRY_BETA` variables for tracing), unset `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS`, or disable each named plugin with `/plugin`. Teams that rely on OpenTelemetry export for usage tracking, like the setup in [tracing Anthropic SDK calls with OpenTelemetry](/2026/11/how-to-trace-anthropic-sdk-calls-with-built-in-opentelemetry/), should not give that up for an experimental feature.

## Gotchas and lookalikes

- **The session is still usable.** "Starting with the ordinary tools" means Claude Code carried on normally. Nothing is broken; you just do not have Code Mode in this session.
- **Resume needs the variable.** A session that started in Code Mode can only be resumed with `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` still set. With Code Mode off, `claude --continue` and `claude --resume` refuse it.
- **`Code Mode (experimental) will be on after you quit and start Claude Code again the same way`** is not an error. You answered the confirmation prompt in this session; restart.
- **`Code Mode (experimental) is off for this session, as you chose`** means you declined the prompt. Remove the variable to stop being asked, or restart and accept.
- **`Nothing ran. Code Mode (experimental) is no longer allowed in this session: ...`** appears mid-session, not at start-up. A policy change or credential change revoked it while you were working; start a new session.
- **Remote Control and background moves.** A Code Mode session cannot be moved to the background or connected to Remote Control. Quit and restart with the variable set to `0` if you need those.

None of the commands above were executed against a live Code Mode session for this article: the reason strings, their order and the headless `--settings` requirement were read from the 2.1.337 binary, and the fixes follow the official troubleshooting table.

## Related

- [How to turn on Code Mode in Claude Code and block it org-wide](/2026/11/how-to-turn-on-code-mode-in-claude-code-and-block-it-org-wide/) covers enabling it, managed-settings blocking, and how permission rules and hooks see calls made from scripts.
- [Fix: `claude -p` exits 1 because auto mode could not check actions behind a gateway](/2026/12/fix-claude-p-exits-1-auto-mode-could-not-check-actions-behind-a-gateway/) is the other feature a gateway quietly breaks.
- [Keeping secrets out of Claude Code settings files](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/) helps when removing `apiKeyHelper` means finding another home for the key.
- [Enforcing a model allowlist in Claude Code](/2026/06/claude-code-enforce-available-models-allowlist/) explains why the model you asked for may not be the one that runs.
- [Tracing Anthropic SDK calls with built-in OpenTelemetry](/2026/11/how-to-trace-anthropic-sdk-calls-with-built-in-opentelemetry/) for the observability side you no longer need to switch off.

## Sources

- [Code Mode documentation](https://code.claude.com/docs/en/code-mode), including the requirements and the "Code Mode doesn't start" table.
- [Agent teams documentation](https://code.claude.com/docs/en/agent-teams) for `teammateMode` and the in-process display mode.
- [Claude Code changelog](https://code.claude.com/docs/en/changelog) for the versions that lifted each limitation.
- Reason strings: `@anthropic-ai/claude-code-darwin-arm64@2.1.337` from npm, inspected with `strings`.
