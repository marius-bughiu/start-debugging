---
title: "Fix: InvalidProgramException: Common Language Runtime detected an invalid program from ILGenerator.Emit"
description: "ILGenerator.Emit picks the overload from the operand's C# type: a byte with OpCodes.Ldc_I4 writes 1 byte, not 4. Cast operands to the type each opcode needs."
pubDate: 2026-12-09
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "reflection"
  - "jit"
---

When a `DynamicMethod` or an emitted method throws `InvalidProgramException: Common Language Runtime detected an invalid program.` on its first call, the most common cause is an operand of the wrong C# type. `ILGenerator.Emit(OpCode, x)` picks an overload from the static type of `x`, not from the opcode, so `il.Emit(OpCodes.Ldc_I4, someByte)` writes one operand byte where `ldc.i4` needs four. The next opcodes are swallowed into the operand and the JIT refuses the method. Cast the operand to what the opcode needs: `int` for `ldc.i4`, `sbyte` for `ldc.i4.s`, `long` for `ldc.i8`, `float` for `ldc.r4`, `double` for `ldc.r8`. If the operands are right, check the evaluation stack at every `ret` and branch target. Everything below was run on .NET 11.0.0 (SDK 11.0.100, C# 15) on macOS arm64.

## The exception and where it surfaces

```
System.InvalidProgramException: Common Language Runtime detected an invalid program.
   at Shl3(Int32)
   at Program.<Main>$(String[] args) in /.../Program.cs:line 14
```

The top frame is the dynamic method itself. `DynamicMethod.CreateDelegate` succeeds: the IL is only checked when the JIT compiles the method, which happens on the first call. If you call through `MethodInfo.Invoke`, the same exception arrives wrapped in a `TargetInvocationException`, so look at `InnerException`. A malformed branch produces a different wording of the same exception type: `The JIT compiler encountered invalid IL code or an internal limitation.`

## Why the wrong Emit overload corrupts the IL stream

`ILGenerator` is a byte writer. It has one `Emit` overload per operand encoding (`byte`, `sbyte`, `short`, `int`, `long`, `float`, `double`, plus tokens like `Type`, `MethodInfo`, `Label`) and it does not compare the overload you hit against the opcode's declared operand size. This is the `byte` overload in `RuntimeILGenerator` on the `release/11.0` branch of dotnet/runtime:

```csharp
// dotnet/runtime release/11.0, RuntimeILGenerator.cs
public override void Emit(OpCode opcode, byte arg)
{
    EnsureCapacity(4);
    InternalEmit(opcode);
    m_ILStream[m_length++] = arg;
}
```

The `sbyte` overload just forwards to it (`Emit(opcode, (byte)arg)`). Nothing checks that `opcode` is one whose operand is one byte.

The JIT, on the other hand, decodes the stream strictly by the ECMA-335 encoding: `ldc.i4` is `0x20` followed by a 4-byte little-endian `int32`, always. So if you write 1 byte, the JIT reads that byte plus the next 3 bytes of your following instructions as the constant, then tries to decode whatever is left as opcodes. Usually it runs past the end of the method or hits a byte that is not a valid opcode, and you get the exception.

This is exactly the shape of the [Stack Overflow question](https://stackoverflow.com/questions/79926077) that prompted this post: a MIPS-to-CIL JIT where `inst.ShiftAmount` was a `byte`.

## Minimal repro on .NET 11

```csharp
// .NET 11.0.0, C# 15
using System.Reflection.Emit;

byte shift = 3;
var dm = new DynamicMethod("Shl3", typeof(int), [typeof(int)]);
var il = dm.GetILGenerator();
il.Emit(OpCodes.Ldarg_0);
il.Emit(OpCodes.Ldc_I4, shift);   // binds to Emit(OpCode, byte)
il.Emit(OpCodes.Shl);
il.Emit(OpCodes.Ret);

var f = dm.CreateDelegate<Func<int, int>>();
Console.WriteLine("CreateDelegate succeeded");
Console.WriteLine(f(1));          // InvalidProgramException
```

The bytes that ended up in the method body, dumped after emission:

```
02 20 03 62 2A
```

Decoded the way the JIT decodes them:

- `02` is `ldarg.0`. Fine.
- `20` is `ldc.i4`, which wants 4 operand bytes: `03 62 2A` and then one byte past the end of the method. There is no `shl` and no `ret` any more, because they became part of a constant.

Change the one line to `il.Emit(OpCodes.Ldc_I4, (int)shift);` and the body becomes `02 19 62 2A` (`ldarg.0`, `ldc.i4.3`, `shl`, `ret`), and `f(1)` returns `8`.

## Which operand types are safe for each opcode

The surprising part is that some wrong combinations throw and others silently "work". I emitted `<opcode> <operand>; ret` into a `DynamicMethod` for each combination below and invoked it. The IL column is the raw method body.

| Emit call | Overload C# picks | IL bytes | Result |
|---|---|---|---|
| `Emit(Ldc_I4, (byte)5)` | `byte` | `20 05 2A` | InvalidProgramException |
| `Emit(Ldc_I4, (sbyte)5)` | `sbyte` | `20 05 2A` | InvalidProgramException |
| `Emit(Ldc_I4, (short)5)` | `short` | `20 05 00 2A` | InvalidProgramException |
| `Emit(Ldc_I4, (ushort)5)` | `int` | `1B 2A` | OK, 5 |
| `Emit(Ldc_I4, (char)5)` | `int` | `1B 2A` | OK, 5 |
| `Emit(Ldc_I4, 5)` | `int` | `1B 2A` | OK, 5 |
| `Emit(Ldc_I4, 5u)` | `long` | `20 05 00 00 00 00 00 00 00 2A` | OK, 5 (by accident) |
| `Emit(Ldc_I4, 5L)` | `long` | `20 05 00 00 00 00 00 00 00 2A` | OK, 5 (by accident) |
| `Emit(Ldc_I4, 0x1_0000_0005L)` | `long` | `20 05 00 00 00 01 00 00 00 2A` | OK, 5 (truncated, by accident) |
| `Emit(Ldc_I4_S, 5)` | `int` | `1F 05 00 00 00 2A` | OK, 5 (by accident) |
| `Emit(Ldc_I4_S, -1)` | `int` | `1F FF FF FF FF 2A` | InvalidProgramException |
| `Emit(Ldc_I4_S, (byte)200)` | `byte` | `1F C8 2A` | OK, but returns -56 |
| `Emit(Ldc_I8, 5)` | `int` | `21 05 00 00 00 2A` | InvalidProgramException |
| `Emit(Ldc_R4, 1.5)` | `double` | `22 00 00 00 00 00 00 F8 3F 2A` | InvalidProgramException |
| `Emit(Ldc_R8, 1.5f)` | `float` | `23 00 00 C0 3F 2A` | InvalidProgramException |
| `Emit(Ldarg_S, 0)` | `int` | `0E 00 00 00 00 2A` | OK, by accident |
| `Emit(Ldarg, (short)0)` | `short` | `FE 09 00 00 2A` | OK, correct encoding |

Four things fall out of this table.

**C# overload resolution decides, not the opcode.** `ushort` and `char` have an implicit conversion to `int`, and `int` is the best match among the numeric overloads, so they land on the correct overload by luck. `uint` has no implicit conversion to `int`, so it goes to `Emit(OpCode, long)` and writes 8 bytes. `short` has an exact-match `short` overload and writes 2 bytes. `byte` and `sbyte` have exact matches too.

**Extra zero bytes decode as `nop`.** Opcode `0x00` is `nop`. When the operand is too long and its high bytes are zero, the JIT reads the correct constant, then executes a few `nop`s, and the method works. That is why `Emit(Ldc_I4, 5L)` and `Emit(Ldc_I4_S, 5)` pass a unit test with small positive numbers and fail the day the value is negative (`FF` bytes are not a valid opcode) or large. With `0x1_0000_0005L`, the stray `01` byte decodes as the `break` instruction; in this run, without a debugger attached, it did nothing and the method returned the truncated value 5. Code that only works because the garbage happens to be harmless is a latent bug, not a fix.

**`ldc.i4.s` takes a signed byte.** `Emit(OpCodes.Ldc_I4_S, (byte)200)` encodes correctly as `1F C8` but the JIT sign-extends `0xC8`, so the method returns `-56`. Use `sbyte` for `ldc.i4.s`, or just use `ldc.i4` with an `int` and let `ILGenerator` shorten it (next point).

**`Emit(OpCode, int)` rewrites `ldc.i4` and `ldarg` for you.** The `int` overload special-cases several opcodes: `ldc.i4` with -1 to 8 becomes `ldc.i4.m1` to `ldc.i4.8`, other values in -128..127 become `ldc.i4.s`, and `ldarg`, `ldarga`, `starg` with small indexes become their short forms. That is why `Emit(OpCodes.Ldc_I4, 5)` produced `1B` (`ldc.i4.5`) and not `20 05 00 00 00`. The code has been in `ILGenerator` since at least .NET 6. The practical upshot: for `ldc.i4` the best habit is to always pass an `int` and let the generator pick the shortest valid encoding. Do not compute branch offsets or patch the byte stream by hand assuming `ldc.i4` is always 5 bytes.

The `PersistedAssemblyBuilder` generator in .NET 9 and later behaves the same way: the same four methods saved to disk produced `02 20 03 62 2A` for the `byte` operand and `02 19 62 2A` for the `int` operand.

## The fix: match the operand type to OpCode.OperandType

The direct fix is a cast at the call site:

```csharp
// .NET 11.0.0, C# 15
il.Emit(OpCodes.Ldc_I4, (int)inst.ShiftAmount);   // was: inst.ShiftAmount (a byte)
il.Emit(OpCodes.Ldc_I8, (long)value);
il.Emit(OpCodes.Ldc_R4, 1.5f);
il.Emit(OpCodes.Ldc_R8, 1.5d);
il.Emit(OpCodes.Ldarg_S, (byte)index);
il.Emit(OpCodes.Ldloc, (short)slot);              // or better: Emit(OpCodes.Ldloc, localBuilder)
```

Each `OpCodes` field page on MS Learn lists the one `Emit` overload that is valid for it (for `Ldc_I4` it is `ILGenerator.Emit(OpCode, Int32)`), and every `OpCode` carries its encoding in `OpCode.OperandType`. That makes a checked wrapper easy to write. This is worth it in any emitter that takes operand values from somewhere else (a decoded instruction, a config value, a generic numeric type), because those values often have a narrower type than the opcode needs:

```csharp
// .NET 11.0.0, C# 15
using System.Reflection.Emit;

static class ILGeneratorChecks
{
    // Throws when the C# type of the operand does not match the operand size the opcode declares.
    public static void EmitChecked<T>(this ILGenerator il, OpCode opcode, T arg) where T : struct
    {
        Type expected = opcode.OperandType switch
        {
            OperandType.InlineI => typeof(int),
            OperandType.ShortInlineI => opcode == OpCodes.Ldc_I4_S ? typeof(sbyte) : typeof(byte),
            OperandType.InlineI8 => typeof(long),
            OperandType.ShortInlineR => typeof(float),
            OperandType.InlineR => typeof(double),
            OperandType.ShortInlineVar => typeof(byte),
            OperandType.InlineVar => typeof(short),
            _ => throw new ArgumentException(
                $"{opcode.Name} takes a {opcode.OperandType} operand; use the matching Emit overload.")
        };
        if (typeof(T) != expected)
            throw new ArgumentException($"{opcode.Name} needs a {expected.Name} operand, got {typeof(T).Name}.");

        switch (arg)
        {
            case int v: il.Emit(opcode, v); break;
            case sbyte v: il.Emit(opcode, v); break;
            case byte v: il.Emit(opcode, v); break;
            case short v: il.Emit(opcode, v); break;
            case long v: il.Emit(opcode, v); break;
            case float v: il.Emit(opcode, v); break;
            case double v: il.Emit(opcode, v); break;
        }
    }
}
```

Running it against the bad calls from the table:

```
ldc.i4 needs a Int32 operand, got Byte.
ldc.r4 needs a Single operand, got Double.
ldarg.s needs a Byte operand, got Int32.
```

The error now points at the `Emit` call that wrote the bad bytes, instead of surfacing later from the JIT with no hint about which instruction is wrong. Because `T` is inferred from the argument, a `byte` stays a `byte` and is not silently widened the way plain overload resolution widens `ushort` to `int` or `uint` to `long`.

## When the operands are right: stack and signature mistakes

If every operand has the right type, the second big family is evaluation stack mistakes. These are the cases I ran on .NET 11.0.0 and what each one produced:

| Emitted body | Result |
|---|---|
| `ldc.i4.1; ldc.i4.2; ret` in an `int` method (two values left at `ret`) | InvalidProgramException |
| `ret` alone in an `int` method (empty stack at `ret`) | InvalidProgramException |
| `ldc.i4.1` with no `ret` at all | InvalidProgramException |
| `ldarg.1` in a method with one parameter | InvalidProgramException |
| `pop` on an empty stack | InvalidProgramException |
| `call string.get_Length` without loading a `this` | InvalidProgramException |
| A branch that reaches a label with stack depth 0 while fall-through reaches it with depth 1 | InvalidProgramException: "The JIT compiler encountered invalid IL code or an internal limitation." |
| `ldc.i4 42; ret` in a method declared to return `object` (missing `box`) | No InvalidProgramException. The method "returned", and the caller then failed with NullReferenceException |

The last row matters. The JIT rejects IL it cannot compile: bad encodings, stack underflow or overflow, inconsistent stack depth at merge points, references to arguments that do not exist. It does not run a full type-safety verifier, so a type mismatch such as an `int32` returned where an object reference is expected can compile and then crash somewhere else. If you get a strange `NullReferenceException`, `AccessViolationException`, or a wrong value out of an emitted method, review the types on the stack with the same care as the operand sizes. The fix for that row is `il.Emit(OpCodes.Box, typeof(int))` before `ret`.

A checklist for the stack family:

1. Every path ends in `ret` (or `throw`, or a branch).
2. At every `ret`, the stack holds exactly one value for a non-void method and nothing for a `void` one.
3. Every label is reached with the same stack depth and compatible types from every predecessor.
4. Instance calls have the receiver pushed first; `callvirt` on value types needs a `constrained.` prefix or a box.
5. `ldarg` indexes count `this` as argument 0 for instance methods. A `DynamicMethod` is static, so argument 0 is the first declared parameter.

## Seeing the bytes you actually emitted

When the exception gives you no instruction offset, look at the method body. Two ways that worked for this post:

**Save it with `PersistedAssemblyBuilder` (.NET 9+).** Emit the same body into a persisted assembly, save it, load it back, and read the IL with the public `MethodBody.GetILAsByteArray()`:

```csharp
// .NET 11.0.0, C# 15
using System.Reflection;
using System.Reflection.Emit;

var ab = new PersistedAssemblyBuilder(new AssemblyName("Emitted"), typeof(object).Assembly);
var tb = ab.DefineDynamicModule("Emitted")
           .DefineType("Emitted.Shifts", TypeAttributes.Public | TypeAttributes.Abstract | TypeAttributes.Sealed);

var m = tb.DefineMethod("ShlByteOperand", MethodAttributes.Public | MethodAttributes.Static,
                        typeof(int), [typeof(int)]);
var il = m.GetILGenerator();
byte shift = 3;
il.Emit(OpCodes.Ldarg_0);
il.Emit(OpCodes.Ldc_I4, shift);
il.Emit(OpCodes.Shl);
il.Emit(OpCodes.Ret);

tb.CreateType();
ab.Save("Emitted.dll");

var loaded = Assembly.LoadFrom(Path.GetFullPath("Emitted.dll"));
var body = loaded.GetType("Emitted.Shifts")!.GetMethod("ShlByteOperand")!.GetMethodBody()!;
Console.WriteLine(Convert.ToHexString(body.GetILAsByteArray()!));   // 022003622A
```

The saved DLL also opens in ILSpy or `ildasm`, and it is the input the [`dotnet-ilverify`](https://www.nuget.org/packages/dotnet-ilverify) tool expects if you want a verifier's opinion on stack and type errors. (I did not run ILVerify for this post; the byte dumps above were enough to explain every failure.)

**Peek at the generator's buffer while debugging.** `DynamicMethod.GetMethodBody()` throws `InvalidOperationException` on .NET 11, but in the CoreCLR implementation the bytes live in a private `m_ILStream` field on the generator, with the current length exposed publicly as `ILGenerator.ILOffset`. Reading that field with reflection is how the tables above were produced. It is an implementation detail that can change between versions, so keep it in debug-only diagnostics code.

A cheap sanity check you can leave in permanently: `ldc.i8`, `ldc.r4` and `ldc.r8` have fixed sizes (9, 5 and 9 bytes including the opcode), so assert on the `ILOffset` growth after emitting them; any other number is the overload bug. `ldc.i4` cannot be checked this way, because a wrong `byte` operand grows the stream by 2 bytes, the same as a legitimate `ldc.i4.s` produced by the `int` overload. That ambiguity is one more reason to route operands through a checked helper.

## Lookalikes that land on this page

- **`InvalidProgramException: Cannot create boxed ByRef-like values.`** This one is not about IL encoding. It comes from boxing a `Span<T>` or other `ref struct`, typically through reflection. See [reading a Span or ref struct property with reflection](/2026/12/how-to-read-a-span-or-ref-struct-property-with-reflection-in-csharp/).
- **`PlatformNotSupportedException` from `DynamicMethod..ctor`.** Native AOT has no JIT, so Reflection.Emit cannot work at all there. See [the Native AOT PlatformNotSupportedException fix](/2026/05/fix-platformnotsupportedexception-in-native-aot/).
- **InvalidProgramException from a library, not your code.** `Expression.Compile()` emits a `DynamicMethod` under the hood, and so do serializers, mappers and the DI container's IL-emit resolver. If the top frame is a lightweight function you did not write, update the library first and report it with the repro.

## Related

- [How Microsoft.Extensions.DependencyInjection resolves a service internally](/2026/11/how-does-microsoft-extensions-dependencyinjection-resolve-a-service-internally/), including the `DynamicMethod` its IL-emit resolver builds.
- [Activator.CreateInstance vs new T() vs compiled expressions](/2026/12/fastest-way-to-create-an-instance-from-a-type-in-csharp/), for when emitted or compiled factories are worth their JIT cost.
- [How to require a static lambda or delegate in C#](/2026/12/how-to-require-a-static-lambda-or-delegate-in-csharp/), which looks at what a compiled expression's `DynamicMethod` delegate looks like at runtime.

## Sources

- [ILGenerator.Emit overloads](https://learn.microsoft.com/en-us/dotnet/api/system.reflection.emit.ilgenerator.emit) and [OpCodes.Ldc_I4](https://learn.microsoft.com/en-us/dotnet/api/system.reflection.emit.opcodes.ldc_i4) on MS Learn.
- [OpCode.OperandType](https://learn.microsoft.com/en-us/dotnet/api/system.reflection.emit.opcode.operandtype) and the [OperandType enum](https://learn.microsoft.com/en-us/dotnet/api/system.reflection.emit.operandtype).
- [InvalidProgramException](https://learn.microsoft.com/en-us/dotnet/api/system.invalidprogramexception).
- [PersistedAssemblyBuilder](https://learn.microsoft.com/en-us/dotnet/api/system.reflection.emit.persistedassemblybuilder) (.NET 9+).
- [RuntimeILGenerator.cs on dotnet/runtime release/11.0](https://github.com/dotnet/runtime/blob/release/11.0/src/coreclr/System.Private.CoreLib/src/System/Reflection/Emit/RuntimeILGenerator.cs), for the `byte` overload and the `int` short-form rewriting.
- [ECMA-335](https://www.ecma-international.org/publications-and-standards/standards/ecma-335/), Partition III, for the instruction encodings.
- The [Stack Overflow question](https://stackoverflow.com/questions/79926077) with the MIPS emitter that hit this with a `byte` shift amount.
