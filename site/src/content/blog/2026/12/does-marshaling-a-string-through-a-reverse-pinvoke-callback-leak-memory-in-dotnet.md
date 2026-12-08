---
title: "Does marshaling a string through a reverse P/Invoke callback leak memory in .NET?"
description: "Only when the string travels from managed back to native. A string the native side passes into a C# callback is safe, but a string the callback returns, or assigns to a ref parameter, is a fresh CoTaskMemAlloc buffer the native caller must free. Measured on .NET 11.0.0: 224 bytes leaked per call for a 100-char string until the native side frees it, and a ref parameter's incoming buffer is always freed and replaced."
pubDate: 2026-12-08
tags:
  - "dotnet"
  - "dotnet-11"
  - "csharp"
  - "interop"
  - "native-interop"
---

Yes, but only in one direction. When native code calls a C# delegate (reverse P/Invoke) and the string flows from managed to native, as a return value or through a `ref string` parameter the callback assigns, the runtime allocates a new native buffer with `CoTaskMemAlloc` and hands ownership to the native caller. If the native side never calls `CoTaskMemFree` (or `free()` on Linux and macOS, where the two are the same allocator), that buffer leaks on every call. A string passed from native into the callback does not leak. All numbers below were measured on .NET 11.0.0 (osx-arm64, macOS 27.0.1) with a clang 21 native library calling a C# delegate one million times per scenario.

## Why the docs seem to say the opposite

The question usually starts with this line from the [default string marshalling docs](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/default-marshalling-for-strings): "Native code is only responsible for releasing the memory when the string is passed by reference and it assigns a new value. Otherwise, the .NET runtime owns the memory and will release it after the call."

That sentence describes a normal P/Invoke, where managed code is the caller. The caller allocates the native copy of the string, the callee reads it, and once the call returns the caller (the runtime) frees it. The callee only owns memory it created itself, which is the "assigns a new value" case.

Reverse P/Invoke flips the roles. Native code is the caller and managed code is the callee. The rules are the same, just mirrored:

- A string native passes **in** belongs to native. The runtime copies it into a managed `string` and never touches the native buffer.
- A string managed passes **out** (return value, or a `ref`/`out` parameter it writes) is a new allocation created by the callee. Once the stub returns, the runtime has no handle to it anymore. The caller, which is now your C or C++ code, owns it.

So the asker's C++ code in the [original Stack Overflow question](https://stackoverflow.com/questions/79995769) did leak: it passed a `nullptr` by reference, the C# callback assigned a string, and the C++ side used the returned `wchar_t*` without ever freeing it. The accepted answer there is correct. What follows measures it, and covers two ownership rules that are easy to get wrong in the opposite direction.

## The repro: one native library, six ownership patterns

The native side is plain C, built as a dylib. It calls a callback in a loop and reports how much of the default malloc zone is in use, which is a precise way to see native leaks without waiting for RSS to move.

```c
// clang 21, macOS arm64: clang -O2 -shared -o libcb.dylib cb.c
#include <stdlib.h>
#include <stdint.h>
#include <malloc/malloc.h>
typedef uint16_t char16_t;

typedef void      (*in_cb)(const char16_t* s);
typedef char16_t* (*ret_cb)(void);
typedef void      (*ref_cb)(char16_t** s);

static char16_t* make(int n, char16_t ch) {
    char16_t* p = malloc(sizeof(char16_t) * (n + 1));
    for (int i = 0; i < n; i++) p[i] = ch;
    p[n] = 0;
    return p;
}

size_t heap_in_use(void) {
    malloc_statistics_t st;
    malloc_zone_statistics(NULL, &st);
    return st.size_in_use;
}

// A: native string passed IN to managed. Native owns its buffer.
void run_in(in_cb cb, int n) {
    char16_t* s = make(100, u'A');
    for (int i = 0; i < n; i++) cb(s);
    free(s);
}

// B: managed RETURNS a string.
void run_ret(ret_cb cb, int n, int free_it) {
    for (int i = 0; i < n; i++) {
        char16_t* r = cb();
        if (free_it) free(r);
    }
}

// C: by-ref, native passes NULL, managed assigns.
void run_ref_null(ref_cb cb, int n, int free_it) {
    for (int i = 0; i < n; i++) {
        char16_t* p = NULL;
        cb(&p);
        if (free_it) free(p);
    }
}

// D: by-ref, native passes its own heap buffer. Frees whatever comes back.
int run_ref_owned(ref_cb cb, int n) {
    int changed = 0;
    for (int i = 0; i < n; i++) {
        char16_t* orig = make(1000, u'B');
        orig[300] = 0; // 300-char string in a 2002-byte block
        char16_t* p = orig;
        cb(&p);
        if (p != orig) changed++;
        free(p);
    }
    return changed;
}

// E: by-ref with a buffer that is not on the heap.
void run_ref_literal(ref_cb cb) {
    static char16_t lit[] = u"literal";
    char16_t* p = lit;
    cb(&p);
}

// F: raw pointers, no marshalling ([UnmanagedCallersOnly]).
typedef char16_t* (*raw_ret_cb)(void);
void run_raw_ret(raw_ret_cb cb, int n) {
    for (int i = 0; i < n; i++) free(cb());
}
```

In scenario D the original buffer is deliberately oversized (2002 bytes for a 300-char string). If the runtime frees it and allocates a fresh copy, the new copy lands in a different size class, so a changed pointer proves a reallocation rather than malloc handing back the same block.

The managed side uses classic delegates with `[MarshalAs(UnmanagedType.LPWStr)]`, the same shape as the question, plus one `[UnmanagedCallersOnly]` function pointer:

```csharp
// .NET 11.0.0, C# 14, <AllowUnsafeBlocks>true</AllowUnsafeBlocks>
using System;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;

static unsafe class Program
{
    const string Lib = "libcb";
    const int N = 1_000_000;
    static readonly string Payload = new('Z', 100);

    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate void InCb([MarshalAs(UnmanagedType.LPWStr)] string s);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    [return: MarshalAs(UnmanagedType.LPWStr)]
    delegate string RetCb();
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate void RefCb([MarshalAs(UnmanagedType.LPWStr)] ref string s);

    [DllImport(Lib)] static extern nuint heap_in_use();
    [DllImport(Lib)] static extern void run_in(InCb cb, int n);
    [DllImport(Lib)] static extern void run_ret(RetCb cb, int n, int freeIt);
    [DllImport(Lib)] static extern void run_ref_null(RefCb cb, int n, int freeIt);
    [DllImport(Lib)] static extern int run_ref_owned(RefCb cb, int n);
    [DllImport(Lib)] static extern void run_ref_literal(RefCb cb);
    [DllImport(Lib)] static extern void run_raw_ret(delegate* unmanaged[Cdecl]<char*> cb, int n);

    static int seen;
    static void OnIn(string s) => seen += s.Length;
    static string OnRet() => Payload;
    static void OnRefAssign(ref string s) => s = Payload;
    static void OnRefTouchNothing(ref string s) => seen += s?.Length ?? 0;

    [UnmanagedCallersOnly(CallConvs = [typeof(CallConvCdecl)])]
    static char* OnRawRet() => (char*)Marshal.StringToCoTaskMemUni(Payload);

    static void Measure(string name, Action run)
    {
        GC.Collect(); GC.WaitForPendingFinalizers(); GC.Collect();
        long before = (long)heap_in_use();
        run();
        GC.Collect(); GC.WaitForPendingFinalizers(); GC.Collect();
        long after = (long)heap_in_use();
        Console.WriteLine($"{name,-44} {(after - before) / 1048576.0,8:F1} MB ({(after - before) / (double)N:F1} B/call)");
    }

    static void Main()
    {
        Console.WriteLine($"{RuntimeInformation.FrameworkDescription} {RuntimeInformation.RuntimeIdentifier}, {N:N0} calls each, 100-char payload");
        InCb inCb = OnIn; RetCb retCb = OnRet;
        RefCb refAssign = OnRefAssign, refNothing = OnRefTouchNothing;

        Measure("A  in string", () => run_in(inCb, N));
        Measure("B1 return string, no free", () => run_ret(retCb, N, 0));
        Measure("B2 return string, native free()s", () => run_ret(retCb, N, 1));
        Measure("C1 ref string from NULL, no free", () => run_ref_null(refAssign, N, 0));
        Measure("C2 ref string from NULL, native free()s", () => run_ref_null(refAssign, N, 1));
        int c1 = 0, c2 = 0;
        Measure("D1 ref owned buffer, managed assigns", () => c1 = run_ref_owned(refAssign, N));
        Measure("D2 ref owned buffer, managed only reads", () => c2 = run_ref_owned(refNothing, N));
        Console.WriteLine($"   pointer replaced: D1 {c1:N0}/{N:N0}, D2 {c2:N0}/{N:N0}");
        Measure("F  [UnmanagedCallersOnly] char*", () => run_raw_ret(&OnRawRet, N));

        GC.KeepAlive(inCb); GC.KeepAlive(retCb);
        GC.KeepAlive(refAssign); GC.KeepAlive(refNothing);
    }
}
```

Build with `dotnet build -c Release` against SDK 11.0.100, copy `libcb.dylib` next to `app.dll`, and run it. The output, unedited apart from the column labels:

```text
.NET 11.0.0 osx-arm64, 1,000,000 calls each, 100-char payload
A  in string                                      0.0 MB (0.0 B/call)
B1 return string, no free                       213.6 MB (224.0 B/call)
B2 return string, native free()s                  0.0 MB (0.0 B/call)
C1 ref string from NULL, no free                213.6 MB (224.0 B/call)
C2 ref string from NULL, native free()s           0.0 MB (0.0 B/call)
D1 ref owned buffer, managed assigns              0.0 MB (0.0 B/call)
D2 ref owned buffer, managed only reads           0.0 MB (0.0 B/call)
   pointer replaced: D1 1,000,000/1,000,000, D2 1,000,000/1,000,000
F  [UnmanagedCallersOnly] char*                   0.0 MB (0.0 B/call)
```

The whole run takes well under a second, which also shows the marshalling stubs are not slow, just easy to misuse.

## What the numbers say

**Scenario A (string into the callback) does not leak.** The runtime builds a managed `string` from the native buffer and the GC collects it. The native buffer is never freed by the runtime, which is why native can pass a stack array or a literal here safely.

**Scenarios B1 and C1 leak exactly one string per call.** A 100-char UTF-16 string needs 202 bytes; the malloc zone grows by 224 bytes per call, the allocation plus allocator rounding. That is the steady, linear growth the Stack Overflow asker saw. Returning the string and assigning it through `ref` are the same thing from an ownership point of view: native receives a pointer it did not allocate and is expected to release it.

**B2 and C2 are the fix.** One `free()` per call on macOS and Linux (or `CoTaskMemFree` on Windows) and the delta is zero.

**D1 and D2 are the part most answers skip.** When native passes a buffer it already owns through a `ref string` parameter, the reverse-P/Invoke stub frees that incoming buffer and writes a newly allocated copy into the pointer. It does this on every call, **even when the C# callback never assigns the parameter** (D2). The heap delta stays at zero only because the native code frees whatever pointer it gets back. Two consequences follow:

1. After the callback returns, the native pointer you passed in is dangling. Any other copy of that pointer is now a use-after-free.
2. The buffer you pass by reference must come from the same allocator the runtime uses to free it.

**Scenario E proves point 2 the hard way.** Passing a pointer to a static array (not heap memory) through `ref string` kills the process:

```text
passing a static (non-heap) buffer by ref...
exit code: 134
```

The callback runs, the process aborts with `SIGABRT` (exit code 134), and the line after the call never prints. That matches the stub handing a non-heap pointer to `free()`. On Windows, expect the same mistake to surface as heap corruption from `CoTaskMemFree` on a stack, static, or `new[]` buffer, often far away from the actual bug.

**Scenario F (`[UnmanagedCallersOnly]`) has no hidden rules.** The callback takes and returns raw `char*`, so nothing is copied or freed behind your back. The managed code allocates explicitly with `Marshal.StringToCoTaskMemUni`, and the native code frees explicitly. Ownership is visible in both files.

## Which allocator, on which OS

The runtime's string marshaller allocates with the COM task allocator:

- **Windows**: `CoTaskMemAlloc`. Native code must release it with `CoTaskMemFree`. Calling `free()` or `delete[]` on it corrupts the heap, because those are different allocators. For `UnmanagedType.BStr` it is `SysAllocString` / `SysFreeString` instead.
- **Linux and macOS**: there is no COM, and the task allocator is the C heap. In [`Marshal.Unix.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Private.CoreLib/src/System/Runtime/InteropServices/Marshal.Unix.cs) on the `release/11.0` branch, `AllocCoTaskMem` forwards to `AllocHGlobal`, which calls `NativeMemory.Alloc`, a thin wrapper over `malloc`. That is why plain `free()` worked in the repro above.

The [native interop best practices](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices) put it bluntly: never mix `malloc`/`free` with `CoTaskMemAlloc`/`CoTaskMemFree`. If your native library is cross-platform, write a tiny helper so the code is correct on Windows too:

```cpp
// C++17, any compiler
#include <memory>
#ifdef _WIN32
  #include <objbase.h>
  inline void free_clr_string(void* p) noexcept { CoTaskMemFree(p); }
#else
  #include <cstdlib>
  inline void free_clr_string(void* p) noexcept { std::free(p); }
#endif

// char16_t is UTF-16 on every OS; wchar_t is 32-bit on Linux and macOS
struct clr_string_deleter { void operator()(char16_t* p) const noexcept { free_clr_string(p); } };
using clr_wstring = std::unique_ptr<char16_t, clr_string_deleter>;

void Test() {
    char16_t* raw = nullptr;
    cb_CppTest(&raw);          // C# assigns a new string
    clr_wstring owned(raw);    // freed on scope exit, nullptr-safe
    // use owned.get()
}
```

The helper uses `char16_t` rather than `wchar_t` on purpose. `wchar_t` is 16-bit only on Windows; on Linux and macOS it is 32-bit, while `UnmanagedType.LPWStr` is always UTF-16. The asker's `wchar_t*` code is only correct on Windows.

## Fixes, from least to most change

### 1. Free the returned string on the native side

This is the smallest change and the one the accepted Stack Overflow answer gives. Every pointer that comes back from a managed callback through a return value or a `ref`/`out` string parameter gets exactly one `CoTaskMemFree` (Windows) or `free` (elsewhere). It is safe to call on `nullptr`.

### 2. Never pass a non-heap buffer through a `ref string`

If native code wants managed code to fill a buffer, either pass `NULL` and free what comes back, or change the contract so managed code writes into a caller-supplied buffer (see option 3). Do not hand a stack array, a string literal, or a `std::wstring::data()` pointer to a `ref string` callback, because the stub will try to free it.

### 3. Let native own the buffer, and copy into it

Change the callback to take a buffer and a capacity and return the required length. Managed code copies with `AsSpan().CopyTo(...)`, nothing crosses the boundary as an allocation, and there is nothing to free:

```csharp
// .NET 11.0.0, C# 14
[UnmanagedCallersOnly(CallConvs = [typeof(CallConvCdecl)])]
static int FillName(char* buffer, int capacity)
{
    string value = "Start Debugging";
    if (value.Length + 1 > capacity) return value.Length + 1; // ask for more
    value.AsSpan().CopyTo(new Span<char>(buffer, capacity));
    buffer[value.Length] = '\0';
    return value.Length + 1;
}
```

This is the same pattern Win32 uses for `GetWindowTextW` and friends, and it works identically on every OS.

### 4. Move to `[UnmanagedCallersOnly]` function pointers

The best practices page recommends function pointers with `[UnmanagedCallersOnly]` over delegate types for callbacks. The [attribute's rules](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.unmanagedcallersonlyattribute) are strict: the method must be `static`, must only have blittable arguments, and must never be called from managed code. That last rule is the point: with only blittable types, there is no marshalling stub, so every allocation and every free is written out where you can see it. You also drop a classic delegate hazard: there is no delegate instance that has to be kept alive with `GC.KeepAlive` or a static field while native code still holds its pointer.

The function pointer approach is what .NET Native AOT exports use as well, as covered in the post on [Node.js addons written in C# with Native AOT](/2026/04/nodejs-addons-dotnet-native-aot/).

## Gotchas worth knowing

- **Managed memory growth is not the leak.** Each callback that receives a string creates a managed `string`, so the GC heap churns. That is collected normally. Measure the native heap (`malloc_zone_statistics` on macOS, `mallinfo2` on glibc, the CRT debug heap or a heap snapshot on Windows), not `GC.GetTotalMemory`, when you hunt this leak.
- **`out string` is the same direction as `ref string`.** It was not part of the measured run, but it moves a newly allocated string from managed to native, so treat the pointer native receives as owned by native. Separately, the best practices page says not to use `[Out] string` parameters, because strings can be interned and writing into one destabilizes the runtime.
- **`CharSet.Auto` and `CharSet.Ansi` change the encoding, not the ownership.** On Unix `CharSet.Ansi` means UTF-8. The buffer is still a task-allocator buffer the native caller frees.
- **The struct layout of what you marshal also matters.** If you are passing strings inside structs across a callback, the calling convention for those structs depends on their layout, a topic covered in [why a single-field wrapper struct changes the calling convention](/2026/10/what-is-transparent-struct-layout-and-why-does-a-single-field-wrapper-struct-change-the-calling-convention-in-dotnet/).

## Related

- [Polars.NET: a Rust DataFrame engine for .NET 10 that leans on LibraryImport](/2026/02/dotnet-polarsnet-rust-dataframe-engine-with-libraryimport/) shows source-generated forward P/Invoke, where the same ownership rules apply in the normal direction.
- [Node.js addons in C# with .NET Native AOT](/2026/04/nodejs-addons-dotnet-native-aot/) uses `[UnmanagedCallersOnly]` exports, the function-pointer style recommended above.
- [C# 16 reworks `unsafe` into a caller contract](/2026/05/csharp-16-unsafe-keyword-caller-contract/) is relevant if your callbacks use `char*` buffers.
- [Transparent struct layout and calling conventions in .NET](/2026/10/what-is-transparent-struct-layout-and-why-does-a-single-field-wrapper-struct-change-the-calling-convention-in-dotnet/) covers the ABI side of native interop.

## Sources

- [Stack Overflow: When using reverse P/Invoke to marshal string, does it have a memory leak?](https://stackoverflow.com/questions/79995769)
- [Default marshalling for strings (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/default-marshalling-for-strings)
- [Native interoperability best practices (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices)
- [`Marshal.AllocCoTaskMem` (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.marshal.alloccotaskmem)
- [`UnmanagedCallersOnlyAttribute` (Microsoft Learn)](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.unmanagedcallersonlyattribute)
- [`Marshal.Unix.cs` in dotnet/runtime, release/11.0](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Private.CoreLib/src/System/Runtime/InteropServices/Marshal.Unix.cs)
