---
title: "What does DateTime.Ticks represent when Kind is Unspecified in .NET?"
description: "DateTime.Ticks is always the wall-clock reading as 100 ns intervals since 0001-01-01 00:00 on the proleptic Gregorian calendar, whatever the Kind. Kind sits in the top two bits of the same 64-bit field, ==, CompareTo and subtraction ignore it, and only conversions care: ToUniversalTime treats Unspecified as local, ToLocalTime treats it as UTC. Verified on .NET 11.0.0 under four TZ values."
pubDate: 2026-12-08
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "datetime"
  - "timezones"
---

`DateTime.Ticks` is not "time since an instant". It is the wall-clock reading (year, month, day, hour, minute, second, fraction) turned into a count of 100-nanosecond intervals since 0001-01-01 00:00:00 on the Gregorian calendar. That number is pure calendar arithmetic, so it needs no time zone: `2025-05-03T02:10:36` is `638818350360000000` ticks whether `Kind` is `Unspecified`, `Utc` or `Local`, on any machine. `Kind` is a separate two-bit label stored next to the ticks, and on .NET 11 it is ignored by `==`, `CompareTo` and subtraction, and consulted only when you convert (`ToUniversalTime`, `ToLocalTime`, `new DateTimeOffset(dt)`, `TimeZoneInfo.ConvertTime*`). For `Unspecified`, `ToUniversalTime` assumes the value is local and `ToLocalTime` assumes it is UTC, which is where the bugs come from.

Everything below was run on .NET 11.0.0 (SDK 11.0.100, macOS arm64) with the same build executed under `TZ=UTC`, `TZ=Europe/Berlin`, `TZ=Asia/Tokyo` and `TZ=America/Los_Angeles`. The outputs quoted are from those runs.

## Where the confusing sentence in the docs comes from

The question comes up on [Stack Overflow](https://stackoverflow.com/questions/79899576) in this form: `DateTime.TryParse("2025-05-03T02:10:36", ...)` gives `Kind = Unspecified` and `Ticks = 638818350360000000`, and the [DateTime.Ticks docs](https://learn.microsoft.com/dotnet/api/system.datetime.ticks) say the ticks of an `Unspecified` value "represent the time elapsed time since 12:00:00 midnight, January 1, 0001 in the unknown time zone." How can you count elapsed time from a point without knowing which time zone that point is in?

The answer is that the docs are describing a local calendar reading, not an instant. Picture a wall clock with a calendar under it. "0001-01-01 00:00" on that clock and "2025-05-03 02:10:36" on that clock are both readings of the same unspecified clock, and the distance between the two readings is a fixed number of days, hours and seconds. Nobody needs to know where the clock hangs to compute that distance, because `DateTime` arithmetic assumes every day is exactly 86,400 seconds. No DST, no leap seconds, no offset. Jon Skeet's answer on the same question puts it well: an `Unspecified` `DateTime` behaves like Noda Time's `LocalDateTime`, a date and time with no zone attached, which happened at different instants in different parts of the world.

You can prove there is no zone involved by computing the ticks yourself:

```csharp
// .NET 11.0.0, C# 14
var u = new DateTime(2025, 5, 3, 2, 10, 36, DateTimeKind.Unspecified);

long manual = new DateOnly(2025, 5, 3).DayNumber * TimeSpan.TicksPerDay
            + new TimeSpan(2, 10, 36).Ticks;

Console.WriteLine($"{manual} {manual == u.Ticks}");
// 638818350360000000 True   (same output under UTC, Berlin, Tokyo, Los Angeles)
```

`DateOnly.DayNumber` is the number of days since 0001-01-01, `TimeSpan.TicksPerDay` is `864,000,000,000`, and the time of day is added on top. That is the entire calculation. The same holds for `DateTimeKind.Utc`: a UTC `DateTime`'s ticks are the UTC wall-clock reading counted the same way, which is why `new DateTime(1970, 1, 1).Ticks` is the well-known `621355968000000000` and `DateTime.UnixEpoch` is defined from it.

## Kind is two bits glued onto the same 64-bit field

Internally `DateTime` is a single `ulong _dateData`. In the [runtime source](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.CoreLib/src/System/DateTime.cs) the low 62 bits are the ticks (`TicksMask = 0x3FFFFFFFFFFFFFFF`) and the top two bits are the kind (`KindShift = 62`):

| Top two bits | Meaning |
| --- | --- |
| `00` | `Unspecified` |
| `01` | `Utc` (`KindUtc = 0x4000000000000000`) |
| `10` | `Local` (`KindLocal = 0x8000000000000000`) |
| `11` | `Local`, and the value falls in the repeated DST hour on the "standard time" side (`KindLocalAmbiguousDst`) |

`DateTime.SpecifyKind` swaps those two bits and leaves the ticks alone. That is visible from user code:

```csharp
// .NET 11.0.0, C# 14
var u = new DateTime(2025, 5, 3, 2, 10, 36, DateTimeKind.Unspecified);
var l = DateTime.SpecifyKind(u, DateTimeKind.Local);
var z = DateTime.SpecifyKind(u, DateTimeKind.Utc);

Console.WriteLine($"U={u.Ticks} L={l.Ticks} Z={z.Ticks}");
// U=638818350360000000 L=638818350360000000 Z=638818350360000000

Console.WriteLine($"0x{u.ToBinary():X16}");   // 0x08DD89E7B1357600  top bits 00
Console.WriteLine($"0x{z.ToBinary():X16}");   // 0x48DD89E7B1357600  top bits 01
Console.WriteLine($"0x{l.ToBinary():X16}");
// TZ=UTC:              0x88DD89E7B1357600
// TZ=Europe/Berlin:    0x88DD89D6EDACA600
// TZ=Asia/Tokyo:       0x88DD899C414DCE00
// TZ=America/Los_Angeles: 0x88DD8A225D944E00
```

`ToBinary()` for `Unspecified` and `Utc` is literally the internal field: same low bits, different top bits. For `Local` it is not. [`ToBinary`](https://learn.microsoft.com/dotnet/api/system.datetime.tobinary) converts a local value to UTC ticks before setting the `Local` flag, so that `FromBinary` on a machine in another zone can rebuild the correct local reading. That is why the `Local` line changes with `TZ` while `Ticks` itself does not. It is the only place in the type where the stored number is not the wall-clock reading you see.

## Equality, ordering and subtraction ignore Kind

Because ticks are compared as plain numbers, values with different kinds but the same reading are equal:

```csharp
// .NET 11.0.0, C# 14
Console.WriteLine($"{u == z} {u == l} {u.CompareTo(z)} {u.Equals(z)}");
// True True 0 True

var utc = new DateTime(2025, 5, 3, 2, 10, 36, DateTimeKind.Utc);
var local = DateTime.SpecifyKind(utc, DateTimeKind.Local);
Console.WriteLine(local - utc);
// 00:00:00   (in Tokyo, where these two are 9 hours apart in reality)
```

This is documented behaviour. The [`DateTime.Compare` docs](https://learn.microsoft.com/dotnet/api/system.datetime.compare) say it compares the `Ticks` properties and ignores `Kind`, and tell you to make sure both values are in the same time zone before comparing. The practical consequence: `DateTime.Now - DateTime.UtcNow` by ticks is your UTC offset (`01:00:00` in Berlin in December, `09:00:00` in Tokyo, `-08:00:00` in Los Angeles), and `deadline < DateTime.Now` where `deadline` came out of a database as `Unspecified` UTC is wrong by exactly that offset. The runtime will not warn you.

## Conversions are where Kind matters, and Unspecified is guessed both ways

The [`DateTimeKind` docs](https://learn.microsoft.com/dotnet/api/system.datetimekind) and the method docs spell out the rule, and it is asymmetric:

- `ToUniversalTime()` on `Unspecified` assumes the value is **local** and subtracts the local offset.
- `ToLocalTime()` on `Unspecified` assumes the value is **UTC** and adds the local offset.
- `new DateTimeOffset(dt)` on `Unspecified` assumes **local** and attaches the local offset.

Running the same `Unspecified` value through all three:

```csharp
// .NET 11.0.0, C# 14
var u = new DateTime(2025, 5, 3, 2, 10, 36); // Kind = Unspecified

Console.WriteLine(u.ToUniversalTime().ToString("O"));
Console.WriteLine(u.ToLocalTime().ToString("O"));
Console.WriteLine(u.ToUniversalTime().ToLocalTime().ToString("O"));
Console.WriteLine(new DateTimeOffset(u).ToString("O"));
```

| `TZ` | `ToUniversalTime()` | `ToLocalTime()` | `new DateTimeOffset(u)` |
| --- | --- | --- | --- |
| `UTC` | `02:10:36Z` | `02:10:36+00:00` | `02:10:36+00:00` |
| `Europe/Berlin` | `00:10:36Z` | `04:10:36+02:00` | `02:10:36+02:00` |
| `Asia/Tokyo` | `2025-05-02T17:10:36Z` | `11:10:36+09:00` | `02:10:36+09:00` |
| `America/Los_Angeles` | `09:10:36Z` | `2025-05-02T19:10:36-07:00` | `02:10:36-07:00` |

Same ticks, four machines, four different instants. In Berlin, `u.ToUniversalTime()` and `u.ToLocalTime()` end up four hours apart, because one guess subtracts two hours and the other adds two. On a dev box set to UTC every column agrees, which is exactly how this class of bug passes local testing and fails in production. The round trip `ToUniversalTime().ToLocalTime()` gets you back to `02:10:36` everywhere, but now with `Kind = Local`, so the original "no zone" meaning has been silently replaced with "this machine's zone".

If you know which zone an `Unspecified` value belongs to, say it explicitly instead of letting the runtime guess:

```csharp
// .NET 11.0.0, C# 14
var tokyo = TimeZoneInfo.FindSystemTimeZoneById("Asia/Tokyo");
Console.WriteLine(TimeZoneInfo.ConvertTimeToUtc(u, tokyo).ToString("O"));
// 2025-05-02T17:10:36.0000000Z   (identical under all four TZ values)
```

[`TimeZoneInfo.ConvertTimeToUtc(DateTime, TimeZoneInfo)`](https://learn.microsoft.com/dotnet/api/system.timezoneinfo.converttimetoutc) is the one conversion where `Unspecified` is the right input: it means "this reading, interpreted in this zone". Passing a `Local` value with a non-local zone throws `ArgumentException: The conversion could not be completed because the supplied DateTime did not have the Kind property set correctly`, so call `SpecifyKind(dt, DateTimeKind.Unspecified)` first if a value arrived labelled `Local` by mistake. On Linux containers the zone lookup itself can fail; see [fixing TimeZoneNotFoundException on Linux and Docker](/2026/11/fix-timezonenotfoundexception-time-zone-id-not-found-in-dotnet-on-linux/).

## DST gaps and overlaps: guessing versus throwing

A wall-clock reading with no zone can name a time that never happened in some zone, or one that happened twice. Europe/Berlin skipped 02:00-03:00 on 2025-03-30 and repeated 02:00-03:00 on 2025-10-26. The explicit API and the guessing API treat those differently:

```csharp
// .NET 11.0.0, C# 14
var berlin = TimeZoneInfo.FindSystemTimeZoneById("Europe/Berlin");

var gap = new DateTime(2025, 3, 30, 2, 30, 0);       // never existed in Berlin
Console.WriteLine(berlin.IsInvalidTime(gap));        // True
TimeZoneInfo.ConvertTimeToUtc(gap, berlin);
// ArgumentException: The supplied DateTime represents an invalid time.

// Same value, process running with TZ=Europe/Berlin:
Console.WriteLine(gap.ToUniversalTime().ToString("O"));
// 2025-03-30T01:30:00.0000000Z   (no exception, standard offset +01:00 applied)

var overlap = new DateTime(2025, 10, 26, 2, 30, 0);  // happened twice in Berlin
Console.WriteLine(berlin.IsAmbiguousTime(overlap));  // True
Console.WriteLine(string.Join(", ", berlin.GetAmbiguousTimeOffsets(overlap)));
// 01:00:00, 02:00:00
Console.WriteLine(TimeZoneInfo.ConvertTimeToUtc(overlap, berlin).ToString("O"));
// 2025-10-26T01:30:00.0000000Z   (standard-time interpretation picked)
```

`ConvertTimeToUtc` refuses to invent an instant for a skipped time; `ToUniversalTime` quietly does. For the repeated hour both pick the standard-time offset. If your data contains local readings from a DST zone, check `IsInvalidTime` and `IsAmbiguousTime` yourself and decide the policy, because the `Unspecified` value carries no information to decide it for you.

## The fourth state: a Local value that remembers which 02:30 it was

The `11` bit pattern in the table above exists for precisely the overlap case. When you convert two UTC instants that land on the same local reading, the resulting `Local` values have identical `Ticks` and compare equal, but they still convert back to different instants:

```csharp
// .NET 11.0.0, C# 14, run with TZ=Europe/Berlin
var a = new DateTime(2025, 10, 26, 0, 30, 0, DateTimeKind.Utc).ToLocalTime();
var b = new DateTime(2025, 10, 26, 1, 30, 0, DateTimeKind.Utc).ToLocalTime();

Console.WriteLine($"{a:O} {b:O}");
// 2025-10-26T02:30:00.0000000+02:00 2025-10-26T02:30:00.0000000+01:00
Console.WriteLine($"{a == b} {a.Ticks == b.Ticks}");
// True True
Console.WriteLine($"{a.ToUniversalTime():O} {b.ToUniversalTime():O}");
// 2025-10-26T00:30:00.0000000Z 2025-10-26T01:30:00.0000000Z
```

The hidden bit lives only in memory. Strip it with `SpecifyKind(b, DateTimeKind.Unspecified)` and convert again, and you get the standard-time guess (`01:30Z` here, so `a` would come back wrong). That is a strong hint that `DateTime` is the wrong type for persisting instants in local time: whatever the first conversion knew, the stored value forgets.

## Where Unspecified values come from

You rarely create `Unspecified` on purpose. The common sources, all confirmed on .NET 11.0.0 unless noted:

- `DateTime.Parse` / `TryParse` of a string with no `Z` and no offset, as in the original question. With `DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal` you get `Utc` instead.
- `new DateTime(y, m, d, ...)` without a `DateTimeKind` argument.
- System.Text.Json: `"2025-05-03T02:10:36"` deserializes to `Unspecified`, `"...Z"` to `Utc`, and `"...+02:00"` to `Local`, **converted to the machine's zone** (it came back as `00:10:36` in a `TZ=UTC` process). The original offset is lost. The [JSON DateTime post](/2026/05/fix-the-json-value-could-not-be-converted-to-system-datetime/) covers the formats System.Text.Json accepts.
- Database reads. ADO.NET providers generally return SQL Server `datetime2` and similar columns as `Unspecified`, because the column stores a reading, not an instant. Npgsql 6+ is the notable exception and maps `timestamptz` to `Utc`. If you are choosing column types, the [DateOnly vs DateTime scaffolding post](/2026/10/what-decides-whether-ef-core-scaffolds-a-sql-server-date-as-dateonly-or-datetime/) shows how EF Core decides.
- Serialization round trips through the `"O"` format: an `Unspecified` value prints as `2025-05-03T02:10:36.0000000` with no suffix, a `Utc` value with `Z`, and a `Local` value with the current offset (`+09:00` in Tokyo, `-07:00` in Los Angeles). Writing `Unspecified` to a log or a queue and reading it on another machine guarantees the reader guesses.

## What to do instead

Pick one of three disciplines and apply it at the boundary where the value enters your code:

1. **Instants in UTC.** If the value is a point in time (an event, a timestamp, a deadline), normalize to `DateTimeKind.Utc` as soon as you read it. When the source is a column you know holds UTC, `DateTime.SpecifyKind(value, DateTimeKind.Utc)` is correct and cheap; when the source is local in a known zone, use `TimeZoneInfo.ConvertTimeToUtc(value, zone)`. Never use `ToUniversalTime()` on an `Unspecified` value unless "this machine's zone" really is the intended source zone.
2. **Instants with their offset.** Use `DateTimeOffset`. It stores the reading and the offset, so equality compares instants (`UtcDateTime`), and two values with the same reading in different zones are no longer "equal". This is what Microsoft's [choosing between date and time types](https://learn.microsoft.com/dotnet/standard/datetime/choosing-between-datetime) guidance recommends as the default for instants.
3. **Readings with no zone.** If the value genuinely has no zone (a birthday, a store's opening hour, "run at 09:00 wherever the user is"), keep `Unspecified`, or better, use `DateOnly` and `TimeOnly`, which cannot be passed to `ToUniversalTime` by accident. Convert to an instant only at the point where you know the zone.

For tests, inject `TimeProvider` instead of calling `DateTime.Now` and run the suite under a non-UTC `TZ` at least once in CI. Every conversion difference above disappeared under `TZ=UTC` in these runs. If precise elapsed time is what you actually need, `DateTime` subtraction is the wrong tool anyway; [Stopwatch and its resolution caveats](/2026/11/when-is-stopwatch-not-high-resolution-in-dotnet/) is the better starting point. And if you are setting file timestamps, `File.SetLastWriteTime` and the `LastWriteTime` setter both treat `Unspecified` as local: see [LastWriteTime vs File.SetLastWriteTime](/2026/10/filesysteminfo-lastwritetime-setter-vs-file-setlastwritetime-in-dotnet/).

## Reproducing the results

The checks above come from one console project, `net11.0`, built with SDK 11.0.100 and run on runtime 11.0.0 on macOS arm64:

```bash
dotnet build -c Release
for tz in UTC Europe/Berlin Asia/Tokyo America/Los_Angeles; do
  TZ=$tz dotnet bin/Release/net11.0/ticks.dll
done
```

On Linux and macOS the `TZ` environment variable sets `TimeZoneInfo.Local` for the process, which makes it easy to run a whole matrix from one shell. On Windows, .NET takes the local zone from the OS rather than from `TZ`, so change the system zone or inject a `TimeProvider` with a custom `LocalTimeZone` instead. Only the `ToBinary()` value for `Local`, the conversion results and the `Now - UtcNow` difference changed between zones. `Ticks`, equality, comparison and the explicit `ConvertTimeToUtc(value, zone)` results were identical in all four runs.

## Sources

- [DateTime.Ticks](https://learn.microsoft.com/dotnet/api/system.datetime.ticks), [DateTime.Kind](https://learn.microsoft.com/dotnet/api/system.datetime.kind) and [DateTimeKind](https://learn.microsoft.com/dotnet/api/system.datetimekind) on Microsoft Learn
- [DateTime.ToUniversalTime](https://learn.microsoft.com/dotnet/api/system.datetime.touniversaltime), [DateTime.ToLocalTime](https://learn.microsoft.com/dotnet/api/system.datetime.tolocaltime) and [DateTime.ToBinary](https://learn.microsoft.com/dotnet/api/system.datetime.tobinary)
- [TimeZoneInfo.ConvertTimeToUtc](https://learn.microsoft.com/dotnet/api/system.timezoneinfo.converttimetoutc)
- [Choose between DateTime, DateOnly, DateTimeOffset, TimeSpan, TimeOnly, and TimeZoneInfo](https://learn.microsoft.com/dotnet/standard/datetime/choosing-between-datetime)
- [`DateTime.cs` in dotnet/runtime](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.CoreLib/src/System/DateTime.cs) for `TicksMask`, `KindShift` and `KindLocalAmbiguousDst`
- The original [Stack Overflow question](https://stackoverflow.com/questions/79899576) and its answers
