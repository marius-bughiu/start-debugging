---
title: "How to Let GitHub Copilot CLI Drive Chrome With Browser Use and the Copilot Chrome Extension"
description: "Turn on the built-in browser-use plugin in GitHub Copilot CLI, pair it with the GitHub Copilot Chrome extension, approve sites per origin, troubleshoot with /browser-use:doctor, and lock it down with deny rules and the features.browserUse managed setting. Covers Node.js 22, Edge, headless sessions and the known Vivaldi and Windows path bugs."
pubDate: 2026-12-17
template: how-to
tags:
  - "github-copilot"
  - "ai-agents"
  - "copilot-cli"
  - "browser-use"
  - "agent-security"
---

**Short answer:** install the **GitHub Copilot** extension from the Chrome Web Store, make sure Node.js 22 or later is on your `PATH`, then in an interactive Copilot CLI session run `/plugin`, enable the built-in `browser-use` plugin, and start a new session. Click the extension icon and confirm it says **Connected**. After that, Copilot uses your real Chrome (or Edge, as long as Chrome is also installed) whenever a task needs a browser, or on demand with `/browser-use`. If anything misbehaves, `/browser-use:doctor` is the first command to run. Browser use is a [public preview announced on November 17, 2026](https://github.blog/changelog/2026-11-17-let-github-copilot-interact-with-your-browser/) and is off by default. This guide is written against Copilot CLI 1.0.128 (December 16, 2026), which bundles Browser Use 0.4.0, and the GitHub docs as of December 17, 2026. It was not run end to end for this post: the steps come from GitHub's documentation, the CLI changelog, and the issue tracker, and are cited as such.

## Why a browser tool, when the agent already has web fetch

Copilot CLI could already fetch a URL. Fetching returns HTML. It cannot click a button, wait for a client-side router, read what a React app rendered after three API calls, or see the page as a signed-in user. For a coding agent, those are exactly the things you want after a change: "open the dev server, log in as the test user, go to Settings, and tell me whether the new toggle saves".

The usual answer has been a Playwright MCP server or a custom subagent that drives a headless browser, like the one in [writing a Claude Code subagent that runs browser tests](/2026/05/how-to-write-a-claude-code-subagent-that-runs-browser-tests/). That still works, and for repeatable CI checks it is still the right tool. Browser use is different in one important way: it drives **your own browser profile**. Per the [concept docs](https://docs.github.com/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/browser-use), it "can interact with websites where you are already signed in". No test credentials to wire up, no separate Chromium download, and no cookie import step.

That same property is the reason to treat it carefully. The agent gets the reach of your logged-in sessions, and GitHub's own docs say plainly that it can pick the wrong control, type into the wrong field, and struggle with dynamic pages, and that "unintended actions" can affect data or connected accounts.

It also complements [computer use for desktop apps](/2026/10/how-to-let-github-copilot-drive-a-desktop-app-with-computer-use/), which shipped six weeks earlier as a separate built-in plugin. Computer use drives native apps through the OS accessibility tree. Browser use drives web pages through an extension inside the browser, which is faster and more precise for anything that is a website.

## What you need before you start

From the [CLI how-to](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/browser-use) and the changelog:

- **A recent Copilot CLI.** Browser use landed with 1.0.113 (November 17, 2026). Several fixes followed: 1.0.115 moved to Browser Use 0.2.1 with session-scoped tabs, 1.0.122 to 0.3.0 with "more reliable iframe and screenshot handling", and 1.0.126 to 0.4.0 with "preserved browser authorization across updates". Update before you debug anything.
- **Node.js 22 or later, with `node` on `PATH`.** The plugin runs through Node. This is the requirement most people miss, because the CLI itself ships as a standalone binary and does not need a system Node.
- **Google Chrome.** Microsoft Edge works, but only with Chrome installed alongside it. Third-party write-ups and the extension's own issue reports put the minimum browser version at 127 for extension 0.2.2.
- **The GitHub Copilot extension** from the [Chrome Web Store](https://chromewebstore.google.com/detail/github-copilot/hblomdgalaelcilcdepgohfcogjiijhe). Note that [github/copilot-cli#5389](https://github.com/github/copilot-cli/issues/5389) asks GitHub to get the publisher verified, because at the time of filing the listing did not show the verified badge. Compare the extension ID in the URL above with the one linked from the GitHub docs before installing.
- **An organization that has not disabled it.** If your enterprise sets `features.browserUse` to `false`, the plugin will not turn on. Since 1.0.123 the CLI tells you so explicitly instead of failing silently.

Check your versions first:

```bash
# Copilot CLI 1.0.128, macOS / Linux / Windows
copilot --version
node --version          # must print v22.x or later
copilot plugin list     # browser-use should be listed as a built-in plugin
```

## Turn on browser use in Copilot CLI

Start an interactive session in a local terminal and open the plugin manager:

```text
# Copilot CLI 1.0.128, interactive session
/plugin
```

Find `browser-use` in the list, enable it, and exit. The plugin, like `computer-use`, registers its own MCP server and skills, and a session reads the plugin set at start-up, so **start a new session** after enabling it. The current session will not pick it up.

Now click the GitHub Copilot extension icon in Chrome. The popup should show **Connected**. If it does not, go back to the CLI and run:

```text
/browser-use:doctor
```

The doctor checks the runtime, the extension, and the connection between them. In the reports filed so far it prints whether the runtime is "connected and compatible" and whether it could verify the extension install in a browser profile it knows about.

Under the hood, the extension talks to a local Browser Host process through Chrome's native messaging. The issue reports show the pieces: a registry entry on Windows, a generated `native-host.bat` launcher that starts Node, and a separate `/browser-use:activate` command that (re)registers the host. You will rarely touch those, but knowing the shape helps when the doctor reports a registration problem.

## Your first prompt: read-only, explicit, bounded

Browser use triggers automatically when a task needs a browser. You can also invoke it by name:

```text
# Copilot CLI 1.0.128 with browser-use enabled
/browser-use Open http://localhost:5173 in my browser, go to /settings,
and tell me whether the "Email digests" toggle is visible. Do not click
anything other than navigation links, and do not submit any forms.
```

Three habits that pay off from the docs' own guidance:

1. **Name the outcome and the limit in the same sentence.** "Tell me whether X" plus "do not submit" keeps the agent in read mode. GitHub's example prompt for testing an app explicitly says not to submit real credentials or change data.
2. **Start on a host you own.** `localhost` or a staging URL is a much safer first target than a SaaS dashboard you are signed in to with admin rights.
3. **Watch the first runs.** Since Browser Use 0.2.1 the agent's tabs are session-scoped and grouped in your visible browser, so you can see each navigation and stop the session if it heads somewhere you did not intend.

A typical verification loop after a code change looks like this:

```text
# Copilot CLI 1.0.128
I just changed the validation on the signup form in src/routes/signup.tsx.
Start the dev server with `npm run dev`, wait for it to be ready, then use
the browser to open the signup page, enter "not-an-email" in the Email
field, click Sign up, and report the exact validation message shown.
Do not use any real email address.
```

Here the agent combines its shell tool (start the server), the browser (drive the page), and the file context (it knows what you changed). That combination is the actual reason to use browser use from the CLI rather than a separate browser bot.

## Site approvals: allow once, always allow, or block

Access is decided per origin inside the extension, not in the CLI. When the agent tries to open a site you have not decided on, the extension shows an approval popup. You can allow it, set the domain to always allow, or block it. Sites you have blocked never load, and sites on your always-allow list load without asking.

The extension's settings page, reached from its popup, is where you manage those per-origin rules, the default permission level, and experimental features. GitHub has not published the names of the permission levels, so check the settings page itself rather than relying on screenshots in third-party posts.

Two practical rules:

- **Keep the default at "ask".** Setting the default to allow removes the one prompt that tells you the agent is about to touch a new domain.
- **Pre-allow your dev origins only.** `http://localhost:5173` and your staging host are reasonable always-allow entries. Your bank, your cloud console, and your email are not.

Since 1.0.124, [Assisted Permissions](/2026/11/how-to-turn-on-copilot-assisted-permissions-and-block-allow-all/) can "ask for approval less often for routine read-only MCP calls and interactions within an app or browser page you've authorized". That reduces CLI-side prompts after you have approved a page. It does not replace the extension's per-origin approval, which is a separate gate.

## Deny it for a session, or turn it off for everyone

Because browser use is exposed as an MCP server from a bundled plugin, the CLI's normal tool permissions apply. Find the server name with `/mcp list`, then:

```bash
# Copilot CLI 1.0.128: replace SERVER-NAME with what /mcp list printed
# Deny every browser tool for this session, even if approved before
copilot --deny-tool='SERVER-NAME'

# Or keep the server from starting at all for this session
copilot --disable-mcp-server=SERVER-NAME
```

Deny rules beat allow rules, saved approvals, and `--allow-all`, so this is a reliable way to run a session that must not touch the browser, for example when you hand the terminal to a script.

For an organization, the switch is `features.browserUse` in [enterprise managed settings](https://docs.github.com/en/copilot/reference/enterprise-administrators/enterprise-managed-settings), next to the existing `features.computerUse`:

```json
{
  "features": {
    "browserUse": false,
    "computerUse": false
  }
}
```

With `false`, users cannot enable browser use. `true`, or leaving the key out, lets each user decide. Per the 1.0.113 changelog entry, administrators can disable it "including in running sessions", so a policy change does not wait for users to restart. For a server-managed rollout the file is `copilot/managed-settings.json` in your enterprise's `.github-private` repository; the [managed settings walkthrough](/2026/08/copilot-mcp-allowlists-enterprise-managed-settings/) covers the setup and the propagation delay.

If you want the feature available but not unattended, pair it with `permissions.disableBypassPermissionsMode` set to `"disable"` in the same file. That blocks the allow-all mode, which is the mode that would otherwise skip CLI-side tool prompts.

## Gotchas and known issues

**The plugin is enabled, but the agent never opens the browser.** Check `node --version` first. Then confirm you started a new session after enabling the plugin. Then run `/browser-use:doctor`. Those three account for most "nothing happens" reports.

**Headless and embedded sessions do not load it.** [github/copilot-cli#5613](https://github.com/github/copilot-cli/issues/5613) reports that `copilot --headless --stdio`, the protocol some IDE integrations embed, starts sessions without the built-in `browser-use` and `computer-use` plugins even when `copilot plugin list` shows them enabled. Browser use is for interactive local sessions; do not design CI around it. For scheduled or pipeline runs, use Playwright or a [dynamic workflow run from CI](/2026/10/how-to-define-a-github-copilot-cli-dynamic-workflow-and-run-it-from-ci/) against a headless browser.

**Approvals fail with `APPROVAL_UNAVAILABLE` in Vivaldi, Brave, Arc or Opera.** Only Chrome and Edge are supported. [github/copilot-cli#5538](https://github.com/github/copilot-cli/issues/5538) shows why other Chromium browsers half-work: the connection succeeds, but the approval popup uses `chrome.action.openPopup()`, which throws "Browser window has no toolbar" in browsers that replace Chromium's toolbar. The reporter's workaround is to add per-origin allow rules in the extension settings ahead of time, which loses on-demand approval.

**Windows activation fails on a profile path with non-ASCII characters.** [github/copilot-cli#5603](https://github.com/github/copilot-cli/issues/5603) documents two encoding bugs on a non-UTF-8 console code page: a misleading "Browser setup belongs to another installation." error, and a native host launcher that passes a corrupted module path to Node, which then exits with `MODULE_NOT_FOUND`. Re-running `/browser-use:activate` does not help. Until it is fixed, the reliable workaround is a profile path without non-ASCII characters.

**It is your real session.** Whatever you are signed in to, the agent can reach after you approve the origin. Close tabs for sensitive accounts, keep the per-origin default at ask, and never let it type real credentials. The docs also warn that pages can show sensitive information, including about other people, which then lands in the model's context.

**Pages with their own agent tools are still clicked through.** [github/copilot-cli#5765](https://github.com/github/copilot-cli/issues/5765) notes the CLI does not use a page's WebMCP tools and drives the UI instead. If you control the app, an MCP server or a CLI command is still the more precise channel.

## In VS Code, JetBrains and the Copilot app

The same extension serves the other clients, with a different switch in each, per the [IDE how-to](https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/use-copilot-agents/browser-use):

- **VS Code:** open **Settings**, search for `browser use`, and enable **Browser Use: Enabled**. The [November VS Code releases changelog](https://github.blog/changelog/2026-12-04-github-copilot-in-visual-studio-code-november-2026-releases/) adds that it works with the default Chrome or Edge, including signed-in sessions.
- **JetBrains:** **Settings > GitHub Copilot > Chat**, turn on **Enable Browser Use**, and start a new chat session.
- **GitHub Copilot app:** computer use must be enabled before browser use can be.

Browser use and computer use can run in the same task, which is the combination to reach for when a flow crosses from a web page into a native app, such as a download that opens in a desktop tool.

The practical position today: browser use is the fastest way to let Copilot CLI check its own web changes in a real, signed-in browser, as long as you keep it on interactive local sessions, approve origins one at a time, and leave unattended browser automation to tools built for CI.

## Sources

- [Let GitHub Copilot interact with your browser (changelog, 2026-11-17)](https://github.blog/changelog/2026-11-17-let-github-copilot-interact-with-your-browser/)
- [About browser use (GitHub Docs)](https://docs.github.com/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/browser-use)
- [Using browser use in Copilot CLI (GitHub Docs)](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli/browser-use)
- [Using browser use in your IDE (GitHub Docs)](https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/use-copilot-agents/browser-use)
- [Enterprise managed settings reference](https://docs.github.com/en/copilot/reference/enterprise-administrators/enterprise-managed-settings)
- [Copilot CLI changelog](https://github.com/github/copilot-cli/blob/main/changelog.md)
- Issues [#5389](https://github.com/github/copilot-cli/issues/5389), [#5538](https://github.com/github/copilot-cli/issues/5538), [#5603](https://github.com/github/copilot-cli/issues/5603), [#5613](https://github.com/github/copilot-cli/issues/5613), [#5765](https://github.com/github/copilot-cli/issues/5765)
