---
title: "How to parse a multipart response from HttpResponseMessage in .NET"
description: "HttpClient has no built-in multipart reader. Use MultipartReader from Microsoft.AspNetCore.WebUtilities to read a JSON part and a binary part from one response, stream large parts to disk, and recognise a body that only looks like multipart. Tested on .NET 10 and .NET 11."
pubDate: 2026-12-30
template: how-to
tags:
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "httpclient"
  - "multipart"
  - "aspnetcore"
---

**Short answer:** install the `Microsoft.AspNetCore.WebUtilities` package, take the `boundary` parameter from `response.Content.Headers.ContentType`, strip its quotes, and pass it with the response stream to `MultipartReader`. Call `ReadNextSectionAsync()` until it returns `null`, and finish reading each `section.Body` before asking for the next one. Don't call `ReadAsStringAsync()` on the whole response and split it, because that damages binary parts. If the `Content-Type` is `application/json` and the boundary text sits inside a JSON string, the response isn't multipart at all and the server needs the fix. The code below ran on .NET 11.0.0 with package 11.0.1 and on .NET 10.0.10 with package 10.0.16.

## Why casting to MultipartContent doesn't work

`System.Net.Http` has `MultipartContent` and `MultipartFormDataContent`, which look like the right types. They only build outgoing bodies. When a response arrives, `HttpClient` doesn't parse it, whatever the content type says. Printing the runtime type of `response.Content` for a real `multipart/mixed` response gives this:

```text
good CT: multipart/mixed; boundary="e43e3345-41a8-4807-8925-34d7bb1dbd70"
is MultipartContent: False System.Net.Http.HttpConnectionResponseContent
```

So `response.Content as MultipartContent` is always `null` for a response that came over the network. You need a parser, and ASP.NET Core already has one: `MultipartReader`, the class to use for streaming uploads on the server. It takes a boundary and a `Stream`, knows nothing about `HttpContext`, and ships as a standalone NuGet package. A console app or worker can use it without referencing the ASP.NET Core shared framework.

## Read a JSON part and a file part from one response

1. Add the package. Match its major version to your target framework.

   ```bash
   dotnet add package Microsoft.AspNetCore.WebUtilities
   ```

2. Send the request with `HttpCompletionOption.ResponseHeadersRead`, so `HttpClient` hands you the stream instead of buffering the body.
3. Check that the media type starts with `multipart/`, then read and unquote the `boundary` parameter.
4. Loop over the sections and fully consume each body before moving on.

Steps 3 and 4 fit in one extension method:

```csharp
// .NET 11 / .NET 10, Microsoft.AspNetCore.WebUtilities 11.0.1 / 10.0.16
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.WebUtilities;

public static class MultipartResponse
{
    public static async IAsyncEnumerable<MultipartSection> ReadSectionsAsync(
        this HttpResponseMessage response,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        MediaTypeHeaderValue? contentType = response.Content.Headers.ContentType;

        if (contentType?.MediaType?.StartsWith("multipart/", StringComparison.OrdinalIgnoreCase) != true)
            throw new InvalidDataException($"Expected multipart/*, got '{contentType}'.");

        string? boundary = contentType.Parameters
            .FirstOrDefault(p => p.Name.Equals("boundary", StringComparison.OrdinalIgnoreCase))
            ?.Value?.Trim('"');

        if (string.IsNullOrEmpty(boundary))
            throw new InvalidDataException("The multipart response has no boundary parameter.");

        await using Stream body = await response.Content.ReadAsStreamAsync(ct);
        var reader = new MultipartReader(boundary, body);

        while (await reader.ReadNextSectionAsync(ct) is { } section)
            yield return section;
    }
}
```

The caller decides what each part is. Here the JSON part becomes an object and the PDF goes to disk:

```csharp
// .NET 11, C# 15 (also runs on .NET 10, C# 14)
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Net.Http.Headers;

using var http = new HttpClient { BaseAddress = new Uri("http://localhost:5187") };
string folder = Directory.CreateTempSubdirectory().FullName;

using HttpResponseMessage response = await http.GetAsync(
    "/good", HttpCompletionOption.ResponseHeadersRead);
response.EnsureSuccessStatusCode();

Metadata? metadata = null;
string? savedTo = null;

await foreach (MultipartSection section in response.ReadSectionsAsync())
{
    MediaTypeHeaderValue.TryParse(section.ContentType, out var type);

    if (type?.MediaType == "application/json")
    {
        metadata = await JsonSerializer.DeserializeAsync<Metadata>(
            section.Body, JsonSerializerOptions.Web);
    }
    else if (type?.MediaType == "application/pdf")
    {
        savedTo = Path.Combine(folder, SafeFileName(section, "label.pdf"));
        await using FileStream file = File.Create(savedTo);
        await section.Body.CopyToAsync(file);
    }
    // Unhandled parts are skipped: the reader drains them on the next iteration.
}

Console.WriteLine($"{metadata} -> {Path.GetFileName(savedTo)}, {new FileInfo(savedTo!).Length} bytes");

static string SafeFileName(MultipartSection section, string fallback)
{
    if (!ContentDispositionHeaderValue.TryParse(section.ContentDisposition, out var cd))
        return fallback;

    string? raw = cd.FileNameStar.HasValue ? cd.FileNameStar.Value : cd.FileName.Value;
    string name = Path.GetFileName((raw ?? "").Trim('"').Replace('\\', '/'));
    return name is "" or "." or ".." ? fallback : name;
}

record Metadata(string RoutingId, string Genre);
```

Both runtimes printed the same line:

```text
Metadata { RoutingId = 4251, Genre = sci-fi } -> label.pdf, 1024 bytes
```

Two details in there are easy to get wrong:

- **There are two `MediaTypeHeaderValue` classes.** `HttpResponseMessage` uses the one in `System.Net.Http.Headers`. The package brings another in `Microsoft.Net.Http.Headers`, which is handy for parsing section headers because those are plain strings. Import only one namespace per file, or use `var`, to avoid the ambiguous reference error.
- **The file name is untrusted input.** One of the test parts declared `filename="../../big.bin"`. `SafeFileName` keeps only the last segment. If you don't need the server's name, generate your own.

## The endpoint used for testing

This is a minimal API that writes a valid `multipart/mixed` response, so you can run the client against something known to be good:

```csharp
// .NET 10, C# 14 - Microsoft.NET.Sdk.Web
using System.Net.Http.Headers;

var app = WebApplication.CreateBuilder(args).Build();

app.MapGet("/good", async (HttpContext context) =>
{
    using var multipart = new MultipartContent("mixed");
    multipart.Add(JsonContent.Create(new { routingId = "4251", genre = "sci-fi" }));

    var pdf = new ByteArrayContent(
        Enumerable.Range(0, 1024).Select(i => (byte)i).ToArray());
    pdf.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
    pdf.Headers.ContentDisposition =
        new ContentDispositionHeaderValue("attachment") { FileName = "label.pdf" };
    multipart.Add(pdf);

    context.Response.ContentType = multipart.Headers.ContentType!.ToString();
    await multipart.CopyToAsync(context.Response.Body);
});

app.Run("http://localhost:5187");
```

The "PDF" is every byte value from 0 to 255, four times over. That makes corruption obvious, which matters for the next section.

## What goes wrong if you split the string yourself

`ReadAsStringAsync()` followed by `Split(boundary)` looks fine while every part is text. With a binary part, decoding the body as UTF-8 replaces every invalid byte with `U+FFFD`, and the original value is gone. The test cut the file part out of the string and converted it back to bytes:

```text
via string: 2048 bytes, U+FFFD count 512
```

The 1,024-byte file came back as 2,048 bytes, with 512 bytes replaced. No later step can repair that. A real PDF or image would fail to open, and the usual symptom is a file somewhat larger than expected. `section.ReadAsStringAsync()` has the same problem if you call it on a binary section, so keep it for text parts and use `section.Body` for everything else.

## Consume each section before asking for the next

All sections share the one network stream. `ReadNextSectionAsync()` drains whatever is left of the current section before it finds the next, so a section you saved for later is empty. This code compiles, throws nothing, and loses the data:

```csharp
// Don't do this: the bodies are already drained when you read them
var sections = new List<MultipartSection>();
await foreach (var section in response.ReadSectionsAsync())
    sections.Add(section);

foreach (var section in sections)
{
    var copy = new MemoryStream();
    await section.Body.CopyToAsync(copy); // copies 0 bytes
}
```

Both parts gave a length of 0 in the test run. That also rules out calling `ToListAsync()` on the extension method. If you need random access to the parts, copy each body to a `MemoryStream` or a file inside the loop. It also means that you shouldn't return `section.Body` from a method that disposes the response.

## What streaming saves on a 200 MB part

The test served a small JSON part plus a 209,715,200-byte binary part over localhost and measured each approach in a fresh process with `/usr/bin/time -l`, on an Apple silicon Mac running macOS 27.0.1. These are single runs, so read them as orders of magnitude:

| Approach | Managed allocations | Peak memory, .NET 10 | Peak memory, .NET 11 |
| --- | --- | --- | --- |
| `ResponseHeadersRead` + `MultipartReader`, copied to a file | under 1 MB | 66 MB | 68 MB |
| Default `GetAsync` + `MultipartReader`, copied to a file | 456 MB | 719 MB | 489 MB |
| `ReadAsMultipartAsync()` from Web API Client 6.0.0 | 967 MB | 1,196 MB | 966 MB |

The completion option makes the difference, not only the parser. A plain `GetAsync` or `PostAsync` buffers the full body before `MultipartReader` sees a byte. `PostAsync` has no overload that takes a completion option, so for a POST build an `HttpRequestMessage` and call `SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct)`.

With `ResponseHeadersRead`, `HttpClient.Timeout` covers the request only until the headers arrive. Pass a `CancellationToken` with its own deadline to `ReadSectionsAsync` and to `CopyToAsync`, or a stalled server can hang the read. The article on [TaskCanceledException in HttpClient](/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/) covers how to tell those cancellations apart.

## The JSON body that only looks like multipart

The [Stack Overflow question](https://stackoverflow.com/questions/79822655) behind this post shows a response like this one:

```json
{
  "Result": "---Xu9dbUm7Qp7c7jepN9fh\r\nContent-Type: application/json\r\n...",
  "Id": 1,
  "Status": "RanToCompletion",
  "IsCompletedSuccessfully": true,
  "IsFaulted": false
}
```

`Result`, `Status` and `IsFaulted` are properties of `Task<T>`. The server built a multipart body, forgot an `await`, and serialized the task object as JSON. One line reproduces the same shape in ASP.NET Core:

```csharp
// Wrong: serializes the Task<string>, not the multipart body
app.MapGet("/oktask", () => Results.Ok(BuildMultipart().ReadAsStringAsync()));
```

Adding the missing `await` isn't enough, because you'd still send a JSON string. Returning the `MultipartContent` object doesn't work either. In the test, a minimal API serialized its headers and dropped the bodies completely:

```json
[{"headers":[{"key":"Content-Type","value":["application/json; charset=utf-8"]}]},
 {"headers":[{"key":"Content-Type","value":["application/pdf"]}, ...]}]
```

The server has to set the response content type and copy the bytes, as `/good` does above. On the client, the media type check in `ReadSectionsAsync` catches both cases with a clear message:

```text
InvalidDataException: Expected multipart/*, got 'application/json; charset=utf-8'.
```

If you can't change the server, you can still unwrap it. There is no boundary header, so take it from the first line, without the two leading dashes that belong to the delimiter:

```csharp
// Last resort for a multipart body wrapped in a JSON string
using JsonDocument doc = JsonDocument.Parse(json);
string inner = doc.RootElement.GetProperty("Result").GetString()!;
string boundary = inner[2..inner.IndexOf("\r\n", StringComparison.Ordinal)];

var reader = new MultipartReader(
    boundary, new MemoryStream(Encoding.UTF8.GetBytes(inner)));
```

This recovered the JSON part intact, but the 1,024-byte binary part came out as 2,048 bytes: the server had already decoded it as text. The workaround is only safe if the file part was base64 text to begin with.

## Decode base64 parts explicitly

`MultipartReader` doesn't act on `Content-Transfer-Encoding`. A part labelled `base64` reaches you as base64 text, and saving `section.Body` directly gives you a text file with a `.pdf` extension. Wrap the stream instead of loading it into a string:

```csharp
// .NET 11, using System.Security.Cryptography
bool isBase64 = section.Headers!.TryGetValue("Content-Transfer-Encoding", out var encoding)
    && encoding.ToString().Equals("base64", StringComparison.OrdinalIgnoreCase);

Stream body = isBase64
    ? new CryptoStream(section.Body, new FromBase64Transform(), CryptoStreamMode.Read)
    : section.Body;

await body.CopyToAsync(file);
```

`FromBase64Transform` ignores whitespace by default, so MIME-style line breaks are fine: a 300-byte payload with line breaks decoded byte for byte. Some servers send base64 without that header. If your saved PDF starts with `JVBERi0`, which is `%PDF-` in base64, that's what happened.

## Which exception points to which malformed body

The reader was also given a set of broken bodies. Several give the same message, and its hint that "the content may have already been read by another component" was wrong every time here:

| Body | Result |
| --- | --- |
| Text before the first boundary or after the last | Parsed normally |
| Only the closing boundary | No sections, no error |
| Boundary in the header doesn't match the body | `IOException: Unexpected end of Stream, the content may have already been read by another component.` |
| `boundary=--abc` in the header, `--abc` delimiter in the body | Same `IOException` |
| Connection data ends before the closing `--` | Same `IOException`, after the complete parts |
| `\n` line endings instead of `\r\n`, package 11.0.1 | `IOException: Unexpected data found on the boundary line.` |
| `\n` line endings instead of `\r\n`, package 10.0.16 | A section with no headers and no error, then the "end of Stream" `IOException` when you read it |

The fourth row is a common server bug. The delimiter in the body is `--` plus the boundary, so a header of `boundary=--abc` requires `----abc` in the body. If you see "Unexpected end of Stream", compare the header with the first line of the raw body before suspecting the network.

The last two rows differ because the check is newer than 10.0. In 10.0.16 the reader's source has a `Debug.Assert` for leftover text on the boundary line, which does nothing in the released build. In 11.0.0 it became a real exception.

### Quoted boundaries

`MultipartContent` always quotes its boundary, and `HttpClient` leaves the quotes in the parameter value. Older versions of `MultipartReader` compared them literally and never found a match, as reported in [dotnet/aspnetcore issue 31648](https://github.com/dotnet/aspnetcore/issues/31648). The constructor's source removes them at the v7.0.0 tag and later, but not at v6.0.0. `Trim('"')` in the helper makes the package version irrelevant.

### Limits

The reader allows 16 headers and 16,384 bytes of headers per section by default. There is no default limit on a section's body. If you don't trust the server, set `BodyLengthLimit` on the reader. Exceeding it throws `InvalidDataException: Multipart body length limit 100 exceeded.`, with your own number in place of 100.

## Does ReadAsMultipartAsync still work?

Yes. `Microsoft.AspNet.WebApi.Client` 6.0.0 provides `ReadAsMultipartAsync()`, and it parsed the test response correctly on .NET 10 and .NET 11:

```csharp
// Microsoft.AspNet.WebApi.Client 6.0.0
MultipartMemoryStreamProvider parts = await response.Content.ReadAsMultipartAsync();
byte[] pdf = await parts.Contents[1].ReadAsByteArrayAsync();
```

You get a list of `HttpContent` objects with typed headers and random access, which is convenient for small payloads and for porting .NET Framework code. The default provider keeps every part in memory, as the table above shows. It didn't decode the base64 part either. For new code, prefer `MultipartReader`, because it's maintained with ASP.NET Core and streams by default.

## Related

- [Streaming a file from an ASP.NET Core endpoint without buffering](/2026/04/how-to-stream-a-file-from-an-aspnetcore-endpoint-without-buffering/) covers the server side of large downloads.
- [Uploading a large file with streaming to Azure Blob Storage](/2026/04/how-to-upload-a-large-file-with-streaming-to-azure-blob-storage/) uses `MultipartReader` for requests.
- [Fix: HttpIOException, the response ended prematurely](/2026/09/fix-httpioexception-the-response-ended-prematurely-httpclient/) is the next stop if the body really is cut off in transit.
- [Unit testing code that uses HttpClient](/2026/04/how-to-unit-test-code-that-uses-httpclient/) shows how to feed a canned response to a parser like this one.

## Sources

- [MultipartReader class](https://learn.microsoft.com/en-us/dotnet/api/microsoft.aspnetcore.webutilities.multipartreader), Microsoft Learn
- [MultipartReader source at v11.0.0](https://github.com/dotnet/aspnetcore/blob/v11.0.0/src/Http/WebUtilities/src/MultipartReader.cs) and [MultipartReaderStream source at v10.0.16](https://github.com/dotnet/aspnetcore/blob/v10.0.16/src/Http/WebUtilities/src/MultipartReaderStream.cs), dotnet/aspnetcore
- [HttpClient.Timeout](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpclient.timeout) and [HttpCompletionOption](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpcompletionoption), Microsoft Learn
- [RFC 2046, section 5.1: Multipart media type](https://www.rfc-editor.org/rfc/rfc2046#section-5.1)
- [How do I parse multipart content from an HttpResponseMessage?](https://stackoverflow.com/questions/79822655), Stack Overflow, where Charlieface identified the serialized task and suggested `MultipartReader`
