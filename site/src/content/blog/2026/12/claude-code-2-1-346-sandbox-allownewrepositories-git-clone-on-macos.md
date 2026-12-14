---
title: "Claude Code 2.1.346: sandbox.allowNewRepositories lets a sandboxed git clone work on macOS"
description: "Claude Code 2.1.346 adds sandbox.allowNewRepositories, a macOS-only setting that lets sandboxed commands clone or create a Git repository in a new folder inside your project. Here is what it unblocks, where it applies, and what it costs."
pubDate: 2026-12-14
tags:
  - "claude-code"
  - "sandboxing"
  - "ai-agents"
  - "git"
---

Claude Code 2.1.346, released on December 11 2026, ships a small setting that removes one of the more confusing sandbox failures on macOS. The [release notes](https://github.com/anthropics/claude-code/releases/tag/v2.1.346) describe it in one line: with `sandbox.allowNewRepositories` on, "sandboxed commands can clone or create git repositories inside your project."

## The failure it fixes

With Bash sandboxing enabled, Claude Code runs shell commands under an OS-level sandbox that can write to your working directory but not to a list of protected configuration paths. On macOS, that protection catches Git in an awkward place. A command like this, run by Claude inside your project:

```bash
git clone https://github.com/some-org/some-lib.git vendor/some-lib
```

can fail with `Operation not permitted`, even though `vendor/some-lib` sits inside a directory the sandbox is supposed to let Claude write to. The [settings reference](https://code.claude.com/docs/en/settings-reference) documents exactly that case for the default value: "on macOS, a sandboxed `git clone` into a new folder in your working directory can fail with `Operation not permitted`."

The reason is that a new repository means a new `.git` folder, and the [sandbox reference](https://code.claude.com/docs/en/sandbox-reference) treats `.git/hooks` and `.git/config` as configuration files that sandboxed writes can fail on. Those files run code later, outside the sandbox, the next time you or CI invokes Git. Blocking them is correct for your existing repository. For a fresh clone of a dependency into `vendor/`, it mostly gets in the way, and the usual workaround was adding `git` to `excludedCommands` or cloning by hand.

## Turning it on

The key lives directly under `sandbox`, not under `sandbox.filesystem`:

```json
{
  "sandbox": {
    "enabled": true,
    "allowNewRepositories": true
  }
}
```

A few constraints from the docs are worth knowing before you flip it:

- **macOS only.** Linux and WSL2 sandboxing are unaffected.
- **User or managed scope.** Put it in `~/.claude/settings.json` or in managed settings. It is not listed for project settings, so a repository cannot turn it on for itself.
- **Bounded depth.** It covers a new folder "up to two levels inside your working directory, such as `lib` or `vendor/lib`."
- **No dot folders.** "A path that starts with a dot, such as `.build/lib`, stays blocked."
- **Version floor.** It requires Claude Code v2.1.346 or later.

## What you are trading

The docs say it plainly: "Turning this key on weakens the sandbox." A freshly cloned repository brings its own `.git/config` and a hooks directory, and anything that ends up there can run the next time Git touches that folder outside the sandbox. The two-level and no-dot rules limit where that can happen, but they do not make the clone trustworthy.

A reasonable middle ground is to enable it on the machines where agents routinely vendor or scaffold repositories, and pair it with `sandbox.filesystem.denyWrite` for the `.git` folder of your main repository, which the sandbox reference already suggests as a way to lower the risk of planted Git files.

The same release also changes the sandbox on macOS and Linux to keep Claude Code's own program read-only. If your project installs Claude Code or the Agent SDK as an npm dependency, the release notes say to run `npm ci` or update that package outside the sandbox.

For the previous release in this series, see [Claude Code 2.1.333: local /code-review now follows your REVIEW.md](/2026/12/claude-code-2-1-333-local-code-review-follows-review-md/).
