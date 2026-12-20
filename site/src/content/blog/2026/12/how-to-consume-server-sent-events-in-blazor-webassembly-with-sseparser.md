---
title: "How to consume ASP.NET Core TypedResults.ServerSentEvents from a Blazor WebAssembly client with SseParser"
description: "Read a TypedResults.ServerSentEvents stream in Blazor WebAssembly with HttpClient and SseParser on .NET 10 and .NET 11. Why the page shows zero items (no StateHasChanged, or response streaming turned off), typed parsing, event types, Last-Event-ID resume, and cancelling the fetch when the component is disposed. Verified on .NET 11.0.0 in Chromium."
pubDate: 2026-12-20
tags:
  - "dotnet-11"
  - "blazor"
  - "aspnetcore"
  - "server-sent-events"
  - "httpclient"
---

To read an ASP.NET Core `TypedResults.ServerSentEvents` endpoint from Blazor WebAssembly on .NET 10 or .NET 11, call `HttpClient.GetStreamAsync`, wrap the stream in `SseParser.Create(stream)`, and `await foreach` over `EnumerateAsync(token)`. Call `await InvokeAsync(StateHasChanged)` inside the loop, and cancel the token from `DisposeAsync`. If you see "zero items", one of two things is happening: the items are arriving but nothing re-renders the component, or browser response streaming is turned off (the pre-.NET 10 default) and the fetch is buffering an endless body. Everything below was run on .NET SDK 11.0.100 (runtime and ASP.NET Core 11.0.0) with a hosted Blazor WebAssembly client in Chromium 156 on macOS 27.0.1.

## The question this answers

The question comes from [a Stack Overflow thread](https://stackoverflow.com/questions/79618568) that has 2,300 views. The asker built the heart-rate sample from the ASP.NET Core 10 docs on the server, confirmed it with `curl`, and then wrote this client code:

```csharp
// Blazor WebAssembly component, as posted in the question
private async Task GetHeartRate()
{
   await using var stream = await HttpClient.GetStreamAsync("backend/heartrate");
   await foreach (var item in SseParser.Create(stream).EnumerateAsync())
   {
      heartRate = int.Parse(item.Data);
   }
}
```

They reported that "there always seem to be zero elements in the stream." The accepted answer switches to `SendAsync` with `SetBrowserResponseStreamingEnabled(true)` and `HttpCompletionOption.ResponseHeadersRead`, and it calls `StateHasChanged` once, after the loop has ended. The loop never ends on an endless stream, so that call never runs. Both changes look like they fixed the problem, but they fix two different things, and the second one depends on which .NET version the client targets.

## The server endpoint

This is the endpoint, almost the same as the docs sample. The only additions are logging and a counter of open connections, so the server can report when a client goes away:

```csharp
// Server/Program.cs -- .NET 11.0.0, ASP.NET Core 11.0.0
using System.Net.ServerSentEvents;
using System.Runtime.CompilerServices;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
int open = 0;

app.MapStaticAssets(); // serves the hosted Blazor WebAssembly client

app.MapGet("/backend/heartrate", (HttpContext ctx, CancellationToken cancellationToken) =>
{
    async IAsyncEnumerable<int> GetHeartRate(
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        app.Logger.LogInformation("connected ({Open} open)", Interlocked.Increment(ref open));
        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                yield return Random.Shared.Next(60, 100);
                await Task.Delay(1000, cancellationToken);
            }
        }
        finally
        {
            app.Logger.LogInformation("stream ended, aborted={Aborted} ({Open} open)",
                ctx.RequestAborted.IsCancellationRequested, Interlocked.Decrement(ref open));
        }
    }

    return TypedResults.ServerSentEvents(GetHeartRate(cancellationToken), eventType: "heartRate");
});

app.MapGet("/backend/open", () => open);
app.Run();
```

Running `curl -N http://localhost:5299/backend/heartrate` prints `event: heartRate` / `data: 77` pairs once a second. The server works, so the problem is on the client.

The client needs no extra package. `System.Net.ServerSentEvents.dll` is part of the `Microsoft.NETCore.App` reference pack in .NET 10 and .NET 11, and that includes the browser-wasm target. The NuGet package of the same name is only needed for .NET 8/9 and .NET Standard targets.

## Cause 1: the items arrive, but the page never re-renders

The first test ran the asker's code unchanged in a .NET 11 Blazor WebAssembly client, with one `Console.WriteLine` added per item. After eight seconds the page still showed `heart rate: 0` and `items received: 0`, while the browser console showed this:

```text
SSE: stream type ReadOnlyStream
SSE: heartRate 87 (count 1)
SSE: heartRate 87 (count 2)
SSE: heartRate 96 (count 3)
...
SSE: heartRate 68 (count 8)
```

The parser was working: every event arrived about a second after the server wrote it. The component simply never rendered again. Blazor re-renders a component automatically after a lifecycle method or an event handler finishes. A loop that runs forever inside `OnInitializedAsync`, or that runs fire-and-forget, never finishes, so you have to call `StateHasChanged` yourself. Use `InvokeAsync(StateHasChanged)` so the code stays correct if it ever moves to Blazor Server or a non-UI context.

This explains why the accepted answer looks like it works when the stream is finite (the final `StateHasChanged` runs after the last item). On an endless heart-rate stream it still shows nothing.

## Cause 2: browser response streaming is off, so the fetch buffers forever

In the browser, `HttpClient` runs on top of `fetch`. Before .NET 10, the WebAssembly handler read the whole response body before `ReadAsStreamAsync` returned, and you had to opt in to streaming for each request. .NET 10 changed the default: [streaming HTTP responses are enabled by default in browser HTTP clients](https://learn.microsoft.com/en-us/dotnet/core/compatibility/networking/10.0/default-http-streaming), and `ReadAsStreamAsync` now returns a `BrowserHttpReadStream`. The question was asked in May 2025, against a .NET 10 preview. A client still on .NET 9, or one that had opted out, would hit exactly this buffering, which is why the accepted answer's `SetBrowserResponseStreamingEnabled(true)` mattered for the asker.

The buffering is easy to reproduce on .NET 11 by opting out for a single request:

```csharp
// .NET 11.0.0, Blazor WebAssembly -- reproduces the old buffered behavior
using var request = new HttpRequestMessage(HttpMethod.Get, "backend/heartrate");
request.SetBrowserResponseStreamingEnabled(false);
using var response = await HttpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
status = "headers received";                 // this line is reached
await using var stream = await response.Content.ReadAsStreamAsync(ct); // never returns
```

After ten seconds the status read `headers received`, with zero items. `SendAsync` returns as soon as the headers arrive, but `ReadAsStreamAsync` waits for the end of a body that never ends. The global switch does the same thing. With `<WasmEnableStreamingResponse>false</WasmEnableStreamingResponse>` in the client project (the build writes it to `runtimeconfig.json` as `"System.Net.Http.WasmEnableStreamingResponse": false`), the plain `GetStreamAsync` version also stayed at zero items. The `DOTNET_WASM_ENABLE_STREAMING_RESPONSE` environment variable is the third way to set it.

The per-request setting overrides the global one. With the project-level opt-out still in place, a request that calls `request.SetBrowserResponseStreamingEnabled(true)` received six items in six seconds. So if you can't remove a global opt-out (perhaps because other code calls synchronous `Stream.Read` on response streams, which `BrowserHttpReadStream` does not support), opt your SSE requests back in one at a time.

## The working client

This is the full component. It covers both causes, filters by event type, and cancels the request when the component goes away:

```razor
@* Pages/HeartRate.razor -- .NET 11.0.0 (also .NET 10), Blazor WebAssembly *@
@page "/heartrate"
@using System.Net.ServerSentEvents
@implements IAsyncDisposable
@inject HttpClient HttpClient

<p>Heart rate: @heartRate (@count events)</p>

@code {
    private readonly CancellationTokenSource cts = new();
    private int heartRate;
    private int count;

    protected override void OnInitialized() => _ = ListenAsync(cts.Token);

    private async Task ListenAsync(CancellationToken ct)
    {
        try
        {
            await using var stream = await HttpClient.GetStreamAsync("backend/heartrate", ct);
            await foreach (var item in SseParser.Create(stream).EnumerateAsync(ct))
            {
                if (item.EventType != "heartRate") continue;
                heartRate = int.Parse(item.Data);
                count++;
                await InvokeAsync(StateHasChanged);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // component disposed
        }
    }

    public async ValueTask DisposeAsync()
    {
        await cts.CancelAsync();
        cts.Dispose();
    }
}
```

On .NET 10+ `GetStreamAsync` is enough. It already uses `ResponseHeadersRead` internally, and streaming is the default. Use `SendAsync` with an `HttpRequestMessage` only when you need to set headers (see the resume section) or opt in per request. The fire-and-forget call in `OnInitialized` is deliberate. If you `await` the endless loop in `OnInitializedAsync`, the component's first render still happens, but `OnParametersSet` and `OnAfterRender` are delayed for as long as the stream stays open.

`SseItem<string>.EventType` is `"message"` when the server sends no `event:` line (that is `SseParser.EventTypeDefault`). Here every item is `"heartRate"` because the endpoint passed `eventType:`. Filtering is still worth doing, since one SSE stream can mix several event types.

## Cancel the fetch on dispose, or the stream leaks

The asker's version has a second, quieter bug: it never passes a `CancellationToken`. In the test, clicking a link to another page disposed the component, but the loop kept going:

```text
SSE: component disposed
SSE: heartRate 84 (count 13)
SSE: heartRate 87 (count 14)
SSE: heartRate 80 (count 15)
```

At the same time, `/backend/open` on the server returned `1`. Each visit to the page leaves another open connection behind, until the user closes the tab. Browsers also limit HTTP/1.1 connections per origin (Chromium allows six), so a few leaked streams can stall the app's other API calls.

With the token passed to both `GetStreamAsync` and `EnumerateAsync`, leaving the page logged `SSE: component disposed` and then `SSE: cancelled` in the browser. The server logged `stream ended, aborted=True (0 open)`. Cancelling the token aborts the underlying `fetch`, so Kestrel sees the disconnect and the `[EnumeratorCancellation]` token in the server iterator fires. If you're new to that attribute, [the IAsyncEnumerable explainer](/2026/06/what-is-iasyncenumerable-and-when-should-i-use-it/) covers how the token flows into an async iterator.

## Typed items: parse once with SseItemParser&lt;T&gt;

`SseParser.Create` has a generic overload that takes an `SseItemParser<T>`, a delegate that receives the event type and the raw UTF-8 data as a `ReadOnlySpan<byte>`. Use it to skip the string allocation and the `int.Parse(string)`:

```csharp
// .NET 11.0.0, Blazor WebAssembly
await using var stream = await HttpClient.GetStreamAsync("backend/heartrate", ct);
var parser = SseParser.Create(stream, (eventType, data) => int.Parse(data));
await foreach (SseItem<int> item in parser.EnumerateAsync(ct))
{
    heartRate = item.Data;
    await InvokeAsync(StateHasChanged);
}
```

`int.Parse` has a `ReadOnlySpan<byte>` overload for UTF-8 input since .NET 8, so this compiles without converting the data first. For JSON payloads, `JsonSerializer.Deserialize<T>(data)` (or the source-generated `JsonTypeInfo<T>` overload, which you'll want under trimming) also accepts the UTF-8 span. That applies when the server returns `TypedResults.ServerSentEvents` over records, because ASP.NET Core then writes each item as JSON with the app's `JsonOptions` (under Native AOT that means registering a source-generated context, or the endpoint throws `NotSupportedException` at the first item). This test used the typed version and received five items in five seconds.

## Reconnecting with Last-Event-ID

The browser's `EventSource` reconnects automatically and sends `Last-Event-ID`. `HttpClient` plus `SseParser` does neither, so you write that loop yourself. The parser keeps the state you need: `LastEventId` holds the last `id:` it saw, and `ReconnectionInterval` holds the last `retry:` value.

On the server, use the `SseItem<T>` overload so that each event carries an id and a retry hint. Per the [minimal API responses docs](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/minimal-apis/responses), this overload has no `eventType` parameter because each item carries its own. This endpoint resumes from the header and sends five events per connection:

```csharp
// .NET 11.0.0, ASP.NET Core 11.0.0
app.MapGet("/backend/ticks", (HttpRequest req, CancellationToken ct) =>
{
    var start = int.TryParse(req.Headers["Last-Event-ID"], out var id) ? id + 1 : 0;

    async IAsyncEnumerable<SseItem<int>> Ticks([EnumeratorCancellation] CancellationToken ct)
    {
        for (var i = start; i < start + 5; i++)
        {
            yield return new SseItem<int>(i * 10, eventType: i % 2 == 0 ? "even" : "odd")
            {
                EventId = i.ToString(),
                ReconnectionInterval = TimeSpan.FromSeconds(2)
            };
            await Task.Delay(300, ct);
        }
    }
    return TypedResults.ServerSentEvents(Ticks(ct));
});
```

The client loop:

```csharp
// .NET 11.0.0, Blazor WebAssembly
string? lastEventId = null;
while (!ct.IsCancellationRequested)
{
    using var request = new HttpRequestMessage(HttpMethod.Get, "backend/ticks");
    request.Headers.Accept.ParseAdd("text/event-stream");
    if (lastEventId is not null)
        request.Headers.Add("Last-Event-ID", lastEventId);

    using var response = await HttpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
    response.EnsureSuccessStatusCode();
    await using var stream = await response.Content.ReadAsStreamAsync(ct);

    var parser = SseParser.Create(stream, (type, data) => int.Parse(data));
    await foreach (var item in parser.EnumerateAsync(ct))
    {
        Handle(item);
        await InvokeAsync(StateHasChanged);
    }

    lastEventId = parser.LastEventId;
    await Task.Delay(parser.ReconnectionInterval, ct);
}
```

Over three connections the browser log showed the ids continuing with no gaps or repeats:

```text
SSE: attempt 1 even id=0 data=0
...
SSE: attempt 1 even id=4 data=40
SSE: stream ended, LastEventId=4, retry=00:00:02
SSE: attempt 2 odd id=5 data=50
...
SSE: stream ended, LastEventId=9, retry=00:00:02
SSE: attempt 3 even id=10 data=100
```

`curl` with `-H 'Last-Event-ID: 7'` got ids 8 to 12 from the same endpoint, which confirms that the server reads the header. Two cautions for production. First, the real loop should also catch `HttpRequestException` and `IOException` (a dropped connection) and back off, because otherwise a server restart throws an exception that nothing observes. Second, only call `Task.Delay(parser.ReconnectionInterval)` after checking for a sensible value, since a server that never sends `retry:` should not decide your backoff.

## Gotchas worth knowing

- **Hosted setup on .NET 11.** When the ASP.NET Core project serves the WebAssembly client, use `app.MapStaticAssets()` on its own. The test first tried `UseStaticFiles()`, which returned 404 for the fingerprinted `blazor.webassembly.<hash>.js`. Adding `UseBlazorFrameworkFiles()` next to `MapStaticAssets()` returned 500 ("The request reached the end of the pipeline without executing the endpoint"). Adding `MapFallbackToFile("index.html")` on top of the client's SPA fallback gave an `AmbiguousMatchException` on `/`.
- **Synchronous reads throw.** `BrowserHttpReadStream` supports only async reads. `SseParser.EnumerateAsync` is fine, but `SseParser.Enumerate()` (the synchronous `IEnumerable` version) is not something to use in the browser.
- **CORS for a separate origin.** If the API is on a different origin, the SSE endpoint needs the same CORS policy as your other endpoints. If you send `Last-Event-ID` on reconnect, make sure the policy allows that request header too (`WithHeaders("Last-Event-ID")` or `AllowAnyHeader()`).
- **Compression and proxies.** Response compression or a buffering reverse proxy in front of Kestrel can hold events back even when the client streams correctly. If `curl -N` against the public URL also shows events arriving in bursts, the problem is on the server side. [Why ASP.NET Core JSON responses show hex numbers](/2026/11/why-aspnetcore-json-responses-have-hex-numbers-chunked-encoding/) explains the chunked framing that SSE depends on.
- **Timeouts.** `HttpClient.Timeout` (100 seconds by default) covers the whole request, but with `ResponseHeadersRead` it stops applying once the headers arrive, so a long-running stream is not cut off at 100 seconds. If a cancellation shows up as `TaskCanceledException` and you're not sure why, see [the TaskCanceledException guide](/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/).

The same server-side pattern drives token streaming in [the Claude API minimal API example](/2026/04/how-to-call-the-claude-api-from-a-net-11-minimal-api-with-streaming/), and the client code above reads it the same way. If you're still choosing a hosting model, [Blazor Server vs WebAssembly vs United](/2026/05/blazor-server-vs-webassembly-vs-united-in-dotnet-11/) covers the trade-offs, which matter here: on Blazor Server the "client" is server code, so this streaming fetch path doesn't apply.

## Sources

- [Streaming HTTP responses enabled by default in browser HTTP clients (.NET 10 breaking change)](https://learn.microsoft.com/en-us/dotnet/core/compatibility/networking/10.0/default-http-streaming)
- [Minimal API responses: Server-Sent Events](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/minimal-apis/responses)
- [Call a web API from Blazor: Fetch API request options and response streaming](https://learn.microsoft.com/en-us/aspnet/core/blazor/call-web-api)
- [SseParser API reference](https://learn.microsoft.com/en-us/dotnet/api/system.net.serversentevents.sseparser) and [SseItem&lt;T&gt;](https://learn.microsoft.com/en-us/dotnet/api/system.net.serversentevents.sseitem-1)
- [Stack Overflow: How to process ASP.NET Core 10.0 Server Sent Events in Blazor?](https://stackoverflow.com/questions/79618568)
