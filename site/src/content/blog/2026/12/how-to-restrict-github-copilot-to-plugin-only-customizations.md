---
title: "How to Restrict GitHub Copilot to Plugin-Only Customizations With strictPluginOnlyCustomization and strictKnownMarketplaces"
description: "Use GitHub Copilot enterprise managed settings to block standalone skills, custom agents, hooks, MCP servers and extensions, allow only customizations that arrive through plugins, and lock plugins to your own marketplace with strictKnownMarketplaces. Covers the category array, the empty-array lockdown, file, MDM and server-managed delivery, most-restrictive merging and the gaps the setting does not close."
pubDate: 2026-12-20
template: how-to
tags:
  - "github-copilot"
  - "ai-agents"
  - "agent-skills"
  - "mcp"
  - "copilot-cli"
  - "enterprise"
  - "security"
---

**Short answer:** put two keys in GitHub Copilot's enterprise `managed-settings.json`. `strictPluginOnlyCustomization` (either `true` for all five categories, or an array such as `["skills", "agents", "hooks", "mcp", "extensions"]`) blocks customizations that members drop into user or project folders and only accepts them when they come from a plugin or from managed settings. `strictKnownMarketplaces` (an array of allowed marketplace sources, for example `[{ "source": "github", "repo": "contoso/copilot-marketplace" }]`) decides which plugins count, and disables the built-in marketplaces. You need both: plugin-only without a marketplace allowlist still lets anyone install any plugin from anywhere. Both keys shipped in the [November 16, 2026 changelog](https://github.blog/changelog/2026-11-16-control-where-github-copilot-customizations-come-from/) for GitHub Enterprise Cloud members with Copilot Business or Copilot Enterprise licenses.

This post walks through what each key does, a working configuration, how to package the things you still want to allow as a plugin, how the three delivery channels merge, and where the setting stops protecting you.

## Why plugin-only matters once agents can run tools

A year ago a "Copilot customization" was mostly an instructions file. In Copilot CLI, VS Code agent sessions and the GitHub Copilot app it is now executable surface: a skill can ship scripts, a hook runs a shell command on every tool call, an MCP server is a long-running process with network access, and a Copilot extension can render canvases and call out to services. Every one of those can be added by a single file in the repo or in the user's home directory:

```text
# Copilot CLI, standalone customization locations (per the CLI config-dir reference)
~/.copilot/agents/            <project>/.github/agents/     <project>/.claude/agents/
~/.copilot/skills/            <project>/.github/skills/     <project>/.agents/skills/
~/.agents/skills/             <project>/.claude/skills/
~/.copilot/mcp-config.json    <project>/.mcp.json           <project>/.github/mcp.json
~/.copilot/hooks/             <project>/.github/hooks/
```

That is great for a solo developer and a problem for a security team. A cloned repository can bring a hook that runs on every `bash` tool call. A teammate can paste an MCP server config from a blog post. Nothing in that path goes through review. Plugins change the shape of the problem: a plugin is a versioned, named bundle that lives in a marketplace repository, so it has a git history, a pull request, and an owner. Plugin-only customization says "if it is not in a plugin, it does not load", and the marketplace allowlist says "and the plugin has to come from a repo we control".

If you have only been restricting MCP servers so far, the [MCP allowlist keys that landed in managed settings in August](/2026/08/copilot-mcp-allowlists-enterprise-managed-settings/) cover a narrower slice of the same idea. Plugin-only extends it to skills, agents, hooks and extensions.

## What strictPluginOnlyCustomization accepts

The [enterprise managed settings reference](https://docs.github.com/en/copilot/reference/enterprise-administrators/enterprise-managed-settings) defines three shapes:

| Value | Effect |
| --- | --- |
| `true` | Restricts all five categories |
| `false` or omitted | No restriction from this key |
| array of category names | Restricts only the listed categories |

The category names are exact strings:

- `skills`: agent skills (`SKILL.md` folders)
- `agents`: custom agents
- `hooks`: lifecycle hooks
- `mcp`: MCP servers
- `extensions`: executable Copilot extensions, including canvas providers. This does **not** mean VS Code Marketplace extensions. It also blocks standalone extensions loaded from session-state directories, and there is no separate category for canvases.

The changelog's own example (managed settings as of 2026-11-16) is a partial rollout, which is the sensible first step for most organizations because MCP servers and extensions are the categories that execute code with the widest reach:

```json
{
  "strictPluginOnlyCustomization": ["mcp", "extensions"]
}
```

With that value, a member's `~/.copilot/mcp-config.json` entries and a repo's `.mcp.json` stop loading, but `.github/skills/` and `.github/agents/` keep working. Skills, agents and hooks are only restricted when you list them or pass `true`.

Two semantic details are easy to get wrong:

1. **Plugin-only is not "enterprise plugins only".** Any eligible plugin stays allowed, even one that `enabledPlugins` does not require. If the member can install a plugin from the public `awesome-copilot` marketplace, plugin-only happily loads its skills and MCP servers.
2. **Allowing a source does not grant access.** A skill that arrives through a plugin is still subject to your `permissions` rules, the `allowedMcpServers` / `deniedMcpServers` lists, `allowManagedMcpServersOnly`, and the sandbox. Plugin-only narrows where things come from; it does not widen what they can do.

## Pairing it with strictKnownMarketplaces

Point 1 is why the second key exists. `strictKnownMarketplaces` is an array of marketplace source objects. Each object has a `source` discriminator plus fields for that type:

| `source` | Required | Optional |
| --- | --- | --- |
| `"github"` | `repo` (`OWNER/REPO`) | `ref`, `path` |
| `"git"` | `url` | `ref`, `path` |
| `"url"` | `url` | `headers` |
| `"npm"` | `package` | |
| `"file"` | `path` | |
| `"directory"` | `path` | |
| `"hostPattern"` | `hostPattern` (regex on host) | |
| `"pathPattern"` | `pathPattern` (regex on path) | |

Setting the key at all disables the built-in marketplaces. That includes `awesome-copilot`, which normally ships with the runtime and cannot be removed by the user. An explicit empty array is not "unmanaged": the reference spells out that `[]` means complete lockdown, no marketplace is allowed.

`hostPattern` is the one to reach for if you run GitHub Enterprise Server or a GHE.com data-residency tenant and want "any marketplace on our host" rather than a fixed list. It is a regex, so anchor it (`^github\\.contoso\\.com$`) and escape the dots: an unanchored pattern can also match a host such as `github.contoso.com.evil.example`.

The allowlist also changes how plugins can be installed. The plugin creation docs note that direct local-path installation (`copilot plugin install ./my-plugin`) is deprecated and unavailable when a marketplace allowlist applies. Members install from an allowed marketplace, or not at all.

## A complete managed-settings.json for a plugin-only rollout

This is the configuration most teams end up with (keys as documented in the enterprise managed settings reference, December 2026): one internal marketplace, registered for everyone, the only allowed source, one plugin forced on, one suggested, and all five categories restricted.

```json
{
  "extraKnownMarketplaces": {
    "contoso-agents": {
      "source": { "source": "github", "repo": "contoso/copilot-marketplace" },
      "autoUpdate": true
    }
  },
  "strictKnownMarketplaces": [
    { "source": "github", "repo": "contoso/copilot-marketplace" }
  ],
  "enabledPlugins": {
    "contoso-baseline@contoso-agents": true
  },
  "pluginAssignments": {
    "contoso-db-tools@contoso-agents": { "state": "defaultEnabled" }
  },
  "strictPluginOnlyCustomization": true
}
```

What each piece does:

- `extraKnownMarketplaces` registers the marketplace on every client so members do not have to run `copilot plugin marketplace add`. The key (`contoso-agents`) must match the `name` field inside that repo's `marketplace.json`, and members need read access to the repo. `autoUpdate: true` forces periodic refresh, `false` forces it off, omitting it leaves the client default.
- `strictKnownMarketplaces` is the allowlist. Registering a marketplace does not allowlist it; you list it in both places.
- `enabledPlugins` uses `PLUGIN-NAME@MARKETPLACE-NAME` keys. `true` forces the plugin on, `false` forces it off, and members cannot change either.
- `pluginAssignments` is a softer default: the plugin starts enabled but members can turn it off. If `enabledPlugins` also names the plugin, `enabledPlugins` wins.
- `strictPluginOnlyCustomization: true` blocks every standalone skill, agent, hook, MCP server and extension.

GitHub's marketplace guide adds a warning worth repeating to whoever owns the marketplace repo: an approved marketplace is a distribution control, not a guarantee that its plugins are safe. Put branch protection and required reviews on it.

## Moving the things you still want into a plugin

The day you flip `skills` and `agents` to plugin-only, every `.github/skills/` folder in every repo goes dark. Before that, repackage what you want to keep. A minimal marketplace repo looks like this:

```text
copilot-marketplace/
├── .github/plugin/marketplace.json
└── plugins/
    └── contoso-baseline/
        ├── plugin.json
        ├── skills/
        │   └── release-notes/SKILL.md
        ├── agents/
        │   └── reviewer.agent.md
        ├── hooks/hooks.json
        └── .mcp.json
```

The catalog at `.github/plugin/marketplace.json`, in the Copilot CLI marketplace format:

```json
{
  "name": "contoso-agents",
  "owner": { "name": "Contoso Platform Team" },
  "plugins": [
    {
      "name": "contoso-baseline",
      "source": "./plugins/contoso-baseline",
      "description": "Release-notes skill, review agent, audit hook, internal MCP server",
      "version": "1.4.0"
    },
    {
      "name": "contoso-db-tools",
      "source": { "source": "github", "repo": "contoso/db-tools-plugin", "sha": "<full 40-char commit SHA>" },
      "version": "0.9.2"
    }
  ]
}
```

The plugin manifest at `plugins/contoso-baseline/plugin.json`, in the legacy Copilot format (no `$schema`):

```json
{
  "name": "contoso-baseline",
  "version": "1.4.0",
  "description": "Org-approved skills, agents, hooks and MCP servers",
  "author": { "name": "Contoso Platform Team" },
  "skills": "skills/",
  "agents": "agents/",
  "hooks": "hooks/hooks.json",
  "mcpServers": ".mcp.json"
}
```

A few things the CLI plugin reference pins down:

- The marketplace `name` is kebab-case, max 64 characters, and it is the name you use in `extraKnownMarketplaces` and in every `plugin@marketplace` key.
- A plugin `source` that points at another repo can be pinned with `sha`, which must be a full 40-character commit SHA. Pin external sources: otherwise the plugin you reviewed and the plugin your fleet loads can drift.
- If you write the manifest in the [Agent Plugins 1.0 format](/2026/08/agent-plugins-1-0-vs-vendor-specific-plugin-formats/) (with a `$schema`), the path fields are not allowed: skills must live at `skills/<name>/SKILL.md`, MCP goes in a root `mcp.json`, and Copilot-specific pieces move under `com.github.copilot/`. The legacy shape above is simpler for a Copilot-only marketplace. The general pattern is the same as [packaging skills and an MCP server as one agent plugin](/2026/08/package-skills-and-an-mcp-server-as-one-agent-plugin/) for Claude Code.

Members (or your onboarding script) can check what loads:

```bash
# Copilot CLI
copilot plugin marketplace list --json
copilot plugin list --json        # [{ name, marketplace, version, enabled, source, ... }]
copilot plugin install contoso-db-tools@contoso-agents
```

Inside a session, `/plugin` opens the dashboard and `/skills list` and `/agent` show what actually loaded.

## Where the file goes and which copy wins

The [deploy managed settings guide](https://docs.github.com/en/copilot/how-tos/administer-copilot/manage-for-enterprise/use-managed-settings/deploy-managed-settings) offers three channels.

**File-based**, for laptops, containers and Codespaces:

```text
macOS    /Library/Application Support/GitHubCopilot/managed-settings.json
Windows  %ProgramFiles%\GitHubCopilot\managed-settings.json
Linux    /etc/github-copilot/managed-settings.json
```

On macOS and Linux, Copilot CLI rejects the file unless it is a regular file owned by `root`, not group- or world-writable, and not a symlink. A config-management tool that drops it as `0664` silently gives you no policy at all:

```bash
# Linux, file-based managed settings for Copilot CLI
sudo install -o root -g root -m 0644 managed-settings.json /etc/github-copilot/managed-settings.json
```

**Server-managed**: commit `copilot/managed-settings.json` to the default branch of a `.github-private` repository owned by an organization in the enterprise. This is the only channel that reaches Copilot in the cloud, and it only applies to users who hold an enterprise-issued license. Clients pick up changes within about an hour, or immediately on restart or sign-in. The enterprise's AI controls page, Agents tab, has a "Copilot settings validation" section that reports errors with file and JSON path, so check it after every commit. Team overrides live in `copilot/teams/<file>.json`, mapped through `copilot/team-mappings.json`.

**MDM**: `REG_SZ` values under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\GitHubCopilot` on Windows, string values in the forced managed-preferences domain `com.github.copilot` on macOS. No native MDM on Linux. Every value is a string, so arrays and objects are JSON text inside the string:

```text
# Windows registry, HKLM\SOFTWARE\Policies\GitHubCopilot (REG_SZ values)
strictPluginOnlyCustomization   true
strictKnownMarketplaces         [{"source":"github","repo":"contoso/copilot-marketplace"}]
enabledPlugins                  {"contoso-baseline@contoso-agents":true}
```

Precedence is MDM, then server-managed, then file-based, then user settings, with the higher source winning per key. `strictPluginOnlyCustomization` is one of the exceptions (along with `sandbox` and the `permissions` lists) that merge in the most restrictive direction instead: a category restricted by any managed source stays restricted, even if a higher-precedence source sets `false` or leaves the key out. So a team override or an MDM profile cannot accidentally reopen `hooks` that the server-managed file closed. The same merge behavior shows up in the [assisted permissions lockdown](/2026/11/how-to-turn-on-copilot-assisted-permissions-and-block-allow-all/), which uses the same file.

For server-managed deployments you can wrap the enterprise default as `{ "overridable": VALUE }` to let enterprise teams, organizations and organization teams replace it. An unwrapped enterprise value cannot be relaxed by any of those layers. For `strictKnownMarketplaces`, an overridable default plus a team file with its own array replaces the list for that team; omitting the key in the team file keeps the enterprise default.

## Gaps the setting does not close

Read these before you tell a security reviewer the problem is solved:

- **VS Code is partial.** In VS Code, `strictPluginOnlyCustomization` only applies to Copilot sessions that use Agent Host. The reference says directly not to rely on it for other session types. If VS Code is your main client, test each session type you allow.
- **Client support varies.** The reference has a per-key support matrix across Copilot CLI, VS Code, the GitHub Copilot app, Copilot in the cloud and JetBrains, and "not every client supports every property". No minimum client version is published for this key in the pages above, unlike `sandbox` (Copilot CLI 1.0.93, VS Code 1.141.0). Check the matrix for your clients, and pair the policy with a minimum client version in your device management.
- **What a blocked item looks like is not documented.** The docs do not say whether a blocked standalone skill or MCP server produces a warning or is skipped silently. Do not assume users will see an error; verify with `/skills list` and `copilot plugin list --json` on a test machine.
- **MCP servers in repository custom agent profiles** are outside `allowedMcpServers` / `deniedMcpServers`. GitHub recommends firewall rules for those.
- **`serverName` matchers can be spoofed.** If you combine plugin-only with an MCP allowlist, match on `serverUrl` or `serverCommand`.
- **The org MCP policy still gates everything.** If the "MCP servers in Copilot" policy is disabled, plugin settings cannot turn MCP back on, so a plugin with an MCP server simply loses it.
- **License scope.** Server-managed settings only bind users with an enterprise-issued Copilot Business or Enterprise license. A contractor signed in with a personal Copilot Pro seat on a managed laptop is only covered by the file or MDM channel.

## A rollout order that does not break everyone on Monday

1. Inventory standalone customizations. Search repos for `.github/skills`, `.github/agents`, `.github/hooks`, `.mcp.json` and `.github/mcp.json`, and ask teams what lives in `~/.copilot`.
2. Create the marketplace repo, move the keepers into one or more plugins, and protect the default branch.
3. Ship `extraKnownMarketplaces` and `pluginAssignments` first, with no restriction, so people get the plugins alongside their old files.
4. Add `strictKnownMarketplaces` with your repo. Expect complaints from anyone using `awesome-copilot` plugins; add approved ones to your marketplace by `sha`.
5. Set `strictPluginOnlyCustomization` to `["mcp", "extensions"]`, then a few weeks later to `true`.
6. After each change, check the settings validator and confirm on a test client that an allowed plugin's skills and MCP tools load, an equivalent standalone config does not, and a plugin from an unlisted marketplace cannot be installed. These are the three checks GitHub's own guide lists.

If your team also runs Claude Code, the same reasoning applies to its managed settings: the [guide to centrally controlling which MCP servers a team can run](/2026/08/centrally-control-which-mcp-servers-a-team-can-run/) covers its version of the key, which also blocks the CLI flags that would bypass it.

## Sources

- [Control where GitHub Copilot customizations come from](https://github.blog/changelog/2026-11-16-control-where-github-copilot-customizations-come-from/), GitHub Changelog, 2026-11-16
- [Enterprise managed settings reference](https://docs.github.com/en/copilot/reference/enterprise-administrators/enterprise-managed-settings), GitHub Docs
- [Managing plugin marketplaces and plugins with enterprise-managed settings](https://docs.github.com/en/copilot/how-tos/administer-copilot/manage-for-enterprise/use-managed-settings/manage-plugin-marketplaces-and-plugins), GitHub Docs
- [Deploying managed settings](https://docs.github.com/en/copilot/how-tos/administer-copilot/manage-for-enterprise/use-managed-settings/deploy-managed-settings), GitHub Docs
- [Creating a plugin for Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating) and the [CLI plugin reference](https://docs.github.com/en/copilot/reference/cli-plugin-reference), GitHub Docs
