# Example verification

## December 27, 2026 — framework-dependent .NET downloads

On macOS 27 arm64, each test used a fresh extraction of the ZIP built from the manifest. Each SDK had its own runtime root and local package cache. `dotnet --list-sdks` and `dotnet --list-runtimes` showed only the versions below in their respective roots. Host traces confirmed which runtime started the applications.

| SDK | Microsoft.NETCore.App | Results |
| --- | --- | --- |
| 10.0.302 | 10.0.10 | All three console checks passed. Windows cross-build passed. |
| 11.0.100 | 11.0.0 | All three console checks passed. Windows cross-build passed. |

Commands run from each extracted directory with each SDK

| Directory | Command |
| --- | --- |
| `unsafe-accessor` | `dotnet run -c Release` |
| `unsafe-accessor-benchmarks` | `dotnet run -c Release -- --verify` |
| `generic-type-definition-benchmarks` | `dotnet run -c Release -f net8.0 -- --verify` |
| `windows-screenshot` | `dotnet build -c Release` |

Both benchmark projects passed `dotnet restore --locked-mode`. The generic benchmark ran one case with `dotnet run -c Release -f net8.0 -- --job Dry --filter '*'` on both runtimes. The SDK warned that the historical .NET 7 target is out of support. No .NET 7 versus .NET 8 comparison was run in these environments.

The access benchmark ran five cases with `dotnet run -c Release -- --job Dry --filter '*'` on 10.0.10. On 11.0.0 the same command failed validation in BenchmarkDotNet 0.15.8 with `GetRuntimeVersion not implemented for NotRecognized`. Adding `--inProcess` to that command ran all five cases on both runtimes. These are execution checks only.

The projects retained their original targets. The Windows project produced a `net8.0-windows` build with each SDK. Windows execution, screen capture and Native AOT were outside these local checks. The JSON and process downloads each contain their own verification record.

## November 2, 2026 — original checks

Executed locally on macOS arm64. These checks establish the listed behavior, not universal performance or platform coverage.

| Project | Actual checks | Result |
| --- | --- | --- |
| UnsafeAccessor | SDK 8.0.427 / runtime 8.0.33; expected constructor/member/field results | Passed |
| UnsafeAccessor Native AOT | Publish and execute `osx-arm64` with the .NET 8 toolchain | Passed |
| Access benchmarks | Functional equality of five call paths; all five BenchmarkDotNet Dry jobs on .NET 8.0.33 | Passed |
| Generic type benchmark | Functional result; both Dry jobs on actual runtimes 7.0.20 and 8.0.33 | Passed |
| Windows screenshot | Cross-build with Windows targeting packs | Passed; Windows execution and real desktop capture were not performed locally |
| React Native | Expo 58.0.22 web export; browser layout at 1280px and 390px | Seven cards, two columns, final partial row, no horizontal page overflow |

The access benchmark pins BenchmarkDotNet 0.15.8; the historical .NET 7/.NET 8 comparison pins BenchmarkDotNet 0.13.12, whose dependency targets fit that comparison. Dry jobs are execution smoke checks: their one-iteration timings are not published as speedup evidence. The historical comparison project targets both `net7.0` and `net8.0`; a project targeting only .NET 8 cannot supply BenchmarkDotNet's .NET 7 project reference.

The Windows self-test uses a synthetic bitmap and is included in the repository's Windows CI job. That workflow has been added but was not run as part of this local verification. Web layout verification is not an Android/iOS device run.

The SDK archives used for historical checks were verified against Microsoft's published SHA-512 metadata. The .NET 7 runtime was taken from the verified SDK archive after the standalone runtime archive failed the published checksum; the unverified archive was not executed.
