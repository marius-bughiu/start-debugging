---
title: "Fix: PlatformNotSupportedException from Delegate.BeginInvoke in modern .NET"
description: "Func, Action and custom delegate BeginInvoke compile on .NET 10 and 11 but always throw. Replace them with Task.Run, or a small IAsyncResult shim that avoids a callback race, and find every call site first."
pubDate: 2026-12-25
template: error-page
tags:
  - "csharp"
  - "dotnet"
  - "async"
  - "migration"
  - "errors"
---

**Short answer:** `BeginInvoke` and `EndInvoke` on a delegate (`Func<T>`, `Action`, or your own `delegate` type) are not implemented in .NET Core or any later .NET, and no setting or package turns them back on. The code compiles and then throws `System.PlatformNotSupportedException: Operation is not supported on this platform.` on the first call. Replace the call with `await Task.Run(() => work(arg))`. If you must keep an `AsyncCallback` and `IAsyncResult` contract, wrap a task with `TaskToAsyncResult`, but attach the callback before you start the task. `Control.BeginInvoke` and `Dispatcher.BeginInvoke` are different methods and are not affected.

Everything below was run on .NET 10.0.10 (SDK 10.0.302) and, except where noted, .NET 11.0.0 (SDK 11.0.100).

## The error in context

```text
System.PlatformNotSupportedException: Operation is not supported on this platform.
   at System.Func`2.BeginInvoke(T arg, AsyncCallback callback, Object object)
   at P.Main(String[] a)
```

The usual trigger is a .NET Framework 4.x project retargeted to modern .NET, as in this [Stack Overflow question](https://stackoverflow.com/questions/79882934) about a `Func<List<PA>>` that loaded rows in the background. A minimal version:

```csharp
// .NET 10 / .NET 11, C# 14: compiles, throws at run time
Func<int, int> load = x => x * 2;

load.BeginInvoke(21, ar => Console.WriteLine(load.EndInvoke(ar)), null);
```

I tried the variations people hope will get around it. None does:

| Call | Result on .NET 10 and 11 |
| --- | --- |
| `Func<int,int>.BeginInvoke` | `PlatformNotSupportedException` |
| Custom `delegate int WorkDelegate(int arg)` | `PlatformNotSupportedException` |
| Multicast `Action` | `PlatformNotSupportedException` |
| `EndInvoke`, even with a completed `Task` as the argument | `PlatformNotSupportedException` |
| `Task.Factory.FromAsync(d.BeginInvoke, d.EndInvoke, 1, null)` | `PlatformNotSupportedException` |
| Reflection over the `BeginInvoke` method | `TargetInvocationException` |

`FromAsync` deserves attention, because it is the normal way to turn a Begin/End pair into a task. It still calls `BeginInvoke` underneath, so it cannot help here.

## Why it compiles but always throws

The C# compiler emits `BeginInvoke` and `EndInvoke` on every delegate type, with no method body. The runtime is supposed to supply the implementation. On .NET Framework it did so through the remoting infrastructure. Remoting was not carried over, so modern .NET supplies a stub that throws. The [porting documentation](https://learn.microsoft.com/en-us/dotnet/core/porting/net-framework-tech-unavailable) lists this under the unavailable remoting technology.

You also get no warning at build time. With `AnalysisMode` set to `All`, neither SDK reported anything on the `BeginInvoke` lines. An analyzer was [proposed years ago](https://github.com/dotnet/roslyn-analyzers/issues/2807), and that issue is still open.

## Fix 1: replace BeginInvoke with Task.Run

This is the right fix for code you can change:

```csharp
// .NET 10 / .NET 11, C# 14
Func<int, int> load = x => x * 2;

int result = await Task.Run(() => load(21));
Console.WriteLine(result); // 42
```

The mapping from the old pattern is mostly mechanical:

| Old pattern | Replacement |
| --- | --- |
| `BeginInvoke(arg, null, null)` | `Task<T> task = Task.Run(() => work(arg))` |
| `EndInvoke(ar)` | `await task` |
| Code inside the `AsyncCallback` | Code after the `await` |
| The `state` argument | A captured local variable |
| `ar.IsCompleted` | `task.IsCompleted` |
| `ar.AsyncWaitHandle.WaitOne(ms)` | `await task.WaitAsync(TimeSpan.FromMilliseconds(ms))`, which throws `TimeoutException` instead of returning `false` |

If the work is I/O and has a real async API, skip `Task.Run` and call that API. `await query.ToListAsync()` holds no thread while the database works, whereas `Task.Run(() => query.ToList())` just moves the blocking to a pool thread.

One behavior to expect in WinForms and WPF: code after an `await` in a UI event handler resumes on the UI thread. An `AsyncCallback` ran on a pool thread, so the old code probably wrapped its UI updates in `Control.BeginInvoke`. After the conversion that wrapping is usually redundant.

### When the caller cannot be async

If you can't make the caller async yet, you can block with `task.GetAwaiter().GetResult()`. Prefer it over `task.Result`, because existing `catch` blocks keep matching:

```text
task.Result                        AggregateException: One or more errors occurred. (boom)
GetAwaiter().GetResult()           InvalidOperationException: boom
```

Blocking on `Task.Run` work ties up the calling thread, and it can deadlock if that work needs the blocked thread, for example through `Control.Invoke`. The [guide to Result and Wait deadlocks](/2026/07/fix-deadlock-when-calling-result-or-wait-on-an-async-method-in-csharp/) covers the details.

### Delegates with out or ref parameters

`EndInvoke` used to hand back `out` values. A lambda can't capture an `out` parameter, so return a tuple:

```csharp
// .NET 10 / .NET 11, C# 14
ParseDelegate parse = int.TryParse;

var (ok, value) = await Task.Run(() =>
{
    bool ok = parse("42", out int v);
    return (ok, v);
});
Console.WriteLine($"{ok} {value}"); // True 42

delegate bool ParseDelegate(string s, out int value);
```

## Fix 2: keep the IAsyncResult contract with a shim

Sometimes a public interface exposes `IAsyncResult`, or there are too many call sites to convert at once. [`TaskToAsyncResult`](https://learn.microsoft.com/en-us/dotnet/api/system.threading.tasks.tasktoasyncresult) is in the box for this. The obvious one-liner has a race, though:

```csharp
// Looks right, but the callback can run on the calling thread
TaskToAsyncResult.Begin(Task.Run(() => load(21)), callback, state);
```

`Task.Run` starts the work immediately. If it finishes before `Begin` looks at the task, `Begin` treats the operation as synchronously completed and invokes the callback inline, before returning to you. You can see the branch in the [source](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/Common/src/System/Threading/Tasks/TaskToAsyncResult.cs).

I ran it one million times with trivial work on .NET 10.0.10 (this test was not repeated on .NET 11). The callback ran on the caller's thread 1,039 times in one run and 124 times in the next. That is rare enough to pass every test, then surface as a callback that re-enters a lock or runs before `ar` is assigned.

The fix is to create the task cold, attach the callback, and only then start it:

```csharp
// .NET 10 / .NET 11, C# 14
public static class DelegateAsync
{
    public static IAsyncResult Begin<TResult>(Func<TResult> work, AsyncCallback? callback, object? state)
        => Start(new Task<TResult>(work, TaskCreationOptions.DenyChildAttach), callback, state);

    public static IAsyncResult Begin(Action work, AsyncCallback? callback, object? state)
        => Start(new Task(work, TaskCreationOptions.DenyChildAttach), callback, state);

    public static TResult End<TResult>(IAsyncResult result) => TaskToAsyncResult.End<TResult>(result);

    public static void End(IAsyncResult result) => TaskToAsyncResult.End(result);

    private static IAsyncResult Start(Task task, AsyncCallback? callback, object? state)
    {
        // Attach the callback while the task is still cold, then start it.
        IAsyncResult result = TaskToAsyncResult.Begin(task, callback, state);
        task.Start(TaskScheduler.Default);
        return result;
    }
}
```

The same million-iteration test with this ordering gave zero callbacks on the calling thread. Call sites change very little:

```csharp
// Before: load.BeginInvoke(21, OnLoaded, "job 1");
IAsyncResult ar = DelegateAsync.Begin(() => load(21), OnLoaded, "job 1");

void OnLoaded(IAsyncResult r)
{
    int value = DelegateAsync.End<int>(r); // before: load.EndInvoke(r)
    Console.WriteLine($"{r.AsyncState}: {value}"); // job 1: 42
}
```

`AsyncState`, `IsCompleted` and `AsyncWaitHandle` all work, and `End` rethrows the original exception, not an `AggregateException`.

Two limits to know about:

- **You can't fix this with an extension method named `BeginInvoke`.** C# prefers an applicable instance method over an extension, and every delegate already has the instance one that throws. The shim needs a different name.
- **`(IAsyncResult)Task.Run(...)` is not a substitute.** `Task` does implement `IAsyncResult`, but `AsyncState` is `null` and nobody calls your callback. Passing a raw task to `TaskToAsyncResult.End` also throws `ArgumentException`; it only accepts what `Begin` returned.

## Where unhandled exceptions go after the conversion

This is the part that changes silently. Each replacement treats a failure nobody observes differently. I threw from each one, waited a second, and checked whether the process survived:

| Replacement | Unobserved exception |
| --- | --- |
| `ThreadPool.QueueUserWorkItem(_ => Work())` | Process crashes |
| `async void` method awaiting `Task.Run` | Process crashes |
| Exception thrown inside the shim's callback | Process crashes |
| `_ = Task.Run(() => Work())` | Swallowed, process continues |
| Exception inside `ContinueWith` | Swallowed, process continues |
| Shim with a `null` callback and no `End` call | Swallowed, process continues |

The crashes exited with code 134 on macOS. `QueueUserWorkItem` is the short answer often given for fire-and-forget `BeginInvoke` calls. It works, but put a `try/catch` inside the work item. With a discarded `Task.Run`, put a `try/catch` with logging inside for the opposite reason: otherwise you won't know it failed. The [comparison of Task.Run, StartNew and QueueUserWorkItem](/2026/05/task-run-vs-task-factory-startnew-vs-threadpool-queueuserworkitem/) goes further into the choice, and in ASP.NET Core a [BackgroundService queue](/2026/05/how-to-run-fire-and-forget-work-safely-in-aspnetcore-with-backgroundservice/) is a better home for this work.

## Find every call before it throws in production

Since the compiler stays quiet, a call on a rarely used path can survive the migration. Searching for `BeginInvoke` finds candidates, but it mixes in every harmless `Control.BeginInvoke`.

[BannedApiAnalyzers](/2026/12/how-to-ban-only-the-indexer-setter-with-bannedapianalyzers/) helps only partly. These entries in `BannedSymbols.txt` were honored by version 5.6.0 in a `net10.0` project:

```text
M:System.Action.BeginInvoke(System.AsyncCallback,System.Object);Throws, use Task.Run
M:System.Func`2.BeginInvoke(`0,System.AsyncCallback,System.Object);Throws, use Task.Run
```

They flagged `Action` and `Func<int,int>`, but not `Func<string>` or a custom delegate. Each generic arity and each custom delegate type needs its own line.

Scanning compiled IL covers every delegate type, and it also works on third-party DLLs you have no source for:

```csharp
// .NET 10, C# 14, Mono.Cecil 0.11.6
using Mono.Cecil;

foreach (string path in Directory.EnumerateFiles(args[0], "*.*", SearchOption.AllDirectories)
             .Where(p => p.EndsWith(".dll", StringComparison.OrdinalIgnoreCase)
                      || p.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)))
{
    var resolver = new DefaultAssemblyResolver();
    resolver.AddSearchDirectory(Path.GetDirectoryName(path)!);
    ModuleDefinition module;
    try { module = ModuleDefinition.ReadModule(path, new ReaderParameters { AssemblyResolver = resolver }); }
    catch (BadImageFormatException) { continue; } // native binary

    foreach (var method in module.GetTypes().SelectMany(t => t.Methods).Where(m => m.HasBody))
    foreach (var il in method.Body.Instructions)
    {
        if (il.Operand is not MethodReference { Name: "BeginInvoke" or "EndInvoke" } target) continue;

        string verdict;
        try
        {
            verdict = target.DeclaringType.Resolve()?.BaseType?.FullName switch
            {
                "System.MulticastDelegate" => "DELEGATE",
                null => "UNRESOLVED",
                _ => "" // Control.BeginInvoke, Dispatcher.BeginInvoke and similar
            };
        }
        catch (AssemblyResolutionException) { verdict = "UNRESOLVED"; }

        if (verdict != "")
            Console.WriteLine($"{verdict,-10} {Path.GetFileName(path)}: {method.FullName} -> {target.DeclaringType.Name}.{target.Name}");
    }
}
```

Against a small `net48` library with one method per pattern, it printed this (return types and parameters trimmed):

```text
DELEGATE   target.dll: Legacy::A -> Func`2.BeginInvoke
DELEGATE   target.dll: Legacy::B -> WorkDelegate.BeginInvoke
DELEGATE   target.dll: Legacy::B -> WorkDelegate.EndInvoke
UNRESOLVED target.dll: Legacy::C -> Control.BeginInvoke
DELEGATE   target.dll: Legacy::D -> Action.BeginInvoke
DELEGATE   target.dll: Legacy::D -> Action.EndInvoke
```

Method `D` is the `FromAsync` case, which passes `BeginInvoke` as a method group and is easy to miss by eye. `UNRESOLVED` means the scanner could not load the assembly that declares the type. Here that was Windows Forms on a Mac, and the declaring type name shows it is safe. The scan can't see calls made through reflection.

Run it over the build output before you retarget, alongside the other checks in the [.NET Framework 4.8 to .NET 11 migration guide](/2026/05/migrate-from-dotnet-framework-4-8-to-dotnet-11-in-2026/).

## What was not tested

All runs were on macOS arm64. I had no .NET Framework runtime available, so statements about how `BeginInvoke` behaved there come from Microsoft's documentation, and the UI-thread note describes standard `await` behavior, not a WinForms run.

## Related

- [Fix a deadlock when calling Result or Wait on an async method](/2026/07/fix-deadlock-when-calling-result-or-wait-on-an-async-method-in-csharp/)
- [Task.Run vs Task.Factory.StartNew vs ThreadPool.QueueUserWorkItem](/2026/05/task-run-vs-task-factory-startnew-vs-threadpool-queueuserworkitem/)
- [Migrate from .NET Framework 4.8 to .NET 11](/2026/05/migrate-from-dotnet-framework-4-8-to-dotnet-11-in-2026/)
- [Fix PlatformNotSupportedException in Native AOT](/2026/05/fix-platformnotsupportedexception-in-native-aot/), a different cause with the same exception type

## Sources

- [Migrating Delegate.BeginInvoke calls for .NET Core (.NET Blog)](https://devblogs.microsoft.com/dotnet/migrating-delegate-begininvoke-calls-for-net-core/)
- [.NET Framework technologies unavailable on .NET 6+ (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/core/porting/net-framework-tech-unavailable)
- [Calling synchronous methods asynchronously (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/standard/asynchronous-programming-patterns/calling-synchronous-methods-asynchronously)
- [dotnet/runtime issue 16312: why async delegates were left out](https://github.com/dotnet/runtime/issues/16312)
- [dotnet/roslyn-analyzers issue 2807: proposed analyzer](https://github.com/dotnet/roslyn-analyzers/issues/2807)
- [TaskToAsyncResult.cs at dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/Common/src/System/Threading/Tasks/TaskToAsyncResult.cs)
- [Stack Overflow: Func<T>.BeginInvoke() not supported on .NET 8 or higher](https://stackoverflow.com/questions/79882934)
