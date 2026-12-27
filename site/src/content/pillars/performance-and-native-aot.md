---
title: "The performance and Native AOT cheat sheet"
description: "Making .NET code faster and smaller in one place: profiling, allocation and Span, caching, the JIT and GC work in .NET 11, and what Native AOT costs you."
tagline: "Measure first, then pick the knob."
pubDate: 2026-09-20
updatedDate: 2026-12-27
indexTags:
  - "performance"
  - "native-aot"
---

This pillar collects everything on the site about **making code faster and smaller** - profiling, allocation and `Span<T>` work, caching, JIT changes, and the constraints Native AOT puts on your code.

## What to read first

Measure first: [profiling with dotnet-trace](/2026/04/how-to-profile-a-dotnet-app-with-dotnet-trace-and-read-the-output/) and [diagnosing a managed memory leak with gcdump and dump](/2026/07/how-to-diagnose-a-managed-memory-leak-with-dotnet-gcdump-and-dotnet-dump/) are the loops to learn. Before tuning, [tiered compilation](/2026/07/what-is-tiered-compilation-and-how-do-i-reason-about-it/) and [PGO](/2026/07/what-is-pgo-in-dotnet-and-do-i-need-to-opt-in/) explain what the runtime already does for free.

For allocation, [what `Span<T>` actually speeds up](/2026/06/what-is-span-and-when-does-it-make-my-code-faster/) leads and [List vs Span vs ReadOnlySpan](/2026/05/list-vs-span-vs-readonlyspan-in-csharp/) picks the type. Shipping smaller? [Native AOT vs ReadyToRun vs JIT](/2026/05/native-aot-vs-readytorun-vs-jit-in-dotnet-11/) settles the fork, [what Native AOT costs you](/2026/06/what-is-native-aot-and-what-does-it-cost-you/) is the honest ledger, and [trim-safe code](/2026/07/what-is-trim-safe-code-and-how-do-i-write-it/) is the discipline; the failure you'll hit first is [reflection-based serialization disabled](/2026/07/fix-reflection-based-serialization-has-been-disabled-for-this-application/). On the server, [HybridCache vs IMemoryCache vs IDistributedCache](/2026/06/hybridcache-vs-imemorycache-vs-idistributedcache-in-dotnet-11/) and [detecting N+1 queries](/2026/05/how-to-detect-n-plus-1-queries-in-ef-core-11/) remove more time than any micro-optimisation. For hot code, [Activator.CreateInstance vs `new T()` vs compiled expressions](/2026/12/fastest-way-to-create-an-instance-from-a-type-in-csharp/) benchmarks cached factories, and [a slow counting loop](/2026/12/why-is-my-csharp-counting-loop-5-times-slower-than-java/) is branch misprediction.

## JSON metadata and reusable options

For a small console example, [disable reflection and serialize with a generated context](/2023/10/system-text-json-disable-reflection-based-serialization/). It reproduces the default failure and a working JSON round trip. When sharing configured options, [provide a resolver before calling `MakeReadOnly`](/2023/09/net-8-mark-jsonserializeroptions-as-readonly/); that guide also demonstrates copying a frozen options instance before changing it.

## What's on this page

The list below auto-collects posts tagged with any of: `performance`, `native-aot` - including Flutter and Dart posts. Newest first.

Companion pillars: [async and concurrency](/pillars/async-and-concurrency-in-csharp/) and [the .NET 11 tracker](/pillars/dotnet-11-tracker/).
