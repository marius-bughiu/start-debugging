---
title: "What is the maximum argument length for Process.Start in .NET on Windows, Linux and macOS?"
description: "There is no single .NET limit. On Windows, Process.Start builds one command line for CreateProcess, capped at 32,767 UTF-16 chars including the quoted file name and the NUL. On Linux and macOS it calls execve, where argv and the whole environment share ARG_MAX (2 MiB by default on Linux, 1 MiB on macOS) and Linux caps each single string at 128 KiB. Measured on .NET 11.0.0 / macOS 27.0.1 to the byte."
pubDate: 2026-12-08
tags:
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "process"
  - "cross-platform"
---

`Process.Start` has no limit of its own. .NET 11 hands your file name and arguments to the operating system, and the OS decides. **On Windows** (`UseShellExecute = false`), .NET joins everything into one command line for `CreateProcess`, which accepts at most **32,767 UTF-16 characters including the terminating NUL**, and that budget also pays for the quoted file name, a space before every argument and any quotes `ArgumentList` adds. Too long fails with `Win32Exception` 206, "The filename or extension is too long". **On Linux and macOS**, .NET calls `execve`, where the argument strings **and the entire environment** share one budget, `ARG_MAX`: 1,048,576 bytes on macOS, and by default 2 MiB (a quarter of the 8 MiB stack limit) on Linux, which additionally rejects any single argument longer than 128 KiB. Too long fails with `Win32Exception` 7, "Argument list too long" (`E2BIG`). The macOS numbers below were measured on .NET 11.0.0 (SDK 11.0.100) on macOS 27.0.1 (Apple Silicon); the Windows and Linux numbers come from the runtime source and OS documentation, as marked in each section.

## Why the documented numbers disagree

The question comes up because Microsoft Learn gives two numbers that contradict each other. The [`ProcessStartInfo.Arguments`](https://learn.microsoft.com/dotnet/api/system.diagnostics.processstartinfo.arguments) remarks say the string "must be less than 32,699", and older .NET Framework docs for `Process.Start` list a `Win32Exception` when "the sum of the length of the arguments and the length of the full path to the process exceeds 2080". A [Stack Overflow question](https://stackoverflow.com/questions/79937502) from April 2026 reports neither: on Windows 7 and 11, both `UseShellExecute` values accepted arguments close to 32K, and failures started around 32,766 characters.

Both docs numbers are conservative approximations of a Windows API limit, and neither applies to Linux or macOS at all. To get a real answer you have to look at what each platform's `Process.Start` calls in dotnet/runtime `release/11.0`:

- **Windows, `UseShellExecute = false`**: `SafeProcessHandle.Windows.cs` builds a command line with `ProcessUtils.BuildCommandLine` and passes it as `lpCommandLine` to `CreateProcess` (or `CreateProcessWithLogonW` when you set `UserName`).
- **Windows, `UseShellExecute = true`**: `ShellExecuteExW` with `lpParameters` set to the arguments.
- **Unix**: `ProcessUtils.ParseArgv` turns `FileName` plus arguments into an `argv` array, and the native shim in `pal_process.c` forks and calls `execve(filename, argv, envp)`, where `envp` is built from `ProcessStartInfo.Environment`.

Those are three different limits with three different accounting rules.

## Windows: one 32,767-character command line

The [`CreateProcessW` documentation](https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessw) says `lpCommandLine` has a maximum length of 32,767 characters, including the Unicode terminating null character. Raymond Chen [traces that number](https://devblogs.microsoft.com/oldnewthing/20031210-00/?p=41553) to the `UNICODE_STRING` structure, whose length field is a 16-bit byte count.

The important detail is that the 32,767 characters are not all yours. Here is what `BuildCommandLine` does in .NET 11 (`ProcessUtils.Windows.cs` plus `PasteArguments.AppendArgument` in CoreLib):

1. Trim `FileName` and wrap it in double quotes, unless it already starts and ends with one.
2. If `ArgumentList` has items, append each one with a leading space. An argument that is empty or contains whitespace or `"` is wrapped in quotes, every `"` inside it becomes `\"`, and backslashes that precede a quote (or the closing quote) are doubled.
3. Otherwise, if `Arguments` is set, append a space and the string verbatim.
4. Add the terminating NUL.

So with the `Arguments` string and an unquoted file name, the usable length is `32,767 - 1 (NUL) - (FileName.Length + 2) - 1 (space)`, which is `32,763 - FileName.Length`. A 4-character `cmd.exe` leaves 32,759 characters; a 60-character full path leaves 32,703. That is close to the "32,766" the Stack Overflow asker observed (the exact figure depends on the file name they used), and it explains why the docs' 32,699 is a safe but not exact bound. The count is in UTF-16 code units, so an emoji outside the Basic Multilingual Plane costs two.

When the line is too long, `CreateProcess` fails with `ERROR_FILENAME_EXCED_RANGE` (206), and .NET throws `Win32Exception` with `NativeErrorCode == 206` and the message "An error occurred trying to start process '...' with working directory '...'. The filename or extension is too long." Windows was not run for this post: the behaviour above is read from the `release/11.0` source and matches the error the Stack Overflow asker reported.

Because the quoting is deterministic, you can compute the exact length before you start the process. This is a direct port of the .NET 11 logic. It compiles and runs on any OS; the sample output below came from macOS, since it is pure string building:

```csharp
// .NET 11, C# 15. Mirrors ProcessUtils.BuildCommandLine + PasteArguments.AppendArgument
// from dotnet/runtime release/11.0, to estimate the CreateProcess command-line length.
using System.Diagnostics;
using System.Text;

static class WindowsCommandLine
{
    public const int MaxChars = 32_767; // includes the terminating NUL

    public static bool Fits(ProcessStartInfo psi) => Build(psi).Length + 1 <= MaxChars;

    public static string Build(ProcessStartInfo psi)
    {
        var sb = new StringBuilder();
        string file = psi.FileName.Trim();
        bool quoted = file.StartsWith('"') && file.EndsWith('"');
        sb.Append(quoted ? file : $"\"{file}\"");

        if (psi.ArgumentList.Count > 0)
            foreach (string a in psi.ArgumentList) AppendArgument(sb, a);
        else if (!string.IsNullOrEmpty(psi.Arguments))
            sb.Append(' ').Append(psi.Arguments); // Arguments is passed through verbatim

        return sb.ToString();
    }

    private static void AppendArgument(StringBuilder sb, string arg)
    {
        sb.Append(' ');
        if (arg.Length != 0 && !arg.Any(c => char.IsWhiteSpace(c) || c == '"'))
        {
            sb.Append(arg);
            return;
        }
        sb.Append('"');
        for (int i = 0; i < arg.Length;)
        {
            char c = arg[i++];
            if (c == '\\')
            {
                int n = 1;
                while (i < arg.Length && arg[i] == '\\') { i++; n++; }
                if (i == arg.Length) sb.Append('\\', n * 2);
                else if (arg[i] == '"') { sb.Append('\\', n * 2 + 1).Append('"'); i++; }
                else sb.Append('\\', n);
                continue;
            }
            if (c == '"') { sb.Append("\\\""); continue; }
            sb.Append(c);
        }
        sb.Append('"');
    }
}
```

For `C:\Tools\tool.exe` with the arguments `plain`, `has space`, `C:\dir with space\`, `say "hi"` and an empty string, it produces:

```text
"C:\Tools\tool.exe" plain "has space" "C:\dir with space\\" "say \"hi\"" ""
75 chars + NUL = 76 of 32,767
```

Note the overhead: five arguments with 37 characters of payload cost 54 characters after the file name. If you pass thousands of short arguments (file lists are the usual culprit), the spaces and quotes add up fast.

### UseShellExecute and cmd.exe have their own, lower limits

With `UseShellExecute = true`, .NET calls `ShellExecuteExW`, and whatever program the shell picks still receives its command line through `CreateProcess`, so 32,767 remains the ceiling. Raymond Chen's article says `ShellExecute` historically imposed an `INTERNET_MAX_URL_LENGTH` (about 2,048) limit, which is where the old 2,080 figure in the .NET Framework docs comes from, but the Stack Overflow asker saw roughly 32K work through `ShellExecuteEx` on Windows 11. Treat 2,048 as the safe value if you must support old Windows versions or unusual shell handlers.

If you start `cmd.exe /c ...`, the [command prompt's own limit](https://learn.microsoft.com/troubleshoot/windows-client/shell-experience/command-line-string-limitation) is 8,191 characters after variable expansion, regardless of what `CreateProcess` allows. The same goes for `.bat` and `.cmd` files, which always run through `cmd.exe`.

The environment block is not part of the command line on Windows. It is passed separately to `CreateProcess`, so a large environment does not shrink your argument budget there. That is the opposite of Unix.

## macOS: 1 MiB shared by arguments, environment and pointers

On macOS, `sysconf(_SC_ARG_MAX)` returns 1,048,576. To find out what actually counts against it, the test below bisected the largest argument `Process.Start` could pass to `/usr/bin/true` on .NET 11.0.0, macOS 27.0.1, Apple Silicon, with the SDK at version 11.0.100:

```csharp
// .NET 11 (SDK 11.0.100), C# 15, macOS 27.0.1 arm64
using System.ComponentModel;
using System.Diagnostics;

static bool TryStart(Action<ProcessStartInfo> configure)
{
    var psi = new ProcessStartInfo("/usr/bin/true") { UseShellExecute = false };
    configure(psi);
    try
    {
        using var p = Process.Start(psi)!;
        p.WaitForExit();
        return true;
    }
    catch (Win32Exception ex) when (ex.NativeErrorCode == 7) // E2BIG
    {
        return false;
    }
}

static int Bisect(Func<int, bool> ok)
{
    int lo = 0, hi = 4_000_000; // ok(lo) is true, ok(hi) is false
    while (hi - lo > 1)
    {
        int mid = lo + (hi - lo) / 2;
        if (ok(mid)) lo = mid; else hi = mid;
    }
    return lo;
}

int oneArg = Bisect(n => TryStart(psi => psi.ArgumentList.Add(new string('a', n))));
int withEnv = Bisect(n => TryStart(psi =>
{
    psi.Environment["BIG"] = new string('e', 100_000);
    psi.ArgumentList.Add(new string('a', n));
}));
int count = Bisect(n => TryStart(psi => { for (int i = 0; i < n; i++) psi.ArgumentList.Add("aaaaaaa"); }));
int accented = Bisect(n => TryStart(psi => psi.ArgumentList.Add(new string('é', n))));
```

The inherited environment was 77 variables totalling 3,550 bytes. The results:

| Test (macOS 27.0.1, .NET 11.0.0) | Largest value that started |
| --- | --- |
| One ASCII argument | 1,044,363 bytes |
| One ASCII argument, plus a 100,000-char `BIG` env var | 944,350 bytes (100,013 less) |
| Count of 7-character arguments | 65,273 arguments (522,184 bytes of strings) |
| One argument of `é` (2 bytes in UTF-8) | 522,181 chars = 1,044,362 bytes |

Those numbers add up exactly once you include the pointer arrays. For the single-argument case: 3,550 bytes of environment strings, 14 bytes for `argv[0]` (`/usr/bin/true` plus NUL, because .NET passes `FileName` as `argv[0]`), 1,044,364 bytes for the argument plus its NUL, and 81 pointers of 8 bytes each (2 `argv` entries, 77 `envp` entries, and the NULL terminating each array) make 1,048,576. One more byte and `execve` returns `E2BIG`.

The other rows confirm the formula. The 100,000-character variable cost 100,013 bytes: `BIG=`, the value, a NUL, and an 8-byte pointer. The many-small-arguments case topped out at 65,273 because each 7-character argument costs 16 bytes, half of it pointer. And a non-ASCII argument is counted in UTF-8 bytes, not characters, because .NET marshals `argv` as UTF-8.

So on macOS the rule is:

```text
sum(UTF-8 bytes + 1 for each argv string, argv[0] included)
+ sum(UTF-8 bytes + 1 for each "KEY=value" env string)
+ 8 * (argc + 1 + envc + 1)
<= 1,048,576
```

## Linux: ARG_MAX from the stack limit, plus 128 KiB per string

Linux was not run for this post; this section comes from the [`execve(2)` man page](https://man7.org/linux/man-pages/man2/execve.2.html) and the same .NET 11 code path, which is shared across Unix platforms. Since Linux 2.6.23 the total size of arguments plus environment is limited to a quarter of the soft `RLIMIT_STACK` in force at the time of the call, capped at three quarters of `_STK_LIM` (6 MiB) and floored at 32 pages. With the common default of `ulimit -s 8192` that is 2 MiB, and glibc's `sysconf(_SC_ARG_MAX)` derives its answer from the same stack limit. The kernel also subtracts the pointer arrays from that budget: `bprm_stack_limits` in [`fs/exec.c`](https://github.com/torvalds/linux/blob/master/fs/exec.c) removes `(argc + envc) * sizeof(void *)` before copying any strings, so the macOS-style accounting (strings plus NULs plus 8 bytes per pointer) is the right mental model.

Linux adds a rule macOS does not have: **every single string, argument or environment entry, is limited to `MAX_ARG_STRLEN`, 32 pages (131,072 bytes on 4 KiB-page systems)**. A single 200 KB argument fails with `E2BIG` on Linux even though the total is far below 2 MiB, while the same call succeeds on macOS. This is the most common surprise when code that works on a Mac fails in a Linux container. Raising `ulimit -s` grows the total, but not the per-string cap.

The .NET exception is the same on both Unix platforms. On macOS the run printed:

```text
System.ComponentModel.Win32Exception: NativeErrorCode=7, HResult=0x80004005
An error occurred trying to start process '/usr/bin/true' with working directory '/private/tmp/.../argmax'. Argument list too long
```

`Process.Run` and `Process.RunAsync`, the [.NET 11 one-call helpers](/2026/09/process-run-vs-process-start-in-dotnet-11/), go through the same start path and threw the same `Win32Exception` with `NativeErrorCode` 7 in the same test.

## ArgumentList vs Arguments changes the count

On Windows, `Arguments` goes into the command line verbatim, so the characters you write are the characters you pay for, including your own quotes. `ArgumentList` is safer (no injection through embedded quotes) but adds a space per argument and quoting where needed.

On Unix the opposite happens. `Arguments` is a Windows-style string that `ParseArgumentsIntoList` splits into separate `argv` entries, removing the quotes and escape backslashes. Those characters never reach `execve`, so they cost nothing, while each resulting argument costs its bytes plus a NUL plus an 8-byte pointer. Passing a 100,000-character list of paths as one `Arguments` string can therefore produce thousands of `argv` entries and a byte count quite different from `Arguments.Length`.

## Checking the budget before calling Process.Start on Unix

.NET does not expose `ARG_MAX`, but `sysconf` is one P/Invoke away, and the accounting above is simple enough to compute ahead of time. This estimator predicted the macOS boundary exactly in a .NET 11.0.0 run on the same machine:

```csharp
// .NET 11, C# 15. Linux and macOS. Estimates the bytes execve() needs for argv + envp
// the way .NET 11 builds them: argv[0] = FileName, then ArgumentList; envp = psi.Environment.
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

static class ExecBudget
{
    [DllImport("libc")]
    private static extern long sysconf(int name);

    // _SC_ARG_MAX is 1 on macOS (<unistd.h>) and 0 on Linux glibc.
    public static long ArgMax => sysconf(OperatingSystem.IsMacOS() ? 1 : 0);

    public const int LinuxMaxArgStrLen = 131_072; // MAX_ARG_STRLEN with 4 KiB pages

    public static long UnixExecBytes(ProcessStartInfo psi)
    {
        var argv = new List<string> { psi.FileName };
        argv.AddRange(psi.ArgumentList); // use ArgumentList; Arguments is re-split by the runtime
        long bytes = 0;
        foreach (string a in argv) bytes += Encoding.UTF8.GetByteCount(a) + 1;
        int envc = 0;
        foreach (var (k, v) in psi.Environment)
        {
            if (v is null) continue;
            bytes += Encoding.UTF8.GetByteCount(k) + 1 + Encoding.UTF8.GetByteCount(v) + 1;
            envc++;
        }
        bytes += (argv.Count + 1 + envc + 1) * (long)IntPtr.Size; // both arrays are NULL-terminated
        return bytes;
    }
}
```

```text
arg=1044363: estimate=1048576, limit=1048576, fits=True,  actual=started
arg=1044364: estimate=1048577, limit=1048576, fits=False, actual=Win32Exception 7
```

On Linux, also check that no single argument or `KEY=value` string exceeds `LinuxMaxArgStrLen` bytes. Leave some headroom in production: the estimator only models `ArgumentList`, and other OS versions may account a few bytes differently than the macOS 27.0.1 kernel measured here.

## What to do when your arguments do not fit

When the data is genuinely large, stop passing it on the command line:

1. **Use a response file.** Write the arguments to a temp file and pass `@path`. `csc`, `dotnet build` / MSBuild, `dotnet test`, `javac`, `clang` and many other tools support this convention precisely because of these limits.
2. **Use stdin.** Set `RedirectStandardInput = true` and stream a newline-separated list. Tools like `xargs`, `git update-index --stdin` and `git hash-object --stdin-paths` are built for this. If you also read output, the [.NET 11 deadlock-free capture APIs](/2026/05/dotnet-11-process-api-deadlock-free-capture/) remove the classic pipe deadlock.
3. **Batch the work.** Split a file list into chunks that fit the budget and start the tool several times, the way `xargs` does. Wait for each run to finish properly; the [WaitForExit patterns](/2023/08/c-how-to-wait-for-a-process-to-end/) cover timeouts and cancellation.
4. **Do not move the data into an environment variable on Unix.** It shares the same `ARG_MAX` budget, and on Linux the same 128 KiB per-string cap. On Windows a single environment variable is limited to 32,767 characters anyway.

If the child runs long and you need to stop it cleanly after a batch, [.NET 11's `Process.Signal`](/2026/09/dotnet-11-rc-1-process-signal-exit-status/) sends `SIGTERM` without a P/Invoke.

The practical numbers to remember: about 32K UTF-16 characters for the whole command line on Windows (8K through `cmd.exe`), 1 MiB of arguments plus environment plus pointers on macOS, and 2 MiB of the same on a default Linux box with no single string over 128 KiB.

## Sources

- [`CreateProcessW`](https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessw) and [`ProcessStartInfo.Arguments`](https://learn.microsoft.com/dotnet/api/system.diagnostics.processstartinfo.arguments) on Microsoft Learn
- [Command prompt (Cmd.exe) command-line string limitation](https://learn.microsoft.com/troubleshoot/windows-client/shell-experience/command-line-string-limitation)
- Raymond Chen, [What is the command line length limit?](https://devblogs.microsoft.com/oldnewthing/20031210-00/?p=41553)
- [`execve(2)`](https://man7.org/linux/man-pages/man2/execve.2.html), "Limits on size of arguments and environment"
- dotnet/runtime `release/11.0`: [`SafeProcessHandle.Unix.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Diagnostics.Process/src/Microsoft/Win32/SafeHandles/SafeProcessHandle.Unix.cs), [`SafeProcessHandle.Windows.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Diagnostics.Process/src/Microsoft/Win32/SafeHandles/SafeProcessHandle.Windows.cs), [`ProcessUtils.Unix.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Diagnostics.Process/src/System/Diagnostics/ProcessUtils.Unix.cs), [`ProcessUtils.Windows.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Diagnostics.Process/src/System/Diagnostics/ProcessUtils.Windows.cs), [`PasteArguments.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Private.CoreLib/src/System/PasteArguments.cs) and [`pal_process.c`](https://github.com/dotnet/runtime/blob/release/11.0/src/native/libs/System.Native/pal_process.c)
- The original [Stack Overflow question](https://stackoverflow.com/questions/79937502) and its answers
