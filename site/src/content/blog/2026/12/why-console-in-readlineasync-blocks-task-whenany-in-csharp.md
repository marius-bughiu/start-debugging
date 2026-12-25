---
title: "Why Console.In.ReadLineAsync blocks Task.WhenAny in C#, and how to wait for input or an event"
description: "Console.In.ReadLineAsync runs synchronously, so Task.WhenAny is not even called until you press Enter, and a CancellationToken does not interrupt it. Reproduced on .NET 10 and 11 with pipes and a real terminal, plus three working fixes: a pending Task.Run read, a channel, and a cancellable key loop."
pubDate: 2026-12-25
tags:
  - "csharp"
  - "dotnet-11"
  - "dotnet-10"
  - "async"
  - "console"
---

**Short answer:** `Console.In.ReadLineAsync()` is asynchronous in name only. It calls the blocking `ReadLine()` on your thread and hands back an already completed task, so `Task.WhenAny(Console.In.ReadLineAsync(), other)` is not reached until the user presses Enter. Passing a `CancellationToken` does not help, because the token is checked once, before the read starts. Move the read to another thread with `Task.Run(Console.ReadLine)` and keep that one task across loop iterations, or let a single reader push lines into a `Channel<T>`. If you must truly cancel a half-typed line, poll `Console.KeyAvailable`.

Everything below ran on .NET 11.0.0 and .NET 10.0.10 on macOS (arm64), once with stdin as a pipe and once through a pseudo-terminal. The key-polling loop only works in a terminal, and `OpenStandardInputHandle` only exists on .NET 11. I did not run anything on Windows; statements about Windows come from the runtime source.

## The REPL that ignores its background event

The pattern usually shows up in a debugger, a chat client or an admin console: wait for a command *or* for something to happen in the background. [This Stack Overflow question](https://stackoverflow.com/questions/79886254) has a typical version. Reduced to the essentials:

```csharp
// .NET 11.0.0, C# 15
using System.Diagnostics;

var sw = Stopwatch.StartNew();
void Log(string s) => Console.WriteLine($"[{sw.ElapsedMilliseconds,5} ms] {s}");

Task background = Task.Delay(500).ContinueWith(_ => Log("background finished"));

Task<string?> input = Console.In.ReadLineAsync();
Log($"ReadLineAsync returned, status={input.Status}");

Task winner = await Task.WhenAny(input, background);
Log(winner == input ? "winner: input" : "winner: background");
```

I sent `hello` plus a newline two seconds after startup. Times are rounded down to 100 ms:

```text
[  500 ms] background finished
[ 2000 ms] ReadLineAsync returned, status=RanToCompletion
[ 2000 ms] winner: input
```

The second line explains the bug. The background work finished on time, but `ReadLineAsync` itself did not *return* for two seconds. `Task.WhenAny` never had a chance to race anything. By the time it ran, both tasks were complete, and it reported the first one in the argument list.

The output was the same on .NET 10 and .NET 11, piped and in a terminal.

## Console.In is a synchronous reader on purpose

`Console.In` returns a `SyncTextReader`, a wrapper that puts a lock around every read. Its async methods are [one-line delegations to the sync ones](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Console/src/System/IO/SyncTextReader.cs):

```csharp
// dotnet/runtime, tag v11.0.0, SyncTextReader.cs
public override Task<string?> ReadLineAsync()
{
    return Task.FromResult(ReadLine());
}

public override ValueTask<string?> ReadLineAsync(CancellationToken cancellationToken)
{
    return cancellationToken.IsCancellationRequested ?
        ValueTask.FromCanceled<string?>(cancellationToken) :
        new ValueTask<string?>(ReadLine());
}
```

The file is identical at the `v10.0.0` tag, and both the Windows and Unix console implementations wrap their reader in it. A comment in the source says that all APIs on this type should run synchronously, "even the async ones".

It is documented too. The [`Console.In` reference](https://learn.microsoft.com/dotnet/api/system.console.in) says read operations on standard input execute synchronously even when you call an async method such as `ReadLineAsync`. It is easy to miss, because the page for the method you are calling is `TextReader.ReadLineAsync`.

The general rule is worth remembering: an `async`-shaped signature lets a method finish later, but does not oblige it to. Everything before the first incomplete `await` runs on the caller's thread. That is a benefit when data is already buffered, which is the case [`ValueTask` exists for](/2026/06/what-is-valuetask-and-when-is-it-worth-it/), and a trap when the synchronous part waits for a human.

## The CancellationToken overload does not cancel a read in progress

The second method above also explains why this common attempt fails:

```csharp
// .NET 11.0.0, C# 15
using var cts = new CancellationTokenSource(500);
string? line = await Console.In.ReadLineAsync(cts.Token);
Console.WriteLine($"got '{line}', canceled={cts.IsCancellationRequested}");
```

With input arriving at two seconds and the token firing at 500 ms:

```text
[ 2000 ms] got 'hello', canceled=True
```

There is no `OperationCanceledException`. The read blocks past its deadline and then succeeds. Only a token that is *already* canceled when you make the call has any effect.

## Fix 1: run the read on another thread and keep the task

The smallest fix is to give the blocking call its own thread:

```csharp
// .NET 11.0.0, C# 15. Also runs unchanged on .NET 10.
var breakHit = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
_ = Task.Delay(400).ContinueWith(_ => breakHit.SetResult());

Task<string?> input = Task.Run(Console.ReadLine);

while (true)
{
    Task done = await Task.WhenAny(input, breakHit.Task);

    if (done == breakHit.Task)
    {
        Console.WriteLine("break");
        // Re-arm, or WhenAny returns immediately on every later pass.
        breakHit = new(TaskCreationOptions.RunContinuationsAsynchronously);
        continue;                       // keep the pending read
    }

    string? line = await input;
    if (line is null or "quit") break;  // null means end of input
    Console.WriteLine($"command: {line}");
    input = Task.Run(Console.ReadLine); // start a new read only after the old one finished
}
Console.WriteLine("bye");
```

Sending `step` at 0.6 s and `quit` at 1 s prints:

```text
break
command: step
bye
```

Two details matter as much as `Task.Run`:

- **Do not start a read at the top of every iteration.** If the background event wins, the previous `ReadLine` is still waiting. A second one queues behind it on the reader's lock, and the user's next line goes to the task you forgot about.
- **Replace the `TaskCompletionSource` after it fires.** A completed task stays completed, so without a new one the loop spins.

This demo sets its event only once. If a background thread sets it repeatedly, swapping the field from the loop is a race: an event can land on the old instance. That is the point where the next version is better.

## Fix 2: one reader, one channel, no WhenAny

When there are several event sources, or events can arrive in bursts, invert the design. Each source writes to one channel and the main loop reads from it. Nothing has to be raced, so nothing can be dropped.

```csharp
// .NET 11.0.0, C# 15. Also runs unchanged on .NET 10.
using System.Threading.Channels;

var events = Channel.CreateUnbounded<ReplEvent>();

// The only code in the process that touches stdin.
_ = Task.Run(() =>
{
    while (Console.ReadLine() is { } line)
        events.Writer.TryWrite(new InputLine(line));

    events.Writer.TryWrite(new InputClosed());
});

// Stand-in for the debugged program: two breaks, 400 ms apart.
_ = Task.Run(async () =>
{
    foreach (int address in new[] { 0x40, 0x7C })
    {
        await Task.Delay(400);
        events.Writer.TryWrite(new BreakHit(address));
    }
});

await foreach (ReplEvent e in events.Reader.ReadAllAsync())
{
    switch (e)
    {
        case BreakHit b:
            Console.WriteLine($"break at 0x{b.Address:X}");
            break;
        case InputLine { Text: "quit" }:
        case InputClosed:
            Console.WriteLine("bye");
            return;
        case InputLine l:
            Console.WriteLine($"command: {l.Text}");
            break;
    }
}

abstract record ReplEvent;
record InputLine(string Text) : ReplEvent;
record InputClosed : ReplEvent;
record BreakHit(int Address) : ReplEvent;
```

With the same two inputs:

```text
break at 0x40
command: step
break at 0x7C
bye
```

I also ran it with stdin closed instead of `quit` (end of pipe, and Ctrl+D in the terminal). Both paths reach `InputClosed` and exit. Handle that case: a service started with an empty stdin gets `null` from `ReadLine` immediately, and a loop that ignores `null` burns a core.

A channel also gives you cancellation that loses no input. `ChannelReader.ReadAsync(token)` really does stop waiting when the token fires. In a separate run with a plain channel of lines, two waits timed out at 400 ms and 800 ms, and the lines sent later still arrived in order. The queue holds them until someone asks. See [using channels instead of BlockingCollection](/2026/04/how-to-use-channels-instead-of-blockingcollection-in-csharp/) for bounded variants and completion semantics.

The cost is that the reader reads ahead. If another part of your program calls `Console.ReadLine` or `Console.ReadKey`, for example for a confirmation prompt, the background reader competes for the same input. Route prompts through the same channel.

## WaitAsync hides the read, it does not stop it

`Task.WaitAsync` looks like a neat way to add a timeout to Fix 1:

```csharp
// .NET 11.0.0, C# 15
using var cts = new CancellationTokenSource(500);
try { await Task.Run(Console.ReadLine).WaitAsync(cts.Token); }
catch (OperationCanceledException) { Console.WriteLine("canceled wait"); }

Console.WriteLine("second read: " + await Task.Run(Console.ReadLine));
```

I typed `first` at 1.5 s and `second` at 2.5 s:

```text
[  500 ms] canceled wait
[ 2500 ms] second read: second
```

`first` is gone. The abandoned `ReadLine` was still holding the console, took the next line, and stored it in a task nobody awaits. If the timeout ends the program this is harmless. If the program keeps reading, use the channel. The same distinction between canceling the wait and canceling the work appears whenever [a call ignores its token](/2026/11/how-to-keep-a-semaphoreslim-concurrency-limit-when-a-call-ignores-cancellation/).

## Fix 3: a read that really can be canceled

To abandon a prompt completely and leave nothing pending, never enter a blocking read. Poll for keys and assemble the line yourself:

```csharp
// .NET 11.0.0, C# 15. Interactive terminals only.
static async Task<string> ReadLineAsync(CancellationToken ct)
{
    var sb = new System.Text.StringBuilder();
    while (true)
    {
        while (!Console.KeyAvailable)
            await Task.Delay(25, ct);

        ConsoleKeyInfo key = Console.ReadKey(intercept: true);

        if (key.Key == ConsoleKey.Enter)
        {
            Console.WriteLine();
            return sb.ToString();
        }
        if (key.Key == ConsoleKey.Backspace)
        {
            if (sb.Length > 0) { sb.Length--; Console.Write("\b \b"); }
        }
        else if (!char.IsControl(key.KeyChar))
        {
            sb.Append(key.KeyChar);
            Console.Write(key.KeyChar);
        }
    }
}
```

I typed `hel`, let the token fire at one second, then sent `hello` to a normal `Console.ReadLine()`. The first read threw `OperationCanceledException`, and the second returned `hello`, with no leftovers from the canceled attempt.

The limits are real:

- With redirected input it throws `InvalidOperationException: Cannot see if a key has been pressed when either application does not have a console or when console input has been redirected from a file.` Check `Console.IsInputRedirected` and fall back to Fix 1 or 2.
- You lose the line editing `ReadLine` gives you. This version handles Backspace for simple characters and nothing else: no arrow keys, no history, and wide characters or surrogate pairs will be erased incorrectly.
- Keys typed before the prompt are picked up at once. If that is a problem, [drain the buffered keypresses first](/2026/10/how-to-discard-buffered-keypresses-before-console-readkey-in-csharp/).

## Does a StreamReader over OpenStandardInput help?

Partly. This one does return an incomplete task:

```csharp
// .NET 11.0.0, C# 15
using var reader = new StreamReader(Console.OpenStandardInput());
using var cts = new CancellationTokenSource(500);
Task<string?> t = reader.ReadLineAsync(cts.Token).AsTask();
```

You skip `SyncTextReader`, and the console stream inherits the base `Stream.ReadAsync`, which runs the blocking read on a thread-pool thread. So `Task.WhenAny` works. Cancellation still does not: 500 ms after the token fired, the task was `WaitingForActivation`, and it later completed with `hello`. .NET 11's new `Console.OpenStandardInputHandle()` wrapped in a `FileStream` behaved the same way in my run.

So it is Fix 1 with extra risk. `StreamReader` buffers, which means that with piped input it can swallow bytes that a later `Console.ReadLine` expects. Use one or the other, not both.

## Which approach fits

| Approach | `WhenAny` works | Token stops the read | Redirected stdin |
| --- | --- | --- | --- |
| `Console.In.ReadLineAsync()` | No | No | Yes |
| `Task.Run(Console.ReadLine)`, one pending task | Yes | No | Yes |
| Reader task plus `Channel<T>` | Not needed | Stops the wait, keeps the line | Yes |
| `StreamReader` over `OpenStandardInput()` | Yes | No | Yes |
| `KeyAvailable` loop | Yes | Yes | No, throws |

For a REPL or any long-lived console tool, start with the channel. For a single "press Enter or wait for X", `Task.Run` is enough.

## Things that look like problems but are not, and one that is

**A pending read does not keep the process alive.** `Task.Run` uses background threads. Returning from `Main` with `Console.ReadLine` still blocked exited normally in both the pipe and the terminal run.

**Writing while a read is pending works.** `Console.WriteLine` from another thread printed immediately. In a terminal it does land in the middle of whatever the user is typing, so redraw the prompt if you care about looks.

**`Console.KeyAvailable` blocks while a `ReadLine` is pending on Unix.** The property takes the same lock as the reader. In my terminal run, a `KeyAvailable` call started during a pending read was still stuck 500 ms later. Do not mix Fix 3 with a background `ReadLine`.

**Blocking a pool thread is fine here.** One thread parked for the life of a console app is not a starvation risk. If you prefer to keep it out of the pool, use a dedicated `Thread` with `IsBackground = true`.

## Related

- [How to cancel a long-running task in C# without deadlocking](/2026/04/how-to-cancel-a-long-running-task-in-csharp-without-deadlocking/)
- [How to use channels instead of BlockingCollection in C#](/2026/04/how-to-use-channels-instead-of-blockingcollection-in-csharp/)
- [How to discard buffered keypresses before Console.ReadKey](/2026/10/how-to-discard-buffered-keypresses-before-console-readkey-in-csharp/)

## Sources

- [`Console.In` property, Microsoft Learn](https://learn.microsoft.com/dotnet/api/system.console.in)
- [`SyncTextReader.cs` at v11.0.0, dotnet/runtime](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Console/src/System/IO/SyncTextReader.cs)
- [`SyncTextReader.Unix.cs` at v11.0.0 (the `KeyAvailable` lock)](https://github.com/dotnet/runtime/blob/v11.0.0/src/libraries/System.Console/src/System/IO/SyncTextReader.Unix.cs)
- [Stack Overflow: awaiting Console.ReadLineAsync and another Task in parallel](https://stackoverflow.com/questions/79886254)
