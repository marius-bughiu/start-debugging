---
title: "Fix: Claude Code sandbox on Linux breaks after 2.1.346 starts using the system bwrap and socat"
description: "Since Claude Code 2.1.346, the Linux sandbox prefers the system bwrap and socat over copies earlier on PATH. Pin yours with sandbox.bwrapPath in managed settings."
pubDate: 2026-12-26
template: "error-page"
tags:
  - "claude-code"
  - "ai-agents"
  - "errors"
  - "sandboxing"
  - "linux"
  - "bubblewrap"
---

**Short answer:** Claude Code 2.1.346 (December 11, 2026) stopped honouring `PATH` order for its Linux sandbox helpers. If your distribution has its own `bwrap` or `socat`, Claude Code starts that one, even when a newer or patched copy comes first on `PATH`. Either bring the system package up to date, or name your copy by absolute path in `/etc/claude-code/managed-settings.json` with `sandbox.bwrapPath` and `sandbox.socatPath`. Those two keys are ignored in `~/.claude/settings.json` and in project settings. Restart Claude Code, then check `/sandbox` before trusting it, because a sandbox that can't start leaves commands running unsandboxed by default.

How this was checked: the behaviour comes from the Claude Code changelog and documentation, the published source of `@anthropic-ai/sandbox-runtime` 0.0.84, and the bug reports linked below. The commands and settings here were not run on a Linux machine, so treat the diagnostic steps as a guide rather than a recorded session.

## The errors you may see

There is no single message for this change. What you get depends on how the system copy differs from the one you used before. These are the most likely ones:

```text
# System bubblewrap is old (reported on 0.4.0, RHEL 8)
bwrap: Can't create file at /home/<user>/.npmrc: Permission denied

# System bubblewrap is stopped by Ubuntu's AppArmor rules
bwrap: setting up uid map: Permission denied
bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted
apply-seccomp: write /proc/self/setgroups (nested userns is capability-restricted; caller must provide CAP_SYS_ADMIN): Permission denied

# An override points at a file that isn't there or isn't executable
bubblewrap (bwrap) not executable at /opt/admin/bwrap
socat not executable at /opt/admin/socat
```

All of these can have other causes. The clue that points at this change is timing: the sandbox worked on 2.1.345 or earlier, broke after an update, and you have more than one `bwrap` or `socat` installed.

You may also see no error at all. If the sandbox fails its startup check, the [settings reference](https://code.claude.com/docs/en/settings-reference#sandbox-enabled) says Claude Code runs commands unsandboxed unless `failIfUnavailable` is set. In that case the symptom is `/sandbox` showing only the **Dependencies** tab, or `/status` listing `Sandbox not running`.

## Why the update changed which binary runs

Bash sandboxing on Linux and WSL2 depends on two external programs. `bwrap` (bubblewrap) builds the namespace with the restricted view of your filesystem. `socat` relays traffic between that namespace and Claude Code's filtering proxy, which is how allowed hosts stay reachable.

The [2.1.346 changelog](https://code.claude.com/docs/en/changelog) marks the change as breaking:

> Linux: Changed (breaking) the sandbox to start your system's `bwrap` and `socat` even if others come first on `PATH`

The entry gives no reason. A plausible one is that a tool that enforces a sandbox should not be picked by a variable that a shell profile or a project environment can change.

One caution about the docs. As of today, the settings reference still describes the default for both keys as finding the program "on `PATH`". That matches the old behaviour, and it leaves out the new preference. Neither page lists which directories count as the system's, so don't assume that `/usr/local/bin` does or doesn't.

## Who is affected

You only notice this if two copies exist and they behave differently. The common cases:

| Setup | Before 2.1.346 | From 2.1.346 |
| --- | --- | --- |
| Nix package on Ubuntu, Debian or Fedora | bubblewrap and socat from the Nix store | The distribution's copies, if installed |
| Homebrew on Linux ahead of `/usr/bin` | Homebrew's current release | The distribution's older package |
| Conda, mise or a self-built copy in `~/bin` | Your copy | The distribution's copy |
| A wrapper script named `bwrap` that adds flags | The wrapper | The real binary, without your flags |
| Only the distribution's packages installed | The distribution's copies | No change |

The Nix case is easy to miss, because you never touched `PATH` yourself. The [nixpkgs package](https://github.com/NixOS/nixpkgs/blob/master/pkgs/by-name/cl/claude-code/package.nix) wraps the `claude` binary and adds its own `bubblewrap` and `socat` to the front of `PATH`. That is exactly the arrangement this release overrides.

The version gap can be large. Homebrew currently offers bubblewrap 0.13.1. Ubuntu 24.04 packages 0.9.0, Ubuntu 22.04 packages 0.6.1, Debian 11 packages 0.4.1, and RHEL 8 tops out at 0.4.0 according to [issue #105443](https://github.com/anthropics/claude-code/issues/105443).

## Minimal repro

Any Linux machine where these two lines disagree is a candidate:

```bash
# Claude Code 2.1.346 or later, Linux or WSL2
type -a bwrap socat
for b in $(type -ap bwrap); do printf '%s: ' "$b"; "$b" --version; done
```

If `type -a` lists something like `/home/linuxbrew/.linuxbrew/bin/bwrap` first and `/usr/bin/bwrap` second, 2.1.345 used the first and 2.1.346 uses the second.

If you installed Claude Code through Nix, your shell won't show the extra entries, because the wrapper adds them only for the `claude` process. Read the wrapper instead:

```bash
# Nix wrapper for claude: look for the bubblewrap and socat store paths
grep -aoE '/nix/store/[^:"]*(bubblewrap|socat)[^:"]*' "$(readlink -f "$(command -v claude)")" | sort -u
```

To see what a session really starts, ask Claude to run `sleep 60`, then look from a second terminal:

```bash
# Run outside Claude Code while a sandboxed command is active
for p in $(pgrep -x bwrap); do sudo readlink "/proc/$p/exe"; done
```

An empty result while the command is running suggests it is not sandboxed at all.

## Fix 1: update the system package

If you have no special reason to use a private copy, make the system one good enough and stop maintaining two.

```bash
# Debian or Ubuntu
sudo apt-get update
sudo apt-get install bubblewrap socat
```

Restart Claude Code afterwards. Dependencies are checked at startup.

What counts as good enough? The sandbox runtime's source sets the line at bubblewrap 0.5.0. Below that it adds a warning rather than an error, because read-deny entries and credential masks that point at a pipe, socket or device node can't be applied. The rest of the sandbox still works.

The failure in issue #105443 came from that same limitation. On 0.4.0, masking one credential file twice aborted every Bash call. A Claude Code team member replied that the duplicate was removed in 2.1.299, so on 2.1.346 or later that particular error should not return just because you are back on 0.4.0. If it does, look for the same file listed twice in `sandbox.credentials.files`.

## Fix 2: pin your own copy in managed settings

When you need a specific build, name it explicitly. Create or edit `/etc/claude-code/managed-settings.json`:

```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "bwrapPath": "/opt/admin/bwrap",
    "socatPath": "/opt/admin/socat"
  }
}
```

If the file already holds other policy, put this in a separate file such as `/etc/claude-code/managed-settings.d/30-sandbox-binaries.json`. Claude Code [merges that directory](https://code.claude.com/docs/en/managed-settings) in alphabetical order after the main file.

Four rules decide whether this works:

- **Managed scope only.** Both keys are read from managed settings, so you need root on the machine. Adding them to `~/.claude/settings.json` has no effect.
- **Absolute paths only.** Claude Code drops a relative path and goes back to its normal lookup. Don't use `~` or an environment variable.
- **A wrong path is an error.** In the runtime source, an override that isn't executable is reported as `not executable at <path>`. It does not fall back to another copy.
- **Each key stands alone.** If only `bwrap` needs pinning, leave `socatPath` out.

If your organization also pushes settings from the claude.ai console or through device management, the local file still counts for these keys. By default Claude Code uses only the highest-ranked managed source, but [the two binary paths are on the list of exceptions](https://code.claude.com/docs/en/managed-settings#keys-read-from-every-admin-source) that it reads from every admin source.

Keep the pinned files in a directory that only root can write to. This program enforces the sandbox, so a copy under your home folder could be replaced by the very processes it is meant to contain.

For Nix, avoid pinning a raw `/nix/store/<hash>-bubblewrap-...` path by hand. It changes with every update and can be garbage-collected. Point at a stable profile link, or generate the managed settings file from your Nix configuration so that both change together.

## Fix 3: give the system bwrap an AppArmor profile

Ubuntu restricts unprivileged user namespaces, and AppArmor grants the exception by file path. That has an awkward effect here: a profile you wrote for a private `bwrap` does nothing for `/usr/bin/bwrap`, which is the one now being started.

Check whether the restriction is on:

```bash
# 1 means unprivileged user namespaces are restricted
sysctl kernel.apparmor_restrict_unprivileged_userns
```

If it returns `1`, the [troubleshooting page](https://code.claude.com/docs/en/sandbox-troubleshooting#add-an-apparmor-profile-for-bubblewrap) has a profile for `/usr/bin/bwrap`. If you go with Fix 2 instead, the profile must name the path you pinned.

Look at what is already installed before you add anything:

```bash
ls /etc/apparmor.d/ | grep -i bwrap
```

Ubuntu 26.04 ships `/etc/apparmor.d/bwrap-userns-restrict`, which already defines a profile called `bwrap`. According to [issue #105194](https://github.com/anthropics/claude-code/issues/105194), it takes over from the documented one, and the result is the `apply-seccomp` error shown above. One commenter there kept Ubuntu's profile and got the sandbox working by copying `bwrap` to a new root-owned path, writing a profile for that path, and setting `sandbox.bwrapPath` to it. If you try that, refresh the copy when the `bubblewrap` package gets a security update.

## Make the next break visible

The worst outcome of this change isn't an error. It's a session that quietly lost its sandbox while auto-allow is on. Two settings prevent that:

```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false
  }
}
```

With `failIfUnavailable`, Claude Code exits at startup when the dependency check fails. If the sandbox passes that check and then fails to initialize, it refuses sandboxed commands. With `allowUnsandboxedCommands` set to `false`, Claude can't retry a failed command outside the sandbox. Both keys work in user settings, so you don't need root for this part.

This matters because fallback has been reported mid-session too. In [issue #113490](https://github.com/anthropics/claude-code/issues/113490), still open, a user describes repeated sandbox failures followed by commands running unsandboxed, with a notice that only the model could see.

After any fix, confirm the result. Open `/sandbox` and check that it shows more than the **Dependencies** tab, then ask Claude to run a command that should fail:

```bash
# Should fail when the sandbox is on and ~ is not in allowWrite
touch ~/sandbox-check
```

If the file appears, commands are not being contained. Delete it and go back to `/status`.

## Lookalikes with a different cause

- **`bwrap: Can't mount proc on /newroot/proc`** comes from running inside an unprivileged container, whichever `bwrap` is used. See `sandbox.enableWeakerNestedSandbox`, and read its warning first.
- **`npm ci` fails on Claude Code's own package** after the same update. 2.1.346 also made Claude Code's program read-only in the sandbox. The changelog says to install or update that package outside it.
- **`git clone` fails with `Operation not permitted` on macOS.** macOS doesn't use bubblewrap. That one is covered by [the new `allowNewRepositories` setting](/2026/12/claude-code-2-1-346-sandbox-allownewrepositories-git-clone-on-macos/).
- **`CONNECT tunnel failed, response 403`** means the proxy is working and the host isn't allowed. Changing `socat` won't help.

## Related

- [Let sandboxed Bash run without permission prompts in Claude Code](/2026/11/how-to-let-sandboxed-bash-run-without-permission-prompts-in-claude-code/)
- [Stop Claude Code writing outside the repo](/2026/11/how-to-stop-claude-code-writing-outside-the-repo-with-blockwritesoutsideworkingdirectories/)
- [Lock down a coding agent's network egress with a strict host allowlist](/2026/07/how-to-lock-down-a-coding-agents-network-egress-with-a-strict-host-allowlist/)
- [Run coding agents in disposable VMs and containers](/2026/09/run-coding-agents-in-disposable-vms-and-containers/)

## Sources

- [Claude Code changelog](https://code.claude.com/docs/en/changelog), entries for 2.1.133 (which added both keys) and 2.1.346
- [Settings reference: `sandbox.bwrapPath` and `sandbox.socatPath`](https://code.claude.com/docs/en/settings-reference#sandbox-bwrappath)
- [Troubleshoot Bash sandboxing](https://code.claude.com/docs/en/sandbox-troubleshooting)
- [Managed settings](https://code.claude.com/docs/en/managed-settings)
- [`@anthropic-ai/sandbox-runtime` on npm](https://www.npmjs.com/package/@anthropic-ai/sandbox-runtime), version 0.0.84, `linux-sandbox-utils.js`
