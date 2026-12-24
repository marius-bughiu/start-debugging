---
title: "Why does AppDomain.UnhandledException not fire with System.CommandLine?"
description: "System.CommandLine catches exceptions from your actions and returns exit code 1, so UnhandledException never fires. Set EnableDefaultExceptionHandler to false."
pubDate: 2026-12-24
tags:
  - "dotnet"
  - "csharp"
  - "system-commandline"
  - "dotnet-11"
---

`AppDomain.CurrentDomain.UnhandledException` does not fire because the exception is not unhandled. `System.CommandLine` wraps your action in a `try`/`catch`, prints the exception to stderr and returns exit code 1. To get the exception back, pass `new InvocationConfiguration { EnableDefaultExceptionHandler = false }` to `Invoke` or `InvokeAsync`. Then put a normal `try`/`catch` around the whole call, and add a separate `catch` for `OperationCanceledException`, otherwise Ctrl+C can turn into a crash.

I ran everything below with System.CommandLine 3.0.1 on .NET 11.0.0, on macOS 27 (arm64). I then repeated the same cases on .NET 10 with versions 2.0.0, 2.0.16 and 3.0.1. The exception results were identical. Only signal handling in 2.0.0 was different, and that is covered below.

## The handler that never runs

This is the situation from a [Stack Overflow question](https://stackoverflow.com/questions/79939548/appdomain-currentdomain-unhandledexception-not-working-within-system-commandline), slightly shortened:

```csharp
// .NET 11, C# 15, System.CommandLine 3.0.1
using System.CommandLine;

AppDomain.CurrentDomain.UnhandledException += (_, e) =>
    Console.WriteLine($"[UnhandledException] {e.ExceptionObject.GetType().Name}");

var test = new Command("test");
test.SetAction(parseResult =>
{
    int zero = 0;
    Console.WriteLine(15 / zero);
});

var root = new RootCommand { test };
return await root.Parse(args).InvokeAsync();
```

Running it with `test` prints the exception, but not the `[UnhandledException]` line:

```text
Unhandled exception: System.DivideByZeroException: Attempted to divide by zero.
   at Program.<>c.<<Main>$>b__0_1(ParseResult parseResult) in Program.cs:line 11
   ...
```

The first line is easy to misread. The .NET runtime writes `Unhandled exception.` with a period. System.CommandLine writes `Unhandled exception:` with a colon. If you see the colon, the library caught the exception and the process is still alive. The exit code confirms it: 1 here, compared with 134 (SIGABRT) for a real crash on macOS.

## What InvokeAsync does with your exception

The relevant part of [`InvocationPipeline.cs`](https://github.com/dotnet/dotnet/blob/v11.0.0/src/command-line-api/src/System.CommandLine/Invocation/InvocationPipeline.cs) is an exception filter around the action:

```csharp
// System.CommandLine, .NET 11.0.0 source, abridged
catch (Exception ex) when (parseResult.InvocationConfiguration.EnableDefaultExceptionHandler)
{
    return DefaultExceptionHandler(ex, parseResult);
}
```

`DefaultExceptionHandler` writes `exception.ToString()` in red to the configured `Error` writer and returns 1. It makes one exception to that: for an `OperationCanceledException` it writes nothing at all, and still returns 1.

`EnableDefaultExceptionHandler` defaults to `true`, and the synchronous `Invoke` has the same filter. Switching between `Invoke` and `InvokeAsync`, or between sync and async actions, therefore changes nothing.

## Turn off the default handler and catch the exception yourself

The [parser configuration docs](https://learn.microsoft.com/en-us/dotnet/standard/commandline/how-to-configure-the-parser) describe the switch. It lives on `InvocationConfiguration`, which you pass at invocation, not on the `ParserConfiguration` you pass to `Parse`.

Setting it to `false` is enough to make `UnhandledException` fire. For a command-line tool, though, that event is a poor place for error handling, because it runs when the process is already going down. A `catch` block gives you control over the message and the exit code:

```csharp
// .NET 11, C# 15, System.CommandLine 3.0.1
using System.CommandLine;

// Last resort: background threads and async void.
AppDomain.CurrentDomain.UnhandledException += (_, e) =>
    Console.Error.WriteLine($"fatal: {((Exception)e.ExceptionObject).Message}");

var count = new Option<int>("--count")
{
    CustomParser = result => int.Parse(result.Tokens[0].Value)
};

var import = new Command("import") { count };
import.SetAction(async (parseResult, cancellationToken) =>
{
    int divisor = parseResult.GetValue(count);
    await Task.Delay(500, cancellationToken);
    Console.WriteLine(15 / divisor);
    return 0;
});

var root = new RootCommand { import };

var config = new InvocationConfiguration
{
    EnableDefaultExceptionHandler = false
};

try
{
    // Parse is inside the try on purpose.
    return await root.Parse(args).InvokeAsync(config);
}
catch (OperationCanceledException)
{
    Console.Error.WriteLine("Canceled.");
    return 130;
}
catch (Exception ex)
{
    Console.Error.WriteLine($"error: {ex.Message}");
    return 70;
}
```

These are the results from that exact program:

| Input | stderr | Exit code |
| --- | --- | --- |
| `import --count 3` | (empty, stdout is `5`) | 0 |
| `import --count 0` | `error: Attempted to divide by zero.` | 70 |
| `import --count abc` | `error: The input string 'abc' was not in a correct format.` | 70 |
| `import --count 3`, then SIGINT | `Canceled.` | 130 |
| `import --nope 1` | `Unrecognized command or argument '--nope'.` | 1 |

The last row matters: parse errors are not exceptions. System.CommandLine still reports them itself, with help text and exit code 1, whatever you do with the exception handler. The value 70 is my choice, borrowed from the BSD `EX_SOFTWARE` convention. Any non-zero code that your scripts can tell apart from 1 works.

## If you only want UnhandledException to fire

Perhaps you already have a crash reporter hooked to the event, and do not want a `catch`. Then disabling the default handler is all you need. The difference between the two modes looks like this:

| Exception thrown in the action | Default handler on | Default handler off |
| --- | --- | --- |
| `DivideByZeroException`, sync action | stack trace, exit 1, no event | event fires, exit 134 |
| `DivideByZeroException`, async action | stack trace, exit 1, no event | event fires, exit 134 |
| `OperationCanceledException` | **no output**, exit 1, no event | event fires, exit 134 |
| `Task.Delay` canceled by your own timeout | **no output**, exit 1, no event | event fires, exit 134 |

The 134 is specific to Unix-like systems, where the runtime aborts the process. I did not run this on Windows, where the exit code of a crash is different.

If your event handler calls `Environment.Exit(70)`, as the code in the question does with 1, the process exits with 70. The runtime's own crash message is then not printed. In my runs that worked for both `Invoke` and `InvokeAsync`, and `finally` blocks inside the action ran before the event.

There is one alternative that leaves the default handler on: `AppDomain.CurrentDomain.FirstChanceException`. It did fire for the swallowed exception. It also fires for every exception that any code throws and catches normally, so it suits diagnostics and not error handling.

## The silent exit code 1

Look at the two bold cells again. With the default settings, an action that hits its own timeout ends the program with exit code 1 and **prints nothing**:

```csharp
// .NET 11, C# 15, System.CommandLine 3.0.1
fetch.SetAction(async (parseResult, cancellationToken) =>
{
    using var timeout = new CancellationTokenSource(50);
    await Task.Delay(5000, timeout.Token); // TaskCanceledException
    return 0;
});
```

The library assumes that a cancellation means the user pressed Ctrl+C. An `HttpClient` timeout is also a `TaskCanceledException`, so by the same rule a slow server can make your tool fail without a word. If your CLI "just exits" with code 1, check this first. The post on [fixing "A task was canceled" from HttpClient](/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/) shows how to tell a timeout from a real cancellation.

## Ctrl+C becomes a crash if you forget one catch

System.CommandLine listens for SIGINT and SIGTERM while an async action runs. It cancels the action's token and waits up to `ProcessTerminationTimeout`, which is two seconds by default. Well-behaved code then throws `OperationCanceledException`, which is exactly the type the default handler hides from you.

Turn that handler off and nobody hides it. I sent real signals to a process waiting on `Task.Delay(10000, cancellationToken)`, and to one that ignored the token:

| Action | Default handler on | Handler off, no `catch` | Handler off, with `catch` |
| --- | --- | --- | --- |
| Honors the token, SIGINT | exit 1 | **crash, SIGABRT** | exit 130 |
| Honors the token, SIGTERM | exit 1 | **crash, SIGABRT** | exit 130 |
| Ignores the token, SIGINT | exit 130 after 2 s | exit 130 after 2 s | exit 130 after 2 s |
| Ignores the token, SIGTERM | exit 143 after 2 s | exit 143 after 2 s | exit 143 after 2 s |

The middle column is the trap. The code that handles cancellation correctly is the code that crashes. It would also send a bogus report to your crash reporter each time a user presses Ctrl+C.

Two smaller points follow from the table. The simple `return 130` is not accurate for SIGTERM, where the convention is 143. The exception does not say which signal arrived, so register your own `PosixSignalRegistration` if a supervisor depends on that difference. Also, your own timeouts land in the same `catch`, so handle them inside the action if they should be reported as errors.

**Version 2.0.0 is different.** There `ProcessTerminationTimeout` is `null` by default, although its doc comment promised two seconds ([issue #2739](https://github.com/dotnet/command-line-api/issues/2739)). In my test the signal simply killed the process in every case. From 2.0.1 on, the default is two seconds. A patch update from 2.0.0 can therefore start producing the crash in the middle column.

## Exceptions the default handler never sees

The opposite surprise exists too. Some exceptions bypass the library's handler even when it is on, and in those cases `UnhandledException` does fire:

| Where the exception is thrown | Default handler on |
| --- | --- |
| `CustomParser` of an option | event fires, exit 134 |
| `DefaultValueFactory` of an option | event fires, exit 134 |
| A validator | event fires, exit 134 |
| `new Thread(...)` started by the action | event fires, exit 134 |
| `async void` method called by the action | event fires, exit 134 |
| Forgotten `Task.Run(...)` | no event, exit 0 |

The first three happen inside `root.Parse(args)`, before `InvokeAsync` is called. My test program printed a line after `Parse`, and that line never appeared. This is why the full example keeps `Parse` inside the `try`.

For bad user input, a parser should not throw at all. Report the problem on the result, and the library prints it like any other parse error:

```csharp
// .NET 11, C# 15, System.CommandLine 3.0.1
var count = new Option<int>("--count")
{
    CustomParser = result =>
    {
        if (int.TryParse(result.Tokens[0].Value, out int value))
            return value;

        result.AddError($"'{result.Tokens[0].Value}' is not a number.");
        return 0;
    }
};
```

Threads and `async void` methods have no caller that could catch for them, so no `try`/`catch` in `Program.cs` helps. The article on [when async void is correct](/2026/05/async-void-vs-async-task-in-csharp-when-each-is-correct/) explains the mechanism.

The forgotten `Task.Run` is the quietest of all. Its exception goes to `TaskScheduler.UnobservedTaskException`, and only once the garbage collector finalizes the task. I had to force a collection to see it. A short-lived CLI will usually exit first, with code 0, so `await` the task instead.

## Code written for the beta versions

Older answers suggest `CommandLineBuilder` with `UseExceptionHandler` or `AddMiddleware`. Both are gone. The [migration guide](https://learn.microsoft.com/en-us/dotnet/standard/commandline/migration-guide-2.0.0-beta5) replaces the first with `EnableDefaultExceptionHandler` plus your own `try`/`catch`.

There is no hook in between. You get the library's handler or your own, with nothing inside the pipeline to customize the message. An [open feature request](https://github.com/dotnet/command-line-api/issues/2865) asks for one, so check it before you build something more elaborate.

## Related

- [How to cancel a long-running Task in C# without deadlocking](/2026/04/how-to-cancel-a-long-running-task-in-csharp-without-deadlocking/)
- [Sending SIGTERM to a child process and reading its exit status in .NET 11](/2026/09/dotnet-11-rc-1-process-signal-exit-status/)
- [Loading appsettings.json in a console app deployed by a pipeline](/2026/12/how-to-load-appsettings-json-in-a-dotnet-console-app-deployed-by-a-pipeline/)
- [Albatross.CommandLine, a hosting layer on top of System.CommandLine v2](/2026/01/system-commandline-v2-but-with-the-wiring-done-for-you-albatross-commandline-v8/)

## Sources

- [How to configure the parser in System.CommandLine](https://learn.microsoft.com/en-us/dotnet/standard/commandline/how-to-configure-the-parser), Microsoft Learn
- [How to parse and invoke, including process termination](https://learn.microsoft.com/en-us/dotnet/standard/commandline/how-to-parse-and-invoke), Microsoft Learn
- [`InvocationPipeline.cs`](https://github.com/dotnet/dotnet/blob/v11.0.0/src/command-line-api/src/System.CommandLine/Invocation/InvocationPipeline.cs) and [`ProcessTerminationHandler.cs`](https://github.com/dotnet/dotnet/blob/v11.0.0/src/command-line-api/src/System.CommandLine/Invocation/ProcessTerminationHandler.cs) at the .NET 11.0.0 tag
- [AppDomain.UnhandledException event](https://learn.microsoft.com/en-us/dotnet/api/system.appdomain.unhandledexception), .NET API reference
