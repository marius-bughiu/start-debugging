---
title: "Aspire 17 configuration sources: one Git-hosted aspire.config.json for team templates, feeds and agent skills"
description: "Aspire 17 can read a shared aspire.config.json from a Git repository and apply its templates, NuGet integration feeds and agent skill sources to new apps. How ASPIRE_INIT_SOURCE_URL works, what gets persisted, how to pin a commit, and how to opt out."
pubDate: 2026-12-08
tags:
  - "aspire"
  - "dotnet"
  - "dotnet-11"
  - "ai-agents"
---

On December 3, 2026 the Aspire team published [Give your team a paved path with Aspire configuration sources](https://devblogs.microsoft.com/aspire/aspire-configuration-sources/), covering a feature that shipped with Aspire 17.0 (released November 17). A platform team can now keep a single `aspire.config.json` in a Git repository, and every developer who points the Aspire CLI at it gets the same templates, private integration feeds and agent skill marketplaces when running `aspire new` or `aspire init`. The last Aspire 17 change we covered was [`dotnet test` running MTP AppHost tests again in 17.0.1](/2026/12/aspire-17-0-1-dotnet-test-runs-mtp-apphost-tests-again/); this one is about onboarding rather than testing.

## What goes into the shared file

The [config sources guide](https://aspire.dev/extensibility/config-sources/) defines three optional sections, each a map of named entries:

```json
{
  "templateSources": {
    "contoso": {
      "repository": "https://github.com/contoso/aspire-templates.git",
      "ref": "<full 40-character commit id>",
      "path": "templates"
    }
  },
  "integrationSources": {
    "contoso": {
      "source": "https://packages.contoso.com/nuget/v3/index.json",
      "patterns": [ "Contoso.Hosting.*" ]
    }
  },
  "skillSources": {
    "contoso": {
      "repository": "https://github.com/contoso/aspire-skills.git",
      "ref": "<full 40-character commit id>",
      "marketplace": "contoso",
      "plugins": [ "aspire" ]
    }
  }
}
```

`templateSources` shows up in the template picker for `aspire new`, `integrationSources` is searched by `aspire add` alongside nuget.org, and `skillSources` is what `aspire agent init` registers with your coding agent. Skill and integration entries are copied into the app's local `aspire.config.json`; template sources are only used at creation time. The shared file cannot itself declare a `configSource` key, so sources do not chain.

## Pointing the CLI at it

Discovery is driven by environment variables, not a flag:

```bash
export ASPIRE_INIT_SOURCE_URL='https://github.com/contoso/aspire-config.git'
export ASPIRE_INIT_SOURCE_REF='main'   # optional: branch or full commit id
aspire new
```

`ASPIRE_INIT_SOURCE_URL` must be a Git repository URL (HTTPS, SSH, or an absolute local path), not a raw JSON link. `ASPIRE_INIT_SOURCE_PATH` overrides the default file path of `aspire.config.json`. Private repositories use your existing Git credential helper, so non-interactive runs in CI need credentials configured up front. Because a shell variable dies with the terminal, the post recommends setting it through onboarding scripts or device management.

Before anything is applied, the CLI shows the source and a trust warning that content from it can run code on your machine. Neither `--yes` nor `--use-config-source` suppresses that warning, which is the right call given that a skill marketplace directly shapes what an agent does in your repo.

## What gets recorded, and how to back out

Accepting writes a `configSource` object into the app's `aspire.config.json` with `repository`, `path`, `ref` and `appliedVersion` (the Git blob last applied). Declining records an opt-out so the CLI stops asking for that app. Existing apps can join with `aspire update --use-config-source` and pull later changes with `aspire update --config-source`.

Two details matter for anyone running this at a company:

- A branch name or tag is not a content pin. If you want reproducibility, set `ref` to a full commit id, both on the config source and on each template and skill entry. A NuGet feed URL plus patterns is never a pin; rely on package signing and feed controls for that.
- Opting out later (`"configSource": { "optOut": true }`) only stops refreshes. It does not remove feeds already written, uninstall agent plugins or undo generated code.

For teams already maintaining internal Aspire hosting packages and agent instructions, this turns a wiki page of setup steps into one reviewed file in Git. Protect that repository like you would a build pipeline, because it effectively is one.
