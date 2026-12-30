---
title: "How to stop dotnet build and dotnet restore from ever using nuget.org"
description: "Put <clear /> in both packageSources and auditSources of a nuget.config at the repo root. Tested on .NET SDK 10 and 11 with a logging proxy: which config levels merge, why the vulnerability audit still calls nuget.org, what overrides your config, and how to make CI fail on a leak."
pubDate: 2026-12-30
tags:
  - "dotnet"
  - "nuget"
  - "dotnet-11"
  - "ci-cd"
  - "supply-chain-security"
---

**Short answer:** commit a `nuget.config` at the root of the repo with `<clear />` as the first child of `<packageSources>`, list only your own feed after it, and add a second `<clear />` inside `<auditSources>`. The first one drops the `nuget.org` entry that every machine inherits from its user-level config. The second one matters because the vulnerability audit has its own source list, and it can keep calling `api.nuget.org` after packages have stopped coming from there. A config file is only a default, though: project properties, nested configs and command-line flags can all bring nuget.org back, so if this is a security rule, block the host on the network as well.

Everything below was run on macOS with .NET SDK 11.0.100. The config merging, audit, disabled-source, blocked-host and log-check tests were repeated on 10.0.403 with the same results; the rest ran on 11.0.100 only. Each scenario started with an empty home directory. A local proxy logged every HTTPS host the SDK connected to, and a small local v3 feed called `corp` stood in for a company feed such as Nexus, Artifactory or Azure Artifacts.

## The nuget.config that keeps restore off nuget.org

```xml
<?xml version="1.0" encoding="utf-8"?>
<!-- nuget.config at the repo root. Tested with .NET SDK 10.0.403 and 11.0.100 -->
<configuration>
  <packageSources>
    <clear />
    <add key="corp" value="https://nexus.example.com/repository/nuget/index.json" protocolVersion="3" />
  </packageSources>
  <auditSources>
    <clear />
  </auditSources>
</configuration>
```

Check it from the project folder, not from your home directory, because the result depends on the current directory:

```bash
dotnet nuget list source
```

Only `corp` should be listed. With this in place, `dotnet restore` made zero connections to nuget.org in my runs, even when the user-level config listed nuget.org as both a package source and an audit source.

If your feed is a proxy for nuget.org, your public packages still arrive through it. If it is not, you need to mirror more than your direct dependencies, which is covered further down.

## Why nuget.org comes back when you never added it

NuGet does not read one config file. It [merges several](https://learn.microsoft.com/en-us/nuget/consume-packages/configuring-nuget-behavior): machine-wide files, the user-level file, then every `nuget.config` from the drive root down to the current folder. Single values are overwritten by the closest file, but collections such as `packageSources` are **combined**.

The user-level file is where nuget.org comes from. If it does not exist, NuGet creates it. After one `dotnet restore` in an empty home directory, `~/.nuget/NuGet/NuGet.Config` contained this:

```xml
<configuration>
  <packageSources>
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />
  </packageSources>
</configuration>
```

So a repo config that adds your feed without `<clear />` gives you two sources:

```text
Registered Sources:
  1.  corp [Enabled]
      http://127.0.0.1:18902/v3/index.json
  2.  nuget.org [Enabled]
      https://api.nuget.org/v3/index.json
```

Restore then asked both of them for `newtonsoft.json/index.json`, even though `corp` had the exact version.

That also explains why editing the user file on a build server is fragile. Removing the source works as long as the file survives: `dotnet nuget remove source nuget.org` left an empty `<configuration>`, and NuGet respected it with "No sources found." When I deleted the file instead, the next command recreated it with nuget.org inside. A hosted agent or a fresh container starts in that second state every time.

## The vulnerability audit has its own source list

This is the part that most answers miss. Since the .NET 9 SDK, NuGet Audit reads an optional [`auditSources`](https://learn.microsoft.com/en-us/nuget/reference/nuget-config-file) section. If that section is empty, the audit falls back to `packageSources`. If anything in the merged config defines it, clearing `packageSources` has no effect on it.

I put nuget.org in the user-level `auditSources`, kept a repo config that cleared only `packageSources`, and restored:

| Repo config | Connects to api.nuget.org | Audit result |
| --- | --- | --- |
| Clears `packageSources` only | Yes | NU1903 reported |
| Clears both sections | No | Nothing reported |
| Clears both, adds `corp` as audit source | No | NU1905 |

In the first row, `dotnet nuget list source` showed only `corp`, and so did the `sources` list in `obj/project.assets.json`. Both looked clean while restore was downloading `vulnerability.base.json` from nuget.org.

Look at the second row as well. The test project referenced Newtonsoft.Json 12.0.3, which has a known high severity advisory. With both sections cleared and a feed that serves no vulnerability data, restore printed no warning at all. You have not only blocked nuget.org, you have **silently turned the audit off**.

If you want the audit without contacting nuget.org, your feed has to serve the vulnerability data itself. Add it under `<auditSources>` and find out:

```xml
<auditSources>
  <clear />
  <add key="corp" value="https://nexus.example.com/repository/nuget/index.json" />
</auditSources>
```

If the feed cannot do it, you get a visible warning rather than silence:

```text
warning NU1905: Audit source 'corp' did not provide any vulnerability data.
```

That is the version I would commit, because it records that nobody is checking. If you are allowed one exception to the block, a scheduled job that audits against nuget.org is a better place for it than the build. Our post on [fixing NU1903 for a transitive dependency](/2026/11/fix-nu1903-microsoft-build-tasks-core-17-14-8-breaks-dotnet-ef-migrations/) shows what you do with the warning once you have it.

## Settings that look right but do not block anything

**A `restoreSources` key in `<config>`.** The [Stack Overflow question](https://stackoverflow.com/questions/79910664) that prompted this post has one. NuGet ignored it: with that key and no `<clear />`, restore still connected to nuget.org. `RestoreSources` exists, but it is an MSBuild property, not a `nuget.config` key.

**Package source mapping on its own.** I mapped `*` to `corp` and left nuget.org registered. No package request went to nuget.org, but the audit still did. With `-p:NuGetAudit=false` the connections dropped to zero. Mapping decides which source may supply a package ID. It does not remove the source. It is still the right tool when you need both feeds, and [Central Package Management](/2026/08/migrate-a-dotnet-solution-to-central-package-management-with-directory-packages-props/) will push you towards it with a warning.

**`<clear />` in an additional user-level file.** NuGet also reads extra files from a `config` folder. On macOS the SDK picked them up from `~/.nuget/NuGet/config/`, not from the `~/.nuget/config/` path in the docs. A `<clear />` there did not remove nuget.org, because the main user file has higher priority and adds it afterwards. `<clear />` only affects files that are further away. Machine-wide files are further away still, so the same limit applies to them.

**A file called `Nuget.Config` on Linux.** On case-sensitive systems, [NuGet's source](https://github.com/NuGet/NuGet.Client/blob/dev/src/NuGet.Core/NuGet.Configuration/Settings/Settings.cs) looks for exactly three names: `nuget.config`, `NuGet.config` and `NuGet.Config`. Any other casing works on a Windows laptop and is skipped on a Linux agent. I read this in the source and did not run it on Linux. Use lowercase `nuget.config`.

## What can bring nuget.org back after you clear it

A correct root config can still be overridden from inside the repo:

| Override | Result with a cleared root config |
| --- | --- |
| `nuget.config` in a subfolder that adds nuget.org | Used again |
| `RestoreAdditionalProjectSources` in `Directory.Build.props` | Used again, and `dotnet nuget list source` does not show it |
| `dotnet tool install` run outside the repo | Uses the user-level config, so nuget.org |

The second row is the nasty one, because it is an MSBuild property and the NuGet commands never evaluate your project. Search for it:

```bash
grep -rnE "RestoreSources|RestoreAdditionalProjectSources|api\.nuget\.org" --include="*.props" --include="*.targets" --include="*.csproj" --include="*.config" .
```

On a build server you can take the choice away from the repo. MSBuild turns environment variables into properties, so this makes every restore on the agent use one file and ignore the repo's own config:

```bash
export RestoreConfigFile=/etc/build/locked.nuget.config
```

With a repo config that listed only nuget.org, restore under this variable made no connection to it. There are two limits:

- `dotnet nuget list source` ignores the variable and still prints the repo's sources, so it can no longer be used as your check.
- MSBuild project SDKs are resolved before restore. A project starting with `<Project Sdk="Microsoft.Build.NoTargets/3.7.134">` still downloaded that SDK from nuget.org, because the SDK resolver reads the repo's `nuget.config`. Clearing the repo config stopped it.

For a developer machine, disabling the source by name is a softer option. This worked from an additional user-level file:

```xml
<disabledPackageSources>
  <add key="nuget.org" value="true" />
</disabledPackageSources>
```

It matches the key, not the URL. A repo that adds the same URL as `public` gets it back, and a repo with `<disabledPackageSources><clear /></disabledPackageSources>` re-enables the original.

Microsoft's documentation is blunt about this: no mechanism in NuGet can prevent access to a source like nuget.org. For a hard guarantee, deny `api.nuget.org` at the firewall or egress proxy. I simulated that by pointing the proxy variable at a closed port:

- With nuget.org still registered, restore failed with `NU1301: Unable to load the service index for source https://api.nuget.org/v3/index.json`.
- With the source cleared, restore succeeded.
- With nuget.org left only in `auditSources`, restore succeeded with NU1900 and NU1905 warnings, but took 5.7 seconds instead of under 0.1.

That last case is a good explanation for a restore that became a few seconds slower after a firewall change.

## Packages that are already on disk still restore

Clearing sources does not affect packages you already have. I restored Newtonsoft.Json from nuget.org, then switched to a config whose only source was an empty folder. Restore succeeded in 63 ms with no connections, because NuGet checks the global packages folder before it looks at any source.

After clearing the caches, the same project failed as it should:

```text
error NU1101: Unable to find package Newtonsoft.Json. No packages exist with this id in source(s): ..., empty
```

So validate the config with a cold cache, or you will get a pass that the next clean agent does not:

```bash
dotnet nuget locals all --clear
```

That deletes every cached package for your user account, and they will all be downloaded again. To see what was cached from nuget.org without deleting anything, read the metadata file NuGet writes beside each package:

```bash
find ~/.nuget/packages -name .nupkg.metadata -exec grep -l "api.nuget.org" {} +
```

Restored CI caches have the same effect, so change the cache key when you change the feed.

## Your feed needs the packages the SDK asks for

After the switch, the first errors are often for packages nobody references. With SDK 11.0.100 and a cleared config, a console app targeting `net10.0` failed like this:

```text
error NU1101: Unable to find package Microsoft.NETCore.App.Ref. No packages exist with this id in source(s): .../library-packs, corp
error NU1101: Unable to find package Microsoft.AspNetCore.App.Ref. ...
error NU1101: Unable to find package Microsoft.NETCore.App.Host.osx-arm64. ...
```

An SDK bundles the targeting pack for its own version only, and downloads the older ones as packages. A self-contained publish for `linux-x64` failed in the same way for `Microsoft.NETCore.App.Runtime.linux-x64`, `Microsoft.AspNetCore.App.Runtime.linux-x64` and `Microsoft.NETCore.App.Host.linux-x64`. Mirror those, or use a feed with an upstream connection to nuget.org. If the ID is there but the version is not, you are looking at [the internal feed version of this problem](/2026/10/fix-azure-devops-nuget-restore-unable-to-find-version-of-package-from-an-internal-feed/).

The `library-packs` entry in the error is a folder inside the SDK. It is local, and it survives `<clear />` because the SDK adds it through `RestoreAdditionalProjectSources`.

## Make CI fail when something reaches nuget.org

Since `dotnet nuget list source` misses the audit and project-level sources, check what restore did instead of what it was configured to do. Normal verbosity prints each request:

```bash
dotnet restore --force -v n > restore.log || { cat restore.log; exit 1; }
if grep -n "api\.nuget\.org" restore.log; then
  echo "restore used nuget.org" >&2
  exit 1
fi
```

I tested the `grep` on the audit-only leak that the other checks missed. It found it, including on a second run where the lines said `CACHE https://api.nuget.org/...` rather than `GET`. After I cleared `auditSources`, it matched nothing. It will not flag packages already sitting in the global packages folder, so run it on a clean agent.

Azure Pipelines has one extra switch: with `DotNetCoreCLI@2`, the `includeNuGetOrg` input defaults to true when you select a feed in the task. Set it to false, or point the task at your committed `nuget.config`.

## Related

- [Fix: Azure DevOps NuGet restore fails with "Unable to find version" from an internal feed](/2026/10/fix-azure-devops-nuget-restore-unable-to-find-version-of-package-from-an-internal-feed/)
- [Migrate a .NET solution to Central Package Management](/2026/08/migrate-a-dotnet-solution-to-central-package-management-with-directory-packages-props/)
- [NuGet package pruning is on by default in .NET 10](/2026/05/nuget-package-pruning-default-net-10/)
- [Fix: dotnet tool install --global dotnet-ef throws an error](/2026/08/fix-dotnet-tool-install-global-dotnet-ef-throws-an-error/)

## Sources

- [Common NuGet configurations: file locations and how settings are applied](https://learn.microsoft.com/en-us/nuget/consume-packages/configuring-nuget-behavior)
- [nuget.config reference](https://learn.microsoft.com/en-us/nuget/reference/nuget-config-file)
- [Auditing package dependencies for security vulnerabilities](https://learn.microsoft.com/en-us/nuget/concepts/auditing-packages)
- [Package source mapping](https://learn.microsoft.com/en-us/nuget/consume-packages/package-source-mapping)
- [DotNetCoreCLI@2 task reference](https://learn.microsoft.com/en-us/azure/devops/pipelines/tasks/reference/dotnet-core-cli-v2?view=azure-pipelines)
- [NuGet.Client: Settings.cs](https://github.com/NuGet/NuGet.Client/blob/dev/src/NuGet.Core/NuGet.Configuration/Settings/Settings.cs)
