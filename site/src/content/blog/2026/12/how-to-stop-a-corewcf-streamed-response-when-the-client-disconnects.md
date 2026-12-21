---
title: "How to stop a CoreWCF streamed response when the client disconnects"
description: "CoreWCF keeps reading your Stream after the client hangs up, because Kestrel silently discards writes to an aborted connection. Watch HttpContext.RequestAborted and return 0 from Read to end the message. Throwing stops the CPU burn but leaves the request stuck in flight forever. Reproduced on CoreWCF 1.9.2 and .NET 11."
pubDate: 2026-12-21
template: how-to
tags:
  - "corewcf"
  - "wcf"
  - "dotnet-11"
  - "aspnetcore"
  - "kestrel"
  - "cancellation"
---

When a CoreWCF service returns a `Stream` with `TransferMode.Streamed` and the client disconnects halfway, CoreWCF 1.9.2 keeps pulling from your stream and writing into the void until the stream ends on its own. For an unbounded or very large stream, that is a core pinned at 100% per abandoned download. The fix: grab `HttpContext.RequestAborted` in the operation (via `IHttpContextAccessor`), wrap your stream, and **return 0 from `Read` once the token is cancelled**. Do not throw from `Read`: throwing also stops the reads, but in the repro below every request that ended that way stayed in flight forever. Everything here was run on CoreWCF 1.9.2, .NET 11.0.0 (SDK 11.0.100, ASP.NET Core 11.0.0), System.ServiceModel.Http 10.1.0 on the client, macOS 27.0.1 arm64.

## Why CoreWCF keeps writing after the client is gone

The scenario comes from a [Stack Overflow question](https://stackoverflow.com/questions/79605462) (score 20, about 1,700 views) and the matching [CoreWCF issue #1580](https://github.com/CoreWCF/CoreWCF/issues/1580), which is still open as of CoreWCF 1.9.2 (released 2026-11-21). A service returns a stream with no end, a client reads 4 bytes and closes, and the server CPU stays pegged.

Two things combine to cause it:

1. **CoreWCF drives the copy loop, not your code.** Once your operation returns the `Stream`, the dispatcher (`ImmutableDispatchRuntime.ProcessMessageAsync` in the asker's profile) reads from it, encodes the bytes into the SOAP body, and writes them to the HTTP response until `Read` returns 0. Your service method has already returned; it has no say in the loop.
2. **Writes to an aborted Kestrel response do not throw.** When the client resets the connection, Kestrel fires `HttpContext.RequestAborted` and starts discarding output. Writes keep completing successfully, so nothing in CoreWCF's loop sees an exception. In the repro the server logged `RequestAborted fired` within milliseconds of the client leaving, and then kept reading at over 2 GB per second.

CoreWCF does not watch `RequestAborted` during the streamed write, so the loop only ends when your stream ends. With a finite stream that is wasted work. With an infinite one, it never ends.

## Reproducing the runaway read loop

The service is the one from the question, served over plain HTTP to keep the repro simple:

```csharp
// .NET 11 (SDK 11.0.100), CoreWCF.Http 1.9.2, CoreWCF.Primitives 1.9.2
using CoreWCF;
using CoreWCF.Configuration;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddServiceModelServices();
builder.WebHost.UseKestrel(o =>
{
    o.ListenLocalhost(5151);
    o.AllowSynchronousIO = true; // see the gotchas section
});

var app = builder.Build();
app.UseServiceModel(sb =>
{
    sb.AddService<StreamingService>();
    sb.AddServiceEndpoint<StreamingService, IStreamingService>(
        new BasicHttpBinding { TransferMode = TransferMode.Streamed },
        "/StreamingService.svc");
});
app.Run();

[ServiceContract]
public interface IStreamingService
{
    [OperationContract]
    Stream GetRandomStream();
}

public class StreamingService : IStreamingService
{
    public Stream GetRandomStream() => new RandomStream(Random.Shared);
}

// An endless stream of random bytes, as in the original question.
public sealed class RandomStream(Random random) : Stream
{
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => 0; set => throw new NotSupportedException(); }
    public override void Flush() { }
    public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
    public override int Read(Span<byte> buffer) { random.NextBytes(buffer); return buffer.Length; }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
```

The client reads 4 bytes, aborts the channel, and exits:

```csharp
// .NET 11 (SDK 11.0.100), System.ServiceModel.Http 10.1.0
using System.ServiceModel;

var factory = new ChannelFactory<IStreamingServiceChannel>(
    new BasicHttpBinding { TransferMode = TransferMode.Streamed, MaxReceivedMessageSize = long.MaxValue },
    new EndpointAddress("http://localhost:5151/StreamingService.svc"));
var channel = factory.CreateChannel();
channel.Open();
using (var stream = channel.GetRandomStream())
{
    var buffer = new byte[4];
    await stream.ReadExactlyAsync(buffer);
}
channel.Abort();
factory.Abort();

[ServiceContract]
public interface IStreamingService
{
    [OperationContract]
    Stream GetRandomStream();
}
public interface IStreamingServiceChannel : IStreamingService, IClientChannel;
```

The listings above are trimmed to the essentials. The test server also had a once-per-second counter of `Read` calls and bytes, a middleware around `UseServiceModel` that counted requests still in flight, and a log line on `RequestAborted`. With one client run, the client process exited in 0.14 s and the server printed:

```text
RequestAborted fired
[  4,0s] reads=   20510 totalMB=   1281,0 +MB/s= 1281,0
[  5,0s] reads=   55374 totalMB=   3460,7 +MB/s= 2179,7
[  6,0s] reads=   90657 totalMB=   5665,9 +MB/s= 2205,2
[  7,0s] reads=  125932 totalMB=   7870,6 +MB/s= 2204,8
```

`ps` reported the server at 101.8% CPU five seconds after the client was gone. The loop also blocks graceful shutdown: on SIGTERM the host took the full 30 second shutdown timeout and the reads continued until the process exited.

It gets worse with more clients. With 50 sequential clients each doing the same thing, the server (10 cores) hit 939% CPU, its own once-a-second log line came out every 20 to 30 seconds, and after 285 seconds only 30 of the 50 requests had even been accepted. Each abandoned download takes a core and keeps it.

## What does not fix it

**Kestrel's `MinResponseDataRate`.** It looks like the right knob, since it aborts responses that drain too slowly. Setting `o.Limits.MinResponseDataRate = new MinDataRate(240, TimeSpan.FromSeconds(5))` changed nothing: the connection is already aborted, Kestrel is discarding the writes, and there is no slow client left to time out. The server was still reading at 2.1 GB/s 40 seconds after the disconnect.

**`OperationContext` events.** `OperationContext.Current` is available inside the operation, but CoreWCF's `OperationContext` has no `Channel` to watch, and `OperationCompleted` only fires after the stream is finished, which is exactly what never happens here.

**Throwing from `Read`.** This is the approach in the accepted Stack Overflow answer: register on `RequestAborted`, dispose the stream, and throw `ObjectDisposedException` from `Read`. Throwing `OperationCanceledException` behaves the same. It does stop the CPU burn: the read count froze at 17 and the stream got disposed. But the request never finishes. Kestrel logged `the application aborted the connection`, and then the request pipeline simply never returned:

```text
Read: token cancelled, throwing OperationCanceledException
RandomStream.Dispose(True) after 17 reads
info: Microsoft.AspNetCore.Server.Kestrel.Connections[34]
      Connection id "0HNQVBCDB36AT", Request id "0HNQVBCDB36AT:00000001": the application aborted the connection.
OperationContext.OperationCompleted fired
```

The middleware around `UseServiceModel` never logged a return for that request, even 100 seconds later. Graceful shutdown then waited the full 30 seconds and logged `Some connections failed to abort during server shutdown`. With 200 aborted downloads, the in-flight counter sat at 200 and stayed there. The parked requests cost little memory in this test (managed heap around 1.3 MB) and no CPU, but each one is a request task that never completes, and graceful shutdown waits on them. That is a slow leak you do not want in a long-running service.

## The fix: end the stream when the request is aborted

Returning 0 from `Read` tells CoreWCF the stream ended normally. It finishes the SOAP message, the write to the dead connection is discarded as usual, the pipeline returns, and CoreWCF disposes your stream. The cleanest way to do it without touching every stream type you serve is a small wrapper.

1. Register `IHttpContextAccessor` and resolve your service from DI so it can take dependencies:

```csharp
// .NET 11, CoreWCF 1.9.2
builder.Services.AddServiceModelServices();
builder.Services.AddHttpContextAccessor();
builder.Services.AddSingleton<StreamingService>();
```

2. In the operation, read `RequestAborted` and wrap whatever stream you were going to return:

```csharp
// .NET 11, CoreWCF 1.9.2
public class StreamingService(IHttpContextAccessor accessor) : IStreamingService
{
    public Stream GetRandomStream()
    {
        var aborted = accessor.HttpContext?.RequestAborted ?? CancellationToken.None;
        return new AbortAwareStream(new RandomStream(Random.Shared), aborted);
    }
}
```

`IHttpContextAccessor.HttpContext` was non-null inside the CoreWCF operation in every run, because the operation runs on the same async flow as the ASP.NET Core request.

3. Add the wrapper. It forwards reads until the token is cancelled, then reports end of stream:

```csharp
// .NET 11, C# 14, CoreWCF 1.9.2
/// <summary>Ends a streamed CoreWCF response (EOF) once the HTTP request is aborted.</summary>
public sealed class AbortAwareStream(Stream inner, CancellationToken requestAborted) : Stream
{
    public override bool CanRead => inner.CanRead;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }
    public override void Flush() { }

    public override int Read(byte[] buffer, int offset, int count) =>
        requestAborted.IsCancellationRequested ? 0 : inner.Read(buffer, offset, count);

    public override int Read(Span<byte> buffer) =>
        requestAborted.IsCancellationRequested ? 0 : inner.Read(buffer);

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
        requestAborted.IsCancellationRequested ? 0 : await inner.ReadAsync(buffer, cancellationToken);

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
        ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    protected override void Dispose(bool disposing)
    {
        if (disposing) inner.Dispose();
        base.Dispose(disposing);
    }
}
```

With the wrapper in place, a single aborted download produced:

```text
RequestAborted fired
AbortAwareStream.Dispose
RandomStream.Dispose(True) after 17 reads
Pipeline returned after 0,04s
OperationContext.OperationCompleted fired
[  6,1s] ApplicationStopping
[  6,1s] ApplicationStopped
```

Reads stopped at 17 (about 0.9 MB, mostly what was already buffered before the reset reached the server), the request completed in 40 ms, the inner stream was disposed, and shutdown was instant. With 200 aborted downloads in a row: 200 pipelines returned, 200 wrappers and 200 inner streams disposed, 0 requests left in flight, server CPU at 1% afterwards.

Here is the comparison across all runs:

| Approach | Reads stop | Request completes | 200 aborts: still in flight | Graceful shutdown |
| --- | --- | --- | --- | --- |
| Nothing (baseline) | No, about 2.1 GB/s forever | No | n/a (server saturated) | Waits 30 s |
| `MinResponseDataRate` | No | No | not measured | Waits 30 s |
| Throw `OperationCanceledException` | Yes | No | 200 | Waits 30 s (single request run) |
| Dispose + throw `ObjectDisposedException` | Yes | No | 200 | Waits 30 s (single request run) |
| Return 0 (`AbortAwareStream`) | Yes | Yes, in 40 ms | 0 | Immediate |

## Gotchas and variants

**Check the token in every `Read` overload you override.** The repro only needed `AllowSynchronousIO`, which suggests synchronous reads and writes, but a different binding, encoder, or a future CoreWCF version may call `ReadAsync`. The wrapper covers both `Read` overloads and both `ReadAsync` overloads; the base `Stream` routes everything else into one of those.

**`AllowSynchronousIO` matters.** The asker set `AllowSynchronousIO = true` on Kestrel. Without it, this exact streamed endpoint answered every call, from the WCF client and from a hand-written SOAP POST with curl, with an empty `400 Bad Request`. If you turn it off to follow ASP.NET Core guidance, test your streamed operations first.

**A finite stream still wastes work.** Returning a 2 GB `FileStream` to a client that disconnects after 10 MB means CoreWCF reads and encodes the remaining 1.99 GB for nobody. The wrapper is worth it for any large streamed response, not just infinite ones. The same idea applies to plain ASP.NET Core endpoints that copy a stream to the response; see [how to stream a file from an ASP.NET Core endpoint without buffering](/2026/04/how-to-stream-a-file-from-an-aspnetcore-endpoint-without-buffering/) for that side.

**The client does not see a fault.** From CoreWCF's point of view the message ended normally. That is fine here, because the client already left. If your stream is generated work you need to roll back on cancellation (a database cursor, a temp file), do the cleanup in the inner stream's `Dispose`, which CoreWCF calls in both the normal and the aborted path.

**Producers that block need the token too.** If your inner stream waits on a queue or a slow source, `Read` might block before it ever checks the flag. Pass `RequestAborted` into the producer itself, the same way you would [propagate a CancellationToken through async methods](/2026/07/how-to-propagate-a-cancellationtoken-through-async-methods-in-dotnet-11/), and have it return 0 when cancelled rather than throw. If the only way out of a blocking call is to cancel it, catch the `OperationCanceledException` inside the inner stream and translate it to 0.

**Do not rely on `HttpContext` outside the operation.** Capture the token in the operation method, as above, where the accessor was verified to work. `IHttpContextAccessor` relies on async-local flow, so do not assume it still resolves from inside `Read`, which the dispatcher calls later. The [differences between System.Web's HttpContext and ASP.NET Core's](/2026/06/migrate-from-system-web-httpcontext-to-aspnetcore-httpcontext/) explain why there is no ambient static context to fall back on.

## Related

- [Migrating from .NET Framework 4.8 to .NET 11](/2026/05/migrate-from-dotnet-framework-4-8-to-dotnet-11-in-2026/) covers where CoreWCF fits when moving WCF services.
- [How to cancel a long-running task in C# without deadlocking](/2026/04/how-to-cancel-a-long-running-task-in-csharp-without-deadlocking/) for cooperative cancellation patterns that stop work cleanly.
- [How to stream a file from an ASP.NET Core endpoint without buffering](/2026/04/how-to-stream-a-file-from-an-aspnetcore-endpoint-without-buffering/) for the non-WCF streaming equivalent.

## Sources

- Stack Overflow: [CoreWCF stream continues to be written to after client disconnects](https://stackoverflow.com/questions/79605462)
- CoreWCF: [issue #1580, server stuck writing to stream after client disconnect](https://github.com/CoreWCF/CoreWCF/issues/1580) and [release v1.9.2](https://github.com/CoreWCF/CoreWCF/releases/tag/v1.9.2)
- Microsoft Learn: [`HttpContext.RequestAborted`](https://learn.microsoft.com/en-us/dotnet/api/microsoft.aspnetcore.http.httpcontext.requestaborted) and [`IHttpContextAccessor`](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/http-context)
- Microsoft Learn: [Kestrel limits, `MinResponseDataRate`](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/servers/kestrel/options)
