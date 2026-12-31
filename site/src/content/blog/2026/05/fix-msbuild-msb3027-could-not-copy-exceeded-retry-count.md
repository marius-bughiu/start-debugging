---
title: "Fix: MSB3027 Could not copy X to Y. Exceeded retry count of 10. Failed"
description: "MSB3027 means MSBuild ran out of copy retries. Use the paths and the operating system error to check for a file in use, a bad path or a write failure."
pubDate: 2026-05-11
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "csproj"
---

MSB3027 means MSBuild exhausted the retries for a file copy. Find the **source, destination and operating system message** for that copy in the build output. If the message says `out` already exists, check whether a file occupies that directory path. Correcting the output path can fix the build without touching any running program.

## Which message explains the failure?

Match the project and both paths. Parallel builds can interleave messages from different copies.

- [MSB3026](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3026) is a warning that announces the next retry and its delay. Check the final result to see whether the copy succeeded.
- [MSB3027](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3027) says the last retry failed. `Exceeded retry count of 10` means one initial attempt and ten retries for that file.
- [MSB3021](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3021) reports a failed copy and usually includes the system error. It can appear on its own, even on a current SDK.

## What should you check before rebuilding?

- **File in use on Windows.** If the message names a process, check its PID and the full path at the time of failure. In [Process Explorer](https://learn.microsoft.com/en-us/sysinternals/downloads/process-explorer), search for the filename among open handles and loaded DLLs. A match alone doesn't prove that the process blocked the write. If it's your own debug session, wait for it to finish normally. Leave unfamiliar processes and handles alone.
- **Path already exists or can't be found.** Check that the source exists and that every existing parent of the destination is a directory. Correct the output path if a file occupies one of those names. If two builds write to the same full path, give them separate output directories or order the steps so only one writes at a time.
- **Access denied.** Check that the build account can read the source and write to the destination. Check whether the destination file is read-only. Choose an approved writable output directory. If you suspect a security tool, compare its events with the path and time of the failure. Keep protection enabled and involve the administrator if needed.
- **Disk full or share unavailable.** Check free space and quota on the destination volume, or confirm that the build account can reach the share. Restore access or choose a destination with enough space.

Rebuild the affected project and verify the file at the expected path. If the build succeeds but the published app can't find an assembly, [check the publish folder and dependency list](/2026/05/fix-could-not-load-file-or-assembly-in-published-app/).

## How many times does MSBuild try?

For a retryable failure, the [`Copy` loop](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L991-L1115) allows up to `1 + Retries` attempts per file. `RetryDelayMilliseconds` sets the pause before each retry. Ten pauses of 1,000 ms add about ten seconds of waiting, plus the time spent on I/O. The build can take longer. Some failures skip retries altogether.

The [task reference](https://learn.microsoft.com/en-us/visualstudio/msbuild/copy-task) lists zero as the default for `Retries`. The [MSBuild source](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L114-L130) initializes it to 10 and the delay to 1,000 ms. On macOS arm64 with .NET SDKs 10.0.301, 10.0.302, 10.0.403 and 11.0.100, both a plain `Copy` with those parameters omitted and an SDK project with `CopyToOutputDirectory="Always"` reported ten retries at 1,000 ms.

Check the target that calls `Copy`. [The SDK's output copy](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Microsoft.Common.CurrentVersion.targets#L5516-L5533) passes `CopyRetryCount` and `CopyRetryDelayMilliseconds` to the task. Both properties evaluated to empty strings in the test project. A custom target may ignore them. Use a small, explicit limit only for a known temporary failure. Increasing it across the repository can hide competing writes.

## Minimal repro without a file lock

In a new disposable directory, create two ordinary text files named `input.txt` and `out` (no extension on `out`). Save this as `Copy.proj` alongside them.

```xml
<Project>
  <Target Name="Probe">
    <Copy SourceFiles="input.txt" DestinationFiles="out/result.txt"
          Retries="$(CopyRetryCount)"
          RetryDelayMilliseconds="$(CopyRetryDelayMilliseconds)" />
  </Target>
</Project>
```

Run this command from the test directory. It allows up to three attempts with at most 200 ms of requested delay for this copy.

```text
dotnet msbuild Copy.proj -nologo -p:CopyRetryCount=2 -p:CopyRetryDelayMilliseconds=100
```

On the SDKs above, MSB3026 announced retries 1 and 2 at 100 ms each. MSB3027 followed, then MSB3021 with the clue `The file '…/out' already exists`. Setting `CopyRetryCount=0` left just the initial attempt and MSB3021.

Keep `DestinationFiles="out/result.txt"` in this example. With `DestinationFolder="out"` instead, `Copy` detected a file at the requested folder path and reported MSB3021 immediately, even with two retries configured.

Rename just the test file `out` to `note.txt` and repeat the original command. The copy now succeeds and `out/result.txt` matches `input.txt`.
