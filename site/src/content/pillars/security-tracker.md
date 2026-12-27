---
title: "The security tracker"
description: "Security for .NET, Flutter, and coding-agent users in one place: authentication, CVE patches, serialization and supply-chain risks, secrets, and locking down AI agents."
tagline: "The patches, configs, and guardrails worth acting on."
pubDate: 2026-09-27
updatedDate: 2026-12-27
indexTags:
  - "security"
  - "prompt-injection"
  - "jwt"
  - "authentication"
  - "cryptography"
---

This pillar collects posts about **security**: ASP.NET Core authentication, CVE patches, serialization and supply-chain risks, secrets, and coding-agent guardrails.

## What to read first

For web apps, [JWT vs cookie authentication](/2026/06/jwt-vs-cookie-authentication-in-aspnetcore-11/) settles the model, and [validating a JWT's issuer, audience, and lifetime](/2026/06/how-to-validate-a-jwts-issuer-audience-and-lifetime-in-aspnetcore-11/) is the config people get wrong. On the data side, [migrating off BinaryFormatter](/2026/09/migrate-off-binaryformatter-after-its-removal-in-modern-dotnet/) removes the classic deserialization hole, and [redacting sensitive values from logs](/2026/08/how-to-redact-sensitive-values-from-logs-with-logproperties-in-dotnet/) keeps PII out of your sinks. For patching, [December's .NET release](/2026/12/december-2026-dotnet-patch-11-0-1-msquic-rce-and-no-dotnet-8-or-9/) fixes a CVSS 9.8 MsQuic bug, and [November's](/2026/11/november-2026-dotnet-patch-two-cves-a-runtime-update-does-not-fix/) has two CVEs a runtime update alone does not fix. For the supply chain, [NU1903 on System.Security.Cryptography.Pkcs](/2026/11/fix-nu1903-system-security-cryptography-pkcs-microsoft-data-sqlclient/) shows how to pin a vulnerable transitive package, and [the malicious agent-framework 1.26.1 and 1.26.2 releases on PyPI](/2026/11/agent-framework-pypi-1-26-1-and-1-26-2-were-malicious-repo-offline/) are the incident to check lockfiles for. On Dart servers, [`shelf_static`](/2026/12/dart-3-14-5-pub-skips-symlinks-shelf-static-path-traversal/) needs its own path-traversal upgrade.

For coding agents, start with [a strict network egress allowlist](/2026/07/how-to-lock-down-a-coding-agents-network-egress-with-a-strict-host-allowlist/) and [a credential gateway](/2026/09/keep-api-keys-out-of-agent-context-with-a-credential-gateway/) so the agent never holds a real key; [a disposable VM or container](/2026/09/run-coding-agents-in-disposable-vms-and-containers/) keeps it off your host, and [`blockWritesOutsideWorkingDirectories`](/2026/11/how-to-stop-claude-code-writing-outside-the-repo-with-blockwritesoutsideworkingdirectories/) keeps Claude Code inside the repo. [Information-flow control](/2026/09/information-flow-control-to-block-prompt-injection-in-agents/) answers prompt injection, and [the four permission-check bypasses closed in Claude Code 2.1.251](/2026/08/claude-code-2-1-251-four-ways-around-the-permission-check/) show why version pinning matters; [Keeping tokens out of `settings.local.json`](/2026/11/how-to-keep-secrets-out-of-claude-code-settings-local-json/) stops an approval from saving a secret.

## What's on this page

The list below auto-collects posts tagged with any of: `security`, `prompt-injection`, `jwt`, `authentication`, `cryptography`. Newest first.

Companion pillars: [the ASP.NET Core 11 cheat sheet](/pillars/aspnetcore-11-cheat-sheet/) and [the coding agents tracker](/pillars/coding-agents-tracker/).
