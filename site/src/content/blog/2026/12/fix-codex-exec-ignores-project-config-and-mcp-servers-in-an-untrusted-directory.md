---
title: "Fix: codex exec Ignores Project Config and MCP Servers in an Untrusted Directory (--trust)"
description: "Since Codex CLI 0.169.0, codex exec keeps .codex/config.toml, project MCP servers, hooks and rules disabled in any directory you have not trusted, even with --sandbox workspace-write, and only prints a warning. How to fix it with codex exec --trust or a [projects] entry in ~/.codex/config.toml, how the trust key is chosen (repo root, worktrees, Windows), why required = true does not save you, and how to do it safely in CI."
pubDate: 2026-12-10
template: "error-page"
tags:
  - "ai-agents"
  - "codex"
  - "mcp"
  - "ci"
  - "security"
---

**Short answer:** starting with Codex CLI 0.169.0 (released 2026-11-13, current is 0.175.0), `codex exec` does not load anything from a project's `.codex/` folder (project `config.toml`, the MCP servers it declares, hooks, exec policy rules) unless that project is marked trusted in your **user-level** `~/.codex/config.toml`. Passing `--sandbox workspace-write` no longer implies trust. Run `codex exec --trust "<prompt>"` once in the repo (or add `[projects."/abs/path/to/repo"]` with `trust_level = "trusted"` to `$CODEX_HOME/config.toml`) and the project layer loads again. `--trust` refuses projects explicitly marked `untrusted` and cannot be combined with `--ignore-user-config`.

The symptom is easy to misread because nothing fails. The run exits 0, the agent just behaves as if your project config does not exist: a different model, a different `approval_policy`, none of the repo's MCP tools, none of its hooks. The only clue is one line on stderr:

```text
warning: Untrusted project-local configuration is disabled. Run `codex exec --trust` to allow project configuration and MCP servers for this and future chats in the project, including MCP commands outside the sandbox. Explicitly untrusted projects must have their trust setting updated first.
```

If your CI captures only stdout, or pipes `--json` output into another tool, you will never see it.

## What changed in 0.169.0

Project trust is not new in Codex. The interactive TUI has asked "Do you trust the files in this folder?" for a long time, and the answer lands in your user config as a `[projects."<path>"]` table. The [Codex config docs](https://developers.openai.com/codex/config-basic) state the rule plainly: project `.codex/config.toml` files are read only for trusted projects, and an untrusted project still gets your user and system config, including user-level hooks and rules.

`codex exec` has no prompt to ask that question. Before 0.169.0 the embedded app server that `codex exec` drives could treat an explicit working directory as an implicit grant when the sandbox was writable, so `codex exec --sandbox workspace-write` in a fresh checkout quietly loaded the project's `.codex/config.toml` and started its MCP servers. [PR #60041](https://github.com/openai/codex/pull/60041), "Require explicit project trust in non-interactive runs", closed that path. The [0.169.0 release notes](https://github.com/openai/codex/releases/tag/rust-v0.169.0) summarize it as: `codex exec` keeps project configuration and MCP servers disabled in untrusted directories, even with `--sandbox workspace-write`, and `--trust` on `codex exec` or `codex review` saves project trust explicitly.

The reasoning is the same one behind Codex ignoring `model_provider` in project config (covered in [running Codex CLI against Vertex AI](/2026/11/how-to-run-codex-cli-against-google-cloud-vertex-ai/)): a repository you just cloned should not get to decide what your agent runs. A project-level `[mcp_servers.x]` entry with `command = "..."` is arbitrary code that runs as your user, and stdio MCP servers run **outside** the Codex sandbox. That is why the flag's help text spells it out: "Save trust for this project and future chats, including MCP commands outside the sandbox."

## A minimal repro

Take any git repository with a project config that declares an MCP server:

```toml
# repo/.codex/config.toml  (Codex CLI 0.169.0+)
model = "gpt-5.5"
approval_policy = "never"

[mcp_servers.docs]
command = "npx"
args = ["-y", "@acme/docs-mcp@1.4.0"]   # placeholder: any stdio MCP server
required = true
```

Run a headless task from a directory you have never opened in the TUI:

```bash
# Codex CLI 0.169.0 - 0.175.0, fresh CODEX_HOME or a never-trusted repo
cd repo
codex exec --sandbox workspace-write "List the tools you have from the docs MCP server"
```

On 0.168.0 and earlier this started `docs` and used `gpt-5.5`. On 0.169.0 and later the project layer is loaded but marked disabled, the warning above goes to stderr, the run uses whatever your user config says, and the agent answers that it has no such tools.

Note the `required = true`. You might expect it to turn a missing server into a hard failure. It does not, because the server is not missing from a config that loaded; the whole layer that declares it is disabled. Codex's own integration test (`codex-rs/exec/tests/suite/mcp_required_exit.rs`) pins exactly this: the same required, broken server fails the run with exit code 1 when it lives in user config, but moving it into an untrusted project's `.codex/config.toml` and running with `--sandbox workspace-write` succeeds, with only the trust warning on stderr.

These behaviours come from reading the Codex source at tag `rust-v0.175.0` and the tests added in #60041. The commands in this post were not executed for this article.

## Fix 1: `codex exec --trust`

The direct fix is the flag the warning names:

```bash
# Codex CLI 0.169.0+
cd repo
codex exec --trust --sandbox workspace-write "List the tools you have from the docs MCP server"
```

What `--trust` actually does, per `codex-rs/exec/src/lib.rs`:

1. Loads your config once to find the project trust decision for the working directory.
2. If the project has **no** saved decision, it writes `trust_level = "trusted"` for the project's trust key into your user config file, then loads the real config with the project layer enabled.
3. If the project is already trusted, it does nothing extra.
4. If the project is explicitly `untrusted`, it stops with `<path> is marked as untrusted. Update its trust setting first.` and exits non-zero. `--trust` never overrides a "no".

Two consequences people trip over:

- **It persists.** The grant goes into `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`) and applies to "this and future chats", including interactive TUI sessions. It is written even when you also pass `--ephemeral`, which only stops session transcripts from being saved.
- **It needs your user config.** `--trust --ignore-user-config` fails immediately with `--trust cannot be combined with --ignore-user-config: saved project trust decisions must be checked`. If you use `--ignore-user-config` to get a clean, reproducible run, you have also opted out of project config. Pick one.

`--trust` is a global flag on `codex exec`, so it also works after `resume` and `review`, and the top-level `codex review --trust` accepts it as well.

## Fix 2: write the trust entry yourself

`--trust` is a convenience for one edit to TOML you can make by hand. This is the right choice when you provision machines, bake images, or simply want the decision reviewed in a dotfiles repo rather than created as a side effect of a run:

```toml
# ~/.codex/config.toml  (user level, Codex CLI 0.169.0+)
[projects."/Users/you/src/acme-api"]
trust_level = "trusted"

[projects."/Users/you/src/some-random-clone"]
trust_level = "untrusted"
```

The [configuration reference](https://developers.openai.com/codex/config-reference) documents `projects.<path>.trust_level` with the two values `trusted` and `untrusted`. Putting this table in a project's own `.codex/config.toml` does nothing useful, for the obvious reason: a repository cannot vouch for itself.

To revoke trust, delete the table or flip it to `untrusted`. To undo a project you accidentally marked `untrusted` (so that `--trust` will work again), you have to edit the file; there is no CLI flag that downgrades a "no" to a "yes".

## Which path is the trust key

The most common "I trusted it and it still warns" case is a mismatch between the path you trusted and the path Codex looks up. The loader in `codex-rs/config/src/loader/mod.rs` resolves it like this:

- **Git repositories use the main repository root.** Codex walks up from the working directory and, for linked worktrees, follows the `.git` file back to the main repository, without calling `git`. Trusting `/src/acme-api` therefore covers `/src/acme-api/services/billing` and every `git worktree` of that repository, wherever the worktree directory lives. This matters if you use agent worktrees heavily.
- **Outside git, it uses the nearest project root marker.** The default `project_root_markers` list is `[".git"]`; if you set your own markers in user config, the nearest directory containing one of them becomes the key. With no marker at all, the key is the working directory itself.
- **Saved decisions are checked from the inside out.** An explicit entry for the exact working directory wins, then the project root, then the repository root. So a `trusted` repo can still contain a subfolder you marked `untrusted`.
- **Paths are canonicalized.** Symlinks are resolved, and both the canonical and the original spelling are checked. On Windows the keys are compared lowercased, and UNC prefixes are stripped where possible, so `C:\Src\Acme` and `c:\src\acme` are the same project.

When `--trust` creates an entry, it writes the repository root (or project root) key, not the subdirectory you ran from. If you are hand-writing entries for a monorepo, trust the repository root unless you specifically want per-folder decisions.

## Doing it safely in CI

On an ephemeral GitHub Actions runner, nothing is ever trusted: `CODEX_HOME` starts empty on every job. That is precisely why CI pipelines broke after upgrading to 0.169.0, and why the fix has to be part of the job.

```yaml
# .github/workflows/codex-task.yml  (Codex CLI 0.175.0)
jobs:
  codex:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v4
      - run: npm install -g @openai/codex@0.175.0
      - name: Run Codex with project config
        env:
          OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
        run: |
          codex exec --trust --sandbox workspace-write \
            "Run the test suite and summarize failures" 2> codex-stderr.log
          if grep -q "Untrusted project-local configuration is disabled" codex-stderr.log; then
            echo "::error::Codex ran without project config"; exit 1
          fi
```

The `grep` guard is cheap insurance: if someone later adds `--ignore-user-config`, changes `CODEX_HOME`, or the trust key resolves differently in a new checkout layout, the job fails loudly instead of silently running a different agent.

Now the part that the convenience flag makes too easy to skip. Trusting the checkout means **trusting whoever wrote the commit you checked out**. On a workflow triggered by `push` to your own branches that is you. On `pull_request_target`, an `issue_comment` that checks out a PR head, or anything else that runs fork code with secrets, `--trust` lets the PR author add a `.codex/config.toml` with an MCP server whose `command` runs outside the sandbox, on a runner holding your `OPENAI_API_KEY`. For those triggers, do not pass `--trust`. Either keep the agent configuration in the workflow itself (a `$CODEX_HOME/config.toml` written by a step from a file on your default branch), or run untrusted code in an isolated environment as described in [running coding agents in disposable VMs and containers](/2026/09/run-coding-agents-in-disposable-vms-and-containers/). The same reasoning applies to any agent with repo-defined hooks; [fail-closed vs fail-open hooks](/2026/10/fail-closed-vs-fail-open-hooks-for-coding-agent-guardrails/) covers why a guardrail defined in the repo under review is not a guardrail.

A pattern that keeps both properties: write the MCP servers you actually need into the runner's user config, which is always loaded regardless of trust, and leave the project unprivileged:

```bash
# CI step, Codex CLI 0.169.0+: user-level config is loaded even in untrusted projects
mkdir -p "$CODEX_HOME"
cp .github/codex/config.toml "$CODEX_HOME/config.toml"   # from a protected path
codex exec --sandbox workspace-write "Summarize this PR"
```

Here `.github/codex/config.toml` should come from your default branch (for example via a separate `actions/checkout` of `main` into another path), not from the PR head.

## Other ways to hit the same warning

- **You trusted the repo, but run from a copy.** CI caches, `cp -r` into `/tmp`, or a Docker bind mount at `/workspace` all produce a different absolute path, hence a different key. Trust the path the job actually runs in, or use `--trust` in the job.
- **`CODEX_HOME` differs between runs.** The trust entry lives in `$CODEX_HOME/config.toml`. A wrapper script, an IDE extension, or a container that sets `CODEX_HOME` reads a different file than your shell.
- **Managed configuration marks it untrusted.** If your organization ships managed config, an `untrusted` decision there wins, and the error text says "If that setting is managed by your organization, contact your administrator." Editing your own file will not help.
- **Only some keys are missing.** If the project is trusted but `model_provider`, `model_providers`, `profile`, `profiles`, `notify` or `otel` still seem ignored, that is a different rule: those keys are user-level only and Codex warns about them separately at startup.
- **MCP servers come from somewhere else.** Servers declared in user config load in every directory. If a tool is present in one repo and not another, check whether it was declared at user level or project level before blaming trust. For writing such a server, see [building an MCP server in TypeScript that wraps a CLI](/2026/04/how-to-build-an-mcp-server-in-typescript-that-wraps-a-cli/).

Comparable mechanisms exist in other agents: Claude Code asks for workspace trust before running project hooks and `.mcp.json` servers, and [running Claude Code headless in a GitHub Action](/2026/05/how-to-run-claude-code-in-a-github-action-for-autonomous-pr-review/) has the same "who wrote this config" question. Codex 0.169.0 simply made the non-interactive answer explicit instead of inferring it from the sandbox mode.

## Sources

- [openai/codex PR #60041: Require explicit project trust in non-interactive runs](https://github.com/openai/codex/pull/60041)
- [Codex CLI 0.169.0 release notes](https://github.com/openai/codex/releases/tag/rust-v0.169.0)
- [`codex-rs/exec/src/cli.rs` at rust-v0.175.0](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/exec/src/cli.rs) (the `--trust` flag)
- [`codex-rs/config/src/loader/mod.rs` at rust-v0.175.0](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/config/src/loader/mod.rs) (trust key resolution and the disabled-layer message)
- [`codex-rs/git-utils/src/trust.rs` at rust-v0.175.0](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/git-utils/src/trust.rs) (worktrees resolve to the main repository)
- [Codex config basics](https://developers.openai.com/codex/config-basic) and [configuration reference](https://developers.openai.com/codex/config-reference)
