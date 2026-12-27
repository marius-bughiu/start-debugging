# GetGenericTypeDefinition benchmark

Use the .NET 8, 10 or 11 SDK. The project pins BenchmarkDotNet 0.13.12. The `net8.0` build runs on the next higher installed major runtime if .NET 8 is absent. Check the runtime shown in the benchmark report before interpreting results.

```sh
dotnet run -c Release -f net8.0 -- --verify
dotnet run -c Release -f net8.0 -- --job Dry --filter '*'
dotnet run -c Release -f net8.0 -- --filter '*'
```

For the historical comparison, install **both .NET 7 and .NET 8 runtimes**. The project keeps the out-of-support `net7.0` target for this comparison, so you may see warning `NETSDK1138`. Confirm that the report shows two distinct runtimes, .NET 7 and .NET 8. Running both builds on a newer runtime cannot reproduce this comparison.

```sh
dotnet run -c Release -f net8.0 -- --runtimes net7.0 net8.0 --filter '*'
```

The source stores `typeof(List<int>)` once and returns its generic type definition. This measures repeated calls on a known type, not first-use discovery, type loading, or an entire reflection-heavy application. `--verify` checks the result is `typeof(List<>)`. A `Dry` job validates execution only; use ordinary measurement jobs and preserve their environment/report output before drawing a timing conclusion.

Microsoft documented caching improvements in its [.NET 8 performance analysis](https://devblogs.microsoft.com/dotnet/performance-improvements-in-net-8/). That does not imply a fixed multiplier on every machine.
