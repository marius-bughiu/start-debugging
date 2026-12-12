---
title: "Fix: Cursor CLI `MCP error -32000: Connection closed` for a stdio MCP server on Windows that works in the IDE"
description: "On Windows the Cursor CLI (`agent`) starts stdio MCP servers with a trimmed environment: no PATHEXT, ComSpec, windir or ProgramData, and no envFile. Here is how to prove it and which env entries to add to mcp.json."
pubDate: 2026-12-12
template: error-page
tags:
  - "errors"
  - "mcp"
  - "cursor"
  - "ai-agents"
  - "windows"
---

If a stdio MCP server loads fine in the Cursor IDE on Windows but the Cursor CLI (`agent`, formerly `cursor-agent`) reports `Failed to list tools: ... MCP error -32000: Connection closed` about two seconds after starting it, the most likely cause is the environment. The CLI does not hand a stdio child your full environment. It passes a short allowlist of Windows variables plus whatever is in the server's `env` block, and `PATHEXT`, `ComSpec`, `windir` and `ProgramData` are not on that list. Add them to the server entry with `${env:...}` interpolation, stop relying on `envFile`, and the server starts.

```json
// .cursor/mcp.json -- Cursor CLI 2026.10.19-6bbf2c4 on Windows 11
{
  "mcpServers": {
    "my-server": {
      "type": "stdio",
      "command": "pwsh",
      "args": ["-NoProfile", "-File", "${workspaceFolder}/tools/start-mcp.ps1"],
      "env": {
        "PATHEXT": "${env:PATHEXT}",
        "ComSpec": "${env:ComSpec}",
        "windir": "${env:windir}",
        "ProgramData": "${env:ProgramData}"
      }
    }
  }
}
```

The facts below come from a [Cursor forum bug report](https://forum.cursor.com/t/cursor-agent-cli-stdio-mcp-server-fails-with-connection-closed-on-windows-works-in-the-ide/175740) filed on 2026-10-22 against CLI build `2026.10.19-6bbf2c4`, IDE 3.26.16, PowerShell 7.6.6 and Node 24, where a Cursor staff member listed the exact environment the CLI passes to MCP children and the reporter confirmed the fix on 2026-10-26. There is no Windows machine behind this post, so nothing here was executed on Windows; the config and scripts follow that thread and the [MCP config reference](https://docs.grok.com/build/agents-window/mcp).

## A naming note before the fix

On 2026-11-30 Cursor was renamed Grok Build, and `cursor.com/docs` now redirects with a 308 to `docs.grok.com/build`. The desktop app, the `.cursor/mcp.json` file and the `agent` binary are unchanged; reports of the rename say command-line automations that call `agent` keep working as written. The new `grok` terminal UI is a separate binary with its own `~/.grok/config.toml` and its own MCP launcher, so everything in this post is about `agent`. If you migrated to `grok` and see the same error, check its stderr log at `~/.grok/logs/mcp/<server>.stderr.log` and run `grok mcp doctor <name>` instead (per the [Grok Build MCP docs](https://docs.grok.com/build/features/mcp-servers)).

## What "Connection closed" means in the CLI

`-32000` is the `ConnectionClosed` code in the MCP TypeScript SDK. It does not mean the server crashed in a particular way. It means the client's stdio transport closed while the `initialize` request was still pending. A deeper treatment of the code itself is in [the Claude Code version of this error](/2026/06/fix-mcp-error-32000-connection-closed-in-claude-code/); the part that matters here is what Cursor's staff said about their CLI specifically:

- "Connection closed" means the server closed stdio before answering `initialize`.
- It is **not** a startup timeout. `startupTimeoutSec` is honored (up to 300 seconds) and a slow server produces a different "timed out" message. Raising the timeout does nothing for this error.
- The CLI does not log the child's exit code. Whatever the child wrote to stderr is appended to the `agent mcp list-tools` output as `; stderr: ...`.

That last point explains why this error is so frustrating. A wrapper script that hits a fallback branch and exits cleanly, with nothing on stderr, gives you a bare `-32000` and nothing else. In the forum case the server was a PowerShell wrapper that started a Docker-hosted HTTP MCP server and bridged it to stdio with Node. Run by hand, it answered `initialize` in about 1.4 seconds. Launched by the CLI, it exited within two.

## Why the same server works in the IDE

The IDE starts stdio MCP servers from an Electron process that carries your full user environment. The CLI does not. According to Cursor staff in that thread, a stdio child launched by `agent` on Windows receives only these variables:

```text
APPDATA  HOMEDRIVE  HOMEPATH  LOCALAPPDATA  PATH  PROCESSOR_ARCHITECTURE
SYSTEMDRIVE  SYSTEMROOT  TEMP  USERNAME  USERPROFILE  PROGRAMFILES
+ everything in the server entry's "env" block
```

`PATH` is passed through unchanged, so `node.exe` is still reachable. What is missing is everything around it:

| Missing variable | What breaks without it |
| --- | --- |
| `PATHEXT` | PowerShell's `Get-Command node` (and anything else that resolves bare names by trying extensions) finds nothing, even though `node.exe` is on `PATH`. |
| `ComSpec` | Tools that shell out through "the command interpreter" cannot locate `cmd.exe`. |
| `windir` | Scripts and installers that build paths from `%windir%` get an empty prefix. |
| `ProgramData` | Docker Desktop, some SDKs and machine-wide config lookups fail. |
| `TMP` | Only `TEMP` is passed. Tools that read `TMP` first fall back or fail. |
| Proxy variables, `DOCKER_*` | Network calls and Docker contexts behave differently from your shell. |

Staff also confirmed there is no restricted token or sandbox applied to MCP children, so this is purely an environment difference, not a permissions one.

The confirmed root cause in the forum case was the first row. The wrapper did roughly this:

```powershell
# start-mcp.ps1 -- PowerShell 7.6, the shape that fails under the CLI
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    # "fallback": assume the HTTP server is already up and do nothing
    exit 0
}
& $node.Source "$PSScriptRoot/bridge.mjs"
```

Without `PATHEXT`, `Get-Command node` returns nothing, the script takes the fallback branch, exits 0 with an empty stderr, and the CLI reports `Connection closed`. In the IDE, `PATHEXT` is present and the bridge starts.

## Prove it in two minutes with an env-dumping wrapper

Before you change anything, confirm the environment is the difference. Point the server entry at a tiny wrapper that writes the environment to stderr and then hands off to the real command. Because the CLI appends stderr to `list-tools`, the dump comes back in the error output.

```powershell
# tools/env-probe.ps1 -- run under the Cursor CLI to see the child's environment
[Console]::Error.WriteLine("=== MCP child environment ===")
Get-ChildItem env: | Sort-Object Name | ForEach-Object {
    [Console]::Error.WriteLine("$($_.Name)=$($_.Value)")
}
[Console]::Error.WriteLine("Get-Command node: $((Get-Command node -ErrorAction SilentlyContinue).Source)")
exit 1
```

```json
// .cursor/mcp.json -- temporary probe entry
{
  "mcpServers": {
    "env-probe": {
      "type": "stdio",
      "command": "pwsh",
      "args": ["-NoProfile", "-File", "${workspaceFolder}/tools/env-probe.ps1"]
    }
  }
}
```

```powershell
agent mcp list-tools env-probe
```

The probe exits on purpose, so you get `-32000` back, followed by `; stderr:` and the dump. If `PATHEXT` is absent and `Get-Command node:` is empty, you have found your bug. Compare it with the same script run from your own PowerShell prompt. Delete the probe entry afterwards: `agent mcp list` starts every enabled server, so a probe left behind fails on every run.

The CLI also writes a log to `%TEMP%`. Look for `Starting local MCP server` followed by `Failed to load MCP server ... errorMessage: MCP error -32000: Connection closed`; the gap between the two timestamps tells you how long the child lived.

## The fix: put the missing variables in `env`

The `env` block supports `${env:NAME}` interpolation, which reads the value from the environment of the process that launched `agent`. Forward the variables your server or its wrapper needs:

```json
// .cursor/mcp.json -- confirmed fix shape (CLI 2026.10.19-6bbf2c4)
{
  "mcpServers": {
    "atlassian": {
      "type": "stdio",
      "command": "pwsh",
      "args": ["-NoProfile", "-File", "${workspaceFolder}/tools/start-mcp.ps1"],
      "env": {
        "PATHEXT": "${env:PATHEXT}",
        "ProgramData": "${env:ProgramData}",
        "ComSpec": "${env:ComSpec}",
        "windir": "${env:windir}",
        "TMP": "${env:TMP}"
      },
      "startupTimeoutSec": 60
    }
  }
}
```

In the forum thread, `PATHEXT` plus `ProgramData` was enough: after the change `agent mcp list-tools` returned 73 tools and `agent mcp list` showed the server as `ready`. `ComSpec` and `windir` were the staff member's additional suggestion. Add only what your server needs; the probe output tells you.

The IDE reads the same `mcp.json`, and since the IDE already has these variables in its environment, forwarding them there is harmless.

If you would rather not touch `mcp.json`, make the wrapper self-sufficient instead:

```powershell
# start-mcp.ps1 -- robust version, works with or without PATHEXT in the environment
if (-not $env:PATHEXT) { $env:PATHEXT = ".COM;.EXE;.BAT;.CMD;.VBS;.JS;.WS;.MSC;.PS1" }
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) {
    [Console]::Error.WriteLine("start-mcp: node.exe not found on PATH")
    exit 1
}
& $node "$PSScriptRoot/bridge.mjs"
```

Two changes matter there. Asking for `node.exe` by its full file name does not depend on extension resolution at all, and the fallback branch now writes to stderr and exits non-zero, so the next failure shows up in `list-tools` output instead of a bare `-32000`. A wrapper that can silently `exit 0` on the startup path is a bug regardless of which client launches it.

## Gotchas that produce the same error

### `envFile` is not loaded by the CLI

The [MCP docs](https://docs.grok.com/build/agents-window/mcp) describe an `envFile` field for stdio servers (for example `"${workspaceFolder}/.env"`). The IDE honors it. Cursor staff confirmed in the same thread that the CLI does not, so an API key that lives only in `.cursor/mcp.env` never reaches the server. A server that validates its configuration at startup and exits (`ValueError: API_KEY is not set` and the like) produces exactly this error, and a [separate report from 2026-11-27](https://forum.cursor.com/t/agents-window-beta-mcp-envfile-is-ignored-for-stdio-servers-works-in-the-ide/179426) shows the beta Agents Window ignoring `envFile` the same way. Until that changes, move the variables into `env`:

```json
"env": {
  "JIRA_API_TOKEN": "${env:JIRA_API_TOKEN}"
}
```

Then set `JIRA_API_TOKEN` in your user environment, not in the file. Do not paste the literal secret into a committed `mcp.json`.

### An unset `${env:NAME}` is passed literally

If the variable you forward does not exist in the environment that launched `agent`, the child does not get an empty string. Per Cursor staff, it receives the literal text `${env:NAME}`. A server that checks "is this variable set?" will say yes and then fail on the value. This catches people who launch `agent` from a terminal opened before they set a user variable, or from a scheduled task with a different profile. Open a new terminal and check with `$env:NAME` first.

### The CLI does not inherit your shell's session variables

This is the same root cause from a different angle. A March 2026 [Cursor CLI thread](https://forum.cursor.com/t/cursor-cli-mcp-error-problem/154877) about a Python `mcp_server_time` entry got the staff answer that the CLI does not inherit shell environment variables, so anything a server needs has to be in `env`. In that thread the immediate failure turned out to be a plain missing module (`pip install mcp-server-time` fixed the root workspace), which is a reminder to rule out the boring causes: run the exact `command` and `args` yourself from a fresh terminal before chasing environment differences.

### Team allowlists match the exact command string

The reporter tried replacing `pwsh` with its full path as a workaround and got `is blocked by team policy` instead. Team MCP allowlists approve stdio servers by command pattern, and the full path is a different string from `pwsh`. If your organization manages an allowlist, either keep the command exactly as allowlisted or get the new form added. Our post on [distributing a team MCP config across Cursor cloud agents and the IDE](/2026/07/distribute-team-mcp-config-across-cursor-cloud-agents-and-ide/) covers where those policies live.

### Paths with spaces in `command`

A [known IDE bug from May 2026](https://forum.cursor.com/t/mcp-stdio-command-with-spaces-in-path-broken-on-windows-cmd-splits-at-space-same-mcp-json-works-in-vs-code/160842) splits `command` on spaces when `args` is empty, which breaks `C:\Program Files\...` and `C:\Users\First Last\...`. That report is about the IDE, not the CLI, but the staff workaround is portable and avoids the question entirely: launch through `cmd` and pass the path as an argument.

```json
"command": "cmd",
"args": ["/c", "C:\\Users\\Jane Doe\\tools\\server.exe", "--stdio"]
```

Escape backslashes properly in JSON, or a `\t` in a path becomes a tab; [this post on Windows paths in agent configs](/2026/07/fix-windows-path-in-mcp-json-turns-into-tab-newline-or-cjk-character/) walks through that failure.

### `npx` shims behave differently in the CLI

The CLI resolves `npx` to `cmd.exe /C ...\npx.cmd`. An [open bug from 2026-10-20](https://forum.cursor.com/t/cli-on-windows-leaves-a-cmd-exe-running-forever-when-starting-the-typescript-language-server/175454) shows the TypeScript language server path dropping the `/C` arguments and leaving idle `cmd.exe` processes behind. That bug is in the CLI's LSP launcher, not its MCP launcher, but it is a sign that `.cmd` shims go through a different code path in the CLI than in the IDE. If an `npx`-based server fails only in the CLI, try the explicit form `"command": "cmd", "args": ["/c", "npx", "-y", "<package>"]` together with the `PATHEXT` and `ComSpec` forwarding above.

### Stdout pollution still applies

Everything that breaks stdio servers in other clients breaks them here too: a banner or a log line written to stdout before `initialize` corrupts the newline-delimited JSON stream. The CLI sends and expects one JSON message per line on pipes. If the probe shows a healthy environment, check that your server logs to stderr only, as described in [the stdio hang post](/2026/05/fix-mcp-server-stdio-hang-when-launched-from-claude-code/).

## When to give up on stdio

If your stdio entry is really a wrapper around a long-running HTTP server, as in the forum case, the staff suggestion was the cleanest fix of all: register the HTTP endpoint directly with a `url` entry and drop the bridge. There is then no child process, no environment to forward and no stdin plumbing to get wrong:

```json
{
  "mcpServers": {
    "atlassian": {
      "url": "http://127.0.0.1:9000/mcp"
    }
  }
}
```

The trade-offs between the two transports are in [MCP stdio vs HTTP vs SSE: which to choose](/2026/07/mcp-stdio-vs-http-vs-sse-transport-which-to-choose/). For a local server you already run in Docker, HTTP is usually the better default anyway.

The broader lesson is the same one [Agent Framework 1.21 applied to LocalCodeAct](/2026/09/agent-framework-1-21-localcodeact-stops-inheriting-host-environment/): agent hosts are moving toward launching child processes with a minimal, explicit environment. That is good for security and bad for Windows tooling that quietly depends on `PATHEXT`, `ComSpec` and `SYSTEMROOT`. Write MCP servers and their wrappers so that they declare what they need, fail loudly on stderr when it is missing, and never exit 0 on a startup path that did not start anything.

## Sources

- [Cursor forum: cursor-agent CLI stdio MCP server fails with "Connection closed" on Windows, works in the IDE](https://forum.cursor.com/t/cursor-agent-cli-stdio-mcp-server-fails-with-connection-closed-on-windows-works-in-the-ide/175740)
- [Cursor forum: Agents Window MCP envFile is ignored for stdio servers](https://forum.cursor.com/t/agents-window-beta-mcp-envfile-is-ignored-for-stdio-servers-works-in-the-ide/179426)
- [Cursor forum: Cursor CLI MCP error problem](https://forum.cursor.com/t/cursor-cli-mcp-error-problem/154877)
- [Cursor forum: MCP stdio command with spaces in path broken on Windows](https://forum.cursor.com/t/mcp-stdio-command-with-spaces-in-path-broken-on-windows-cmd-splits-at-space-same-mcp-json-works-in-vs-code/160842)
- [Cursor forum: CLI on Windows leaves a cmd.exe running when starting the TypeScript language server](https://forum.cursor.com/t/cli-on-windows-leaves-a-cmd-exe-running-forever-when-starting-the-typescript-language-server/175454)
- [Grok Build docs: MCP configuration for the Agents Window](https://docs.grok.com/build/agents-window/mcp)
- [Grok Build docs: MCP servers in the grok TUI](https://docs.grok.com/build/features/mcp-servers)
