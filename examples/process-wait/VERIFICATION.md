# Process wait verification

## December 27, 2026 — runtime fallback

On macOS 27 arm64, the project was extracted from the downloadable ZIP into a fresh directory for each SDK. `dotnet --list-sdks` and `dotnet --list-runtimes` showed a single major version per root. Host traces confirmed the runtime used by the app and its children.

| SDK | Microsoft.NETCore.App | Result |
| --- | --- | --- |
| 10.0.302 | 10.0.10 | Both targets passed via the apphost and DLL. |
| 11.0.100 | 11.0.0 | Both targets passed via the apphost and DLL. |

Each command returned exit code 0 and produced the five expected output lines below.

```sh
dotnet run -c Release -f net10.0
dotnet run -c Release -f net8.0
dotnet bin/Release/net10.0/ProcessWait.dll
dotnet bin/Release/net8.0/ProcessWait.dll
```

With `RollForward` set to `Major`, the target names still describe the build, while the actual runtime can be newer. Neither environment contained a .NET 8 runtime. These checks cover local child processes on macOS only.

## November 2, 2026 — original project before runtime fallback

Executed locally on macOS 27 arm64. The project has no package dependencies. These runs establish the listed process behavior, not universal platform support or performance.

| Toolchain and actual runtime | Launches | Result |
| --- | --- | --- |
| SDK 8.0.427 / .NET 8.0.33 | `dotnet run` apphost; explicit `dotnet ProcessWait.dll` | Passed |
| SDK 10.0.302 / .NET 10.0.10 | `dotnet run` apphost; explicit `dotnet ProcessWait.dll` | Passed |
| SDK 10.0.302 / .NET 8.0.33 | Build the `net8.0` target; execute its DLL with the .NET 8 host | Passed |

Every run asserted:

1. `WaitForExit()` observes the owned child's exit code 7.
2. `WaitForExitAsync()` observes the owned child's exit code 7.
3. `WaitForExit(50)` returns false while a child waits on its open input pipe.
4. Canceling `WaitForExitAsync` raises cancellation while that child is still running.
5. Closing the child's input releases it, and a subsequent wait observes normal exit code 0.

Expected output from the parent, which exits with code 0:

```text
sync exit: 7
async exit: 7
timed wait exited: False
canceled wait; child still running
released child exit: 0
```

The exact `Program.cs` is published in all six language versions of the article. The tested project was copied to temporary directories so build products are outside the source archive. On the .NET 8 SDK, the multi-target project was narrowed with `-p:TargetFrameworks=net8.0`; on the .NET 10 SDK it restored both target frameworks. `-p:NuGetAudit=false` was used for these dependency-free local builds to avoid a blocked vulnerability-data network request.

The locally installed .NET 8 and .NET 10 runtimes lived in separate installation roots. The original project required the matching major runtime, so the SDK 10-built `net8.0` DLL was executed explicitly with the .NET 8 host. Runtime 10 execution was checked with the `net10.0` output.

Windows and Linux execution were not performed locally. The example does not start a shell, redirect output streams, access unrelated processes, or require an external command. It creates only its own child processes. No wall-clock timing, throughput, process-tree cleanup, GUI responsiveness, or redirected-output behavior is claimed by these checks.
