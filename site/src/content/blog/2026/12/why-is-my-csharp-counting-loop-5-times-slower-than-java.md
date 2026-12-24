---
title: "Why is my C# counting loop 5 times slower than Java?"
description: "A foreach with an if and count++ ran 4.6 times slower on .NET 11 than on JDK 21. The cause is branch misprediction, not unrolling or SIMD. One ternary fixes it: 220 ms to 26 ms, with JIT disassembly, JVM flag tests and benchmarks."
pubDate: 2026-12-24
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "performance"
  - "jit"
  - "java"
---

**Short answer:** the .NET JIT compiles `if (element > 100) count++;` inside a loop to a conditional branch, and on random data the CPU mispredicts that branch constantly. HotSpot's C2 compiler turns the same source into a conditional move, which cannot be mispredicted. Write `count += element > 100 ? 1 : 0;` instead and the C# compiler emits a comparison result that gets added, with no branch. On .NET 11.0.0 that took a 100-million-element loop from 220 ms to 26 ms, against 48 ms for the original loop on JDK 21. For more speed, use `Vector<T>`, and don't widen your `byte[]` to `int[]`: the vectorized byte version took 3.2 ms.

All numbers here are from an Apple M4 (arm64, macOS 27) running .NET 11.0.0 (SDK 11.0.100), .NET 10.0.10 (SDK 10.0.302) and Microsoft OpenJDK 21.0.13. The x64 section shows generated code only; nothing was timed on x64.

## The loop, in both languages

The question comes from [Stack Overflow](https://stackoverflow.com/questions/79675833), where the asker measured 0.43 s in C# and 0.077 s in Java on an AMD Zen 1 laptop with .NET 9. They had already done the usual things: Release build, no debugger, BenchmarkDotNet. The program reads 100,000,000 random bytes, widens them to an `int[]`, and counts how many are greater than 100.

```csharp
// .NET 11, C# 14
static int CountIf(int[] array)
{
    int count = 0;
    foreach (int element in array)
    {
        if (element > 100)
        {
            count++;
        }
    }
    return count;
}
```

```java
// JDK 21
static int countIf(int[] array) {
    int count = 0;
    for (int element : array) {
        if (element > 100) {
            count++;
        }
    }
    return count;
}
```

Each program ran six passes in one process. Typical passes after warmup:

| Runtime | Random data | Same distribution, sorted |
|---|---|---|
| .NET 11.0.0 | 219 ms | 38 ms |
| .NET 10.0.10 | 220 ms | 37 ms |
| JDK 21.0.13 | 48 ms | 20 ms |

That is a 4.6x gap on random data, close to the asker's 5.6x on very different hardware. The second column gives the cause away. Sorting changes neither the instructions nor the number of elements over 100, yet C# becomes almost six times faster. Only the order of the outcomes changed, so the cost has to come from predicting them.

## What RyuJIT generates for the if

This is the hot loop of `CountIf` on .NET 11, captured with `DOTNET_JitDisasm=CountIf`. The labels are renamed for readability:

```text
; .NET 11.0.0, arm64, Tier1-OSR
INCREMENT:
    add   w1, w1, #1          ; count++
NEXT:
    add   w0, w0, #1          ; i++
    cmp   w3, w0
    ble   DONE
LOOP:
    cmp   w0, w3              ; bounds check
    bhs   RANGE_FAIL
    ldr   w4, [x2, w0, UXTW #2]
    cmp   w4, #100
    ble   NEXT                ; <- depends on random data
    b     INCREMENT
```

The `ble NEXT` instruction is the problem. A modern CPU guesses the direction of each branch and speculatively runs ahead. The bounds check and the loop condition are guessed correctly virtually every time. The data-dependent branch is taken for roughly 40% of the elements in no pattern at all, so the guess is often wrong, and each wrong guess throws away the work done since.

You can watch the cost follow predictability by changing only the share of matching elements, placed at random (best of five passes, .NET 11):

| Elements that match | `if` | Ternary |
|---|---|---|
| 0% | 34.7 ms | 25.5 ms |
| 1% | 40.9 ms | 25.9 ms |
| 10% | 79.2 ms | 25.8 ms |
| 25% | 147.5 ms | 25.6 ms |
| 50% | 251.8 ms | 25.7 ms |
| 75% | 143.6 ms | 25.7 ms |
| 90% | 77.0 ms | 25.9 ms |
| 100% | 34.9 ms | 25.3 ms |

The `if` version peaks at a coin flip and is symmetric around it. If the loop were slow because of its instruction count, the 100% row (the most increments) would be the slowest. The ternary version does not care what the data looks like.

## Why Java does better: conditional moves, not unrolling or SIMD

The answers on the question offer several explanations: C2 unrolls the loop, C2 auto-vectorizes it, or C2 removes the branch. HotSpot has a flag for each, so they can be turned off one at a time:

| JVM flags | `if` loop |
|---|---|
| default | 48 ms |
| `-XX:-UseSuperWord` (no auto-vectorization) | 45 ms |
| `-XX:LoopUnrollLimit=0` (no unrolling) | 48 ms |
| `-XX:ConditionalMoveLimit=0` (no conditional moves) | 172 ms |
| `-XX:TieredStopAtLevel=1` (C1 only) | 266 ms |

Disabling vectorization or unrolling changes nothing that matters. Disabling conditional moves makes Java 3.6 times slower, and with only the simpler C1 compiler Java is slower than C#. So the gap is one optimization in C2: it converts the `if` into a conditional move, where both outcomes are computed and one is selected.

This agrees with [Peter Cordes' answer](https://stackoverflow.com/questions/79675833), which reached the same conclusion from the x64 assembly.

## RyuJIT can do this too, but declines inside loops

The .NET JIT has an if-conversion phase. It just refuses to run it on blocks inside a loop. From [ifconversion.cpp at v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/coreclr/jit/ifconversion.cpp):

```cpp
// Don't optimise the block if it is inside a loop. Loop-carried
// dependencies can cause significant stalls if if-converted.
// Detect via the block weight as that will be high when inside a loop.

if (m_startBlock->getBBWeight(m_compiler) > BB_UNITY_WEIGHT * 1.05)
{
    JITDUMP("Skipping if-conversion inside loop (via weight)\n");
    return false;
}
```

A second check catches loops the weight test misses. That one was extended in [PR #82170](https://github.com/dotnet/runtime/pull/82170) in February 2023, and the [regex benchmark regressions in issue #82106](https://github.com/dotnet/runtime/issues/82106) were closed as it merged.

The caution is reasonable. When a branch *is* predictable, the CPU speculates past it and `count` does not have to wait for the comparison. A conditional move forces every iteration to wait for the previous one. For a branch that is right 99% of the time, that can lose. The JIT does not know which case it has, so it picks the branch, and you have to say otherwise in the source.

It also means the runtime knobs don't help. `[MethodImpl(MethodImplOptions.AggressiveOptimization)]` gave 209 ms, `DOTNET_TieredPGO=0` 210 ms, and `DOTNET_TieredCompilation=0` between 210 and 219 ms. If you want to know what those switches do change, see [how tiered compilation works](/2026/07/what-is-tiered-compilation-and-how-do-i-reason-about-it/).

## The fix: add the comparison result

```csharp
// .NET 11, C# 14
static int CountTernary(int[] array)
{
    int count = 0;
    foreach (int element in array)
    {
        count += element > 100 ? 1 : 0;
    }
    return count;
}
```

The generated loop now has only predictable branches:

```text
; .NET 11.0.0, arm64, Tier1-OSR
LOOP:
    cmp   w0, w3              ; bounds check
    bhs   RANGE_FAIL
    ldr   w4, [x2, w0, UXTW #2]
    cmp   w4, #100
    cset  x4, gt              ; 1 if greater, else 0
    add   w1, w4, w1          ; count += that
    add   w0, w0, #1
    cmp   w3, w0
    bgt   LOOP
```

This does not go through the JIT's if-conversion phase, so the loop rule never applies. The `cset` is already there in the unoptimized Tier-0 code, because `condition ? 1 : 0` compiles to an IL comparison that pushes 0 or 1. There was never a branch to remove.

`count += Convert.ToInt32(element > 100);` performs the same, if you find that easier to read.

The same applies on x64. This is the .NET 10.0.10 code for `windows-x64`, produced with crossgen2:

```text
; if version                       ; ternary version
LOOP:                              LOOP:
  cmp  dword ptr [rcx], 100          cmp   dword ptr [rcx], 100
  jle  SHORT NEXT                    setg  r8b
  inc  eax                           movzx r8, r8b
NEXT:                                add   eax, r8d
  add  rcx, 4                        add   rcx, 4
  dec  edx                           dec   edx
  jne  SHORT LOOP                    jne   SHORT LOOP
```

The branchy version is *shorter*, a good reminder that counting instructions tells you little here.

## Rewrites that look the same but stay slow

Two near-identical ternaries do not help:

```csharp
// .NET 11, C# 14: still slow, 222 ms
count = element > 100 ? count + 1 : count;

// .NET 11, C# 14: still slow, 233 ms
sum += element > 100 ? element : 0;
```

In both, the disassembly still contains the `ble` branch. The `condition ? 1 : 0` shape becomes a plain comparison; these compile to a branch in IL, and then the JIT's loop rule keeps it as one. For a conditional sum, turn the 0 or 1 into a mask:

```csharp
// .NET 11, C# 14: 33 ms instead of 221 ms
long sum = 0;
foreach (int element in array)
{
    // -(1) is all ones, -(0) is all zeros
    sum += element & -(element > 100 ? 1 : 0);
}
```

LINQ is no way out either: `array.Count(e => e > 100)` took 228 ms.

## Going past Java with `Vector<T>`

RyuJIT does not auto-vectorize loops like this one, but writing it by hand is short. `Vector.GreaterThan` returns -1 in every matching lane, so subtracting the mask counts the matches:

```csharp
// .NET 11, C# 14
using System.Numerics;

static int CountVector(int[] array)
{
    var limit = new Vector<int>(100);
    var counts = Vector<int>.Zero;
    int i = 0;
    for (; i <= array.Length - Vector<int>.Count; i += Vector<int>.Count)
    {
        counts -= Vector.GreaterThan(new Vector<int>(array, i), limit);
    }

    int count = Vector.Sum(counts);
    for (; i < array.Length; i++)
    {
        count += array[i] > 100 ? 1 : 0;
    }
    return count;
}
```

The bigger win is in the data. The values started as bytes, and widening them to `int` quadruples the memory and cuts the lanes per vector by four. Working on the `byte[]` needs one extra step, because a byte lane overflows after 255 matches:

```csharp
// .NET 11, C# 14
using System.Numerics;

static int CountVectorBytes(byte[] array)
{
    var limit = new Vector<byte>(100);
    int width = Vector<byte>.Count;
    int count = 0, i = 0;
    while (i <= array.Length - width)
    {
        // a byte lane can hold 255 hits before it wraps
        var lanes = Vector<byte>.Zero;
        for (int n = 0; n < 255 && i <= array.Length - width; n++, i += width)
        {
            lanes -= Vector.GreaterThan(new Vector<byte>(array, i), limit);
        }
        Vector.Widen(lanes, out Vector<ushort> low, out Vector<ushort> high);
        // at most 510 per lane, so the ushort sum cannot overflow
        count += Vector.Sum(low + high);
    }
    for (; i < array.Length; i++)
    {
        count += array[i] > 100 ? 1 : 0;
    }
    return count;
}
```

Every variant was checked against the plain `if` loop on lengths from 0 to 100,003, including the block boundaries at 4,079 to 4,081 elements, plus an all-255 array to exercise the overflow guard.

## Benchmark: all variants, .NET 10 and .NET 11

BenchmarkDotNet 0.15.8, 100 million elements, 10 iterations after 3 warmups, in-process toolchain:

| Method | .NET 11.0.0 | .NET 10.0.10 |
|---|---|---|
| `int[]`, `if` | 219.6 ms | 219.1 ms |
| `int[]`, `if` + `AggressiveOptimization` | 209.4 ms | 211.3 ms |
| `int[]`, LINQ `Count` | 228.4 ms | 225.9 ms |
| `int[]`, `? count + 1 : count` | 221.7 ms | 220.7 ms |
| `int[]`, `? 1 : 0` | 26.0 ms | 25.8 ms |
| `int[]`, `Convert.ToInt32(bool)` | 25.9 ms | 26.0 ms |
| `int[]`, `Vector<int>` | 12.1 ms | 12.4 ms |
| `byte[]`, `if` | 219.5 ms | 221.0 ms |
| `byte[]`, `? 1 : 0` | 26.1 ms | 25.7 ms |
| `byte[]`, `Vector<byte>` | 3.2 ms | 3.2 ms |

Upgrading from .NET 10 to 11 changes nothing for this loop. Switching to `byte[]` without vectorizing doesn't either: the scalar loop is limited by its chain of one addition per element, not by memory.

Java benefits from the same source change, by the way. The ternary took the JDK 21 loop from 48 ms to 25 ms once warmed up, level with C#. With the source written this way, the two runtimes tie.

## When to leave the if alone

- **The branch is predictable.** Null checks, error paths and "almost always true" filters cost next to nothing as branches. At 0% matches the gap above was 35 ms against 26 ms over 100 million elements.
- **The body does real work.** The trick evaluates both sides every time. If the guarded code is expensive or has side effects, a branch is what you want.
- **The loop is not hot.** The difference is about 2 ns per element. Over a thousand items, that is 2 microseconds.

And check the build first: a Debug build of the same program took about 500 ms for the `if` loop and 435 ms for the ternary, so the fix nearly disappears there.

To test your own loop, sort the input and time it again. If it becomes several times faster with the same result, you have a misprediction problem. If not, look at bounds checks, memory access or allocations instead.

## How this was tested

Both programs fill an array with 100,000,000 bytes from `Random(42)`, widen it to `int[]`, and time six passes. The two languages generate different sequences from that seed, so the arrays are not identical, but the counts differ by only 0.01% (60,542,559 in C#, 60,549,989 in Java). Java timings are from `System.nanoTime()` rather than JMH. The disassembly needs no special build: set `DOTNET_JitDisasm=<method>` and `DOTNET_JitStdOutFile=<path>` on a Release build.

## Related

- [What is tiered compilation and how do I reason about it?](/2026/07/what-is-tiered-compilation-and-how-do-i-reason-about-it/)
- [ref T loop vs Span&lt;T&gt; indexing in C#](/2026/10/ref-t-loop-vs-span-t-indexing-in-csharp/)
- [What is Span&lt;T&gt;, and when does it actually make your code faster?](/2026/06/what-is-span-and-when-does-it-make-my-code-faster/)
- [RyuJIT trims more bounds checks in .NET 11](/2026/04/jit-bounds-check-elimination-index-from-end-dotnet-11-preview-3/)
- [Native AOT vs ReadyToRun vs JIT in .NET 11](/2026/05/native-aot-vs-readytorun-vs-jit-in-dotnet-11/)

## Sources

- [Stack Overflow: Why is this code 5 times slower in C# compared to Java?](https://stackoverflow.com/questions/79675833)
- [ifconversion.cpp at dotnet/runtime v11.0.0](https://github.com/dotnet/runtime/blob/v11.0.0/src/coreclr/jit/ifconversion.cpp)
- [dotnet/runtime PR #82170: Expand loop detection in if-conversion](https://github.com/dotnet/runtime/pull/82170)
- [dotnet/runtime issue #82106: regex benchmark regressions](https://github.com/dotnet/runtime/issues/82106)
- [Vector&lt;T&gt; struct (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.numerics.vector-1)
