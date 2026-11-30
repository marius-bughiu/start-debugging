---
title: "Copilot CLI 1.0.117 lets the sandbox trust your corporate TLS proxy CA"
description: "Copilot CLI 1.0.117 adds sandbox.userPolicy.network.extraCaCertificates, a list of PEM files the sandbox proxy and sandboxed commands trust, so npm, pip, git and curl stop failing behind a TLS-intercepting proxy."
pubDate: 2026-11-30
tags:
  - "github-copilot"
  - "copilot-cli"
  - "sandbox"
  - "ai-agents"
---

If your company inspects HTTPS with a TLS-intercepting proxy (Zscaler, Netskope, a Palo Alto decrypt policy), Copilot CLI local sandboxing has been rough. Every sandboxed command goes through Copilot's built-in egress proxy, that proxy chains to your corporate one, and the corporate proxy re-signs every certificate with a private root CA that the sandbox never heard of. The result was `SSL_ERROR_SYSCALL`, `self-signed certificate in certificate chain` or `unable to get local issuer certificate` from npm, pip, git and `dotnet restore`, and the usual fix was to bypass the sandbox for the command.

[Copilot CLI 1.0.117](https://github.com/github/copilot-cli/releases/tag/v1.0.117), released on November 27, 2026, adds a proper setting for this: `sandbox.userPolicy.network.extraCaCertificates`.

## What the setting does

The value is a list of absolute paths to PEM files. The field description in the generated [Copilot SDK schema](https://github.com/microsoft/copilot-sdk) (added in `v2.0.4-preview.5`) spells out two effects:

1. The built-in proxy verifies its upstream proxy, and the destinations behind it, against these CAs in addition to the system roots.
2. Sandboxed commands get a trust bundle that includes them, exported through `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `REQUESTS_CA_BUNDLE`, `CURL_CA_BUNDLE` and `GIT_SSL_CAINFO`.

So Node, OpenSSL-based tools, Python `requests`, curl and git all pick up the corporate root without you exporting anything per tool.

## Configuring it

The setting is accepted in user settings or managed settings, not in repository settings, which is the right call: a repo should not be able to add a trusted root to your agent. In `~/.copilot/settings.json`:

```json
{
  "sandbox": {
    "userPolicy": {
      "network": {
        "proxy": {
          "url": "http://proxy.corp.example:8080"
        },
        "extraCaCertificates": [
          "/etc/ssl/corp/corp-root-ca.pem",
          "/etc/ssl/corp/corp-issuing-ca.pem"
        ]
      }
    }
  }
}
```

The rules are strict and fail closed:

- Paths must be absolute. A relative path stops the launch.
- Each file must hold at least one CA certificate and no private key. An unreadable or invalid entry also stops the launch, so a typo shows up immediately instead of as a TLS error twenty minutes later.
- It only applies while the built-in proxy is active. Turn off **Allow outbound connections** and the proxy, and this list, go away.

If your IT department ships the root as DER (`.cer` on Windows is often DER), convert it first:

```bash
openssl x509 -inform der -in corp-root.cer -out /etc/ssl/corp/corp-root-ca.pem
```

## Where it does not reach

The environment variables cover a lot, but not every runtime reads them. .NET on Linux uses OpenSSL and honors `SSL_CERT_FILE`, so `dotnet restore` inside the sandbox should see the bundle. .NET on macOS validates through the Keychain and ignores that variable, so there the corporate root still has to be in the system trust store, which on a managed Mac it usually already is. Java tools read their own `cacerts` keystore and need `-Djavax.net.ssl.trustStore` or a keystore import. A third-party [digest of the release](https://github.com/duanyytop/agents-radar/issues/4503) notes that users still report allowlists, Windows TCP and git submodule operations failing behind such proxies, so this is not the last fix in the area.

Also keep this separate from `/sandbox ca trust`. That command installs Copilot's own credential-proxy CA into the OS store so tools accept the fake-token proxy. `extraCaCertificates` goes the other direction: it teaches the sandbox to trust an upstream CA. A listed CA can vouch for any hostname, so add only the roots your organization actually issues.

If you are still fighting other sandbox denials, the troubleshooting steps in [fixing Copilot agent commands that fail after enabling local sandboxing](/2026/10/fix-copilot-agent-command-fails-with-permission-or-network-denied-after-enabling-local-sandboxing/) cover the proxy, localhost and Linux namespace cases from earlier releases.
