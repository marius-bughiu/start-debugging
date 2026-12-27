# UnsafeAccessor and reflection benchmarks

Use the .NET 8, 10 or 11 SDK. The `net8.0` build uses .NET 8 when available and otherwise runs on the next higher installed major runtime. Check that the five call paths agree before measuring.

```sh
dotnet run -c Release -- --verify
```

On runtime 8 or 10, run a short smoke check first. The second command runs ordinary measurements.

```sh
dotnet run -c Release -- --job Dry --filter '*'
dotnet run -c Release -- --filter '*'
```

On **runtime 11**, the pinned BenchmarkDotNet 0.15.8 can fail during validation with `GetRuntimeVersion not implemented for NotRecognized`. Run the benchmarks inside the host process instead.

```sh
dotnet run -c Release -- --job Dry --inProcess --filter '*'
dotnet run -c Release -- --inProcess --filter '*'
```

`Dry` checks execution only. The in-process option changes isolation, so keep that setting consistent across measurements. Check the actual runtime and retain the reports under `BenchmarkDotNet.Artifacts/`.

The public/private methods contain the same operation and disable inlining. A parameter supplies the input; each benchmark returns its result. Cached delegates are included alongside reflection lookup, cached reflection, direct calls, and an unsafe accessor. The reflection cases also perform argument-array/boxing work, which the allocation report exposes.

These cases answer a narrower question than a whole application's performance. Runtime, architecture, inlining, workload and allocation choices affect results. No universal “zero overhead” or speedup number is asserted.
