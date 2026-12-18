---
title: "What is the !! operator after a parameter name in C#, and why is it still in the .NET runtime source?"
description: "string value!! was C# 11's parameter null checking, previewed in SDK 6.0.200 and pulled in April 2022. The copies left in dotnet/runtime sit inside #if MTNAMETABLE, a symbol nothing defines, so the compiler never lexes them. Use ArgumentNullException.ThrowIfNull instead."
pubDate: 2026-12-18
tags:
  - "csharp"
  - "csharp-15"
  - "dotnet-11"
  - "nullable"
---

`string value!!` is the syntax of **parameter null checking**, a C# 11 feature that shipped as a preview in Visual Studio 17.1 / .NET SDK 6.0.200 (February 2022) and was removed from the language in April 2022, before C# 11 was released. No released C# version accepts it: on .NET SDK 11.0.100 (C# 15, Roslyn 5.12) it is a plain `CS1003: Syntax error, ',' expected`. The few `!!` parameters you can still find in [dotnet/runtime](https://github.com/dotnet/runtime) are not compiled by some private Roslyn fork. They live in `MTNameTable.cs`, whose whole body is wrapped in `#if MTNAMETABLE`, a symbol nothing defines, and the C# compiler does not lex skipped conditional sections at all. The modern equivalent is `ArgumentNullException.ThrowIfNull(value);`.

Everything below was checked on macOS arm64 with .NET SDK 11.0.100, runtime 11.0.0, and the `dotnet/runtime` `main` branch and Git history as of 2026-12-18.

## Where the !! in the runtime repo comes from

The question comes from [a Stack Overflow post with a score of 9](https://stackoverflow.com/questions/79910883): someone reading `System.Private.Xml` found this in [`MTNameTable.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.Xml/src/System/Xml/MTNameTable.cs#L104):

```csharp
public override string Get( string value!! ) {
    if ( value.Length == 0 ) {
        return string.Empty;
    }
    // ...
}
```

Their IDE rejected the same syntax, yet the file is listed in [`System.Private.Xml.csproj`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.Xml/src/System.Private.Xml.csproj) as `<Compile Include="System\Xml\MTNameTable.cs" />`, so it looked like the runtime was building code that nobody else can. The accepted answer says the runtime uses "a custom fork of the Roslyn compiler that still includes this experimental syntax". That is not what happens. The first lines of the file explain it:

```csharp
// Licensed to the .NET Foundation under one or more agreements.
// The .NET Foundation licenses this file to you under the MIT license.

#if MTNAMETABLE
using System;
using System.IO;
using System.Collections;
using System.Threading;

namespace System.Xml {

#if !SPLAY_MTNAMETABLE
    // MTNameTable is a modified version of our normal NameTable
    // that is thread-safe on read & write.
    public class MTNameTable : XmlNameTable {
```

The `#if MTNAMETABLE` on line 4 is closed by the `#endif` on the last line (709). A GitHub code search of the repo finds `MTNAMETABLE` only in this file: no `<DefineConstants>`, no `Directory.Build.props`, no `-define:` anywhere. The file is passed to the compiler, but the compiler throws away everything between line 4 and line 709 before parsing begins. `MTNameTable` is a .NET Framework-era multithreaded name table that was carried into the open-source repo as dead code, with `String` capitalisation and `( spaced )` parentheses that the rest of the codebase dropped years ago.

You can confirm the type does not exist in the shipped assembly:

```csharp
// .NET 11 SDK 11.0.100, runtime 11.0.0
using System;
using System.Linq;
using System.Xml;

var asm = typeof(XmlNameTable).Assembly;
Console.WriteLine($"{asm.GetName().Name} {asm.GetName().Version} ({System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription})");
var hits = asm.GetTypes().Where(t => t.Name.Contains("MTNameTable")).Select(t => t.FullName).ToArray();
Console.WriteLine($"MTNameTable* types: {hits.Length}");
Console.WriteLine($"XmlNameTable subclasses: {string.Join(", ", asm.GetTypes().Where(t => t.IsSubclassOf(typeof(XmlNameTable))).Select(t => t.FullName))}");
```

```text
System.Private.Xml 11.0.0.0 (.NET 11.0.0)
MTNameTable* types: 0
XmlNameTable subclasses: System.Xml.NameTable
```

The only `XmlNameTable` the runtime ships is the ordinary `NameTable`.

## Why the C# compiler does not care what is inside #if

The C# language specification is explicit about skipped sections. From [§6.5.5 Conditional compilation directives](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/lexical-structure.md#655-conditional-compilation-directives): remaining conditional sections "are skipped and no tokens, except those for pre-processing directives, are generated from the source code. Therefore skipped source code, except pre-processing directives, may be lexically incorrect."

That is stronger than "the code is not compiled". It is not even tokenized, so `!!`, unterminated strings, or plain English all pass. This compiles cleanly on SDK 11.0.100:

```csharp
// .NET 11 SDK 11.0.100, C# 15
#nullable enable
using System;

string? s = "x";
string a = s!;      // null-forgiving: fine
Console.WriteLine(a);

#if false
This is not C# at all: string value!! ) { 'unterminated "strings
#endif
```

```text
Build succeeded.
x
```

The only lines inside a skipped section that must be valid are other preprocessor directives, because the compiler still has to find the matching `#endif`, and nested `#if` blocks inside a skipped block are skipped too. Visual Studio, Rider, and the C# Dev Kit render such regions greyed out, which is the quickest visual hint that you are reading dead text. The catch on GitHub is that the web view has no idea which symbols are defined, so it highlights `#if NEVER_DEFINED` code exactly like live code.

To see the same file behave both ways, here is a minimal project where the symbol is controlled from the command line:

```xml
<!-- bang.csproj: .NET 11 SDK 11.0.100 -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <DefineConstants>$(DefineConstants);$(ExtraDefines)</DefineConstants>
  </PropertyGroup>
</Project>
```

```csharp
// Program.cs, .NET 11 SDK 11.0.100, C# 15 (default for net11.0)
using System;

Console.WriteLine(NameTableLike.Get("abc"));
try { NameTableLike.Get(null!); }
catch (ArgumentNullException ex) { Console.WriteLine($"{ex.GetType().Name}: ParamName={ex.ParamName}"); }

static class NameTableLike
{
#if MTNAMETABLE
    // Skipped section: never lexed as C#, so this "compiles" no matter what.
    public static string Get( string value!! ) {
        return value;
    }
#else
    public static string Get(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        return value;
    }
#endif
}
```

`dotnet run` with nothing defined uses the `#else` branch:

```text
abc
ArgumentNullException: ParamName=value
```

Define the symbol with `dotnet build -p:ExtraDefines=MTNAMETABLE` and the `!!` branch becomes real code, which fails:

```text
Program.cs(12,43): error CS1003: Syntax error, ',' expected
```

Adding `-p:LangVersion=preview` gives the same `CS1003`. The SDK 11.0.100 compiler (`5.12.0-1.26529.118`) has no trace of the feature left, not even a "this feature was removed" diagnostic: the parser sees `value`, then a `!` it cannot place in a parameter list.

## What !! was supposed to do

The [early peek at C# 11 post](https://devblogs.microsoft.com/dotnet/early-peek-at-csharp-11-features/) (February 22, 2022) introduced the syntax to people on Visual Studio 17.1 and .NET SDK 6.0.200 with `<LangVersion>preview</LangVersion>`. Putting `!!` after a parameter name told the compiler to emit a null check that runs before any code in the method body, replacing the boilerplate:

```csharp
// The pattern !! was meant to replace (any C# version)
public static void M(string s)
{
    if (s is null)
    {
        throw new ArgumentNullException(nameof(s));
    }
    // body
}

// C# 11 preview syntax, Feb-Apr 2022 only. Does NOT compile on any released compiler.
// public static void M(string s!!) { /* body */ }
```

For constructors, the check ran before field initializers and before the `base(...)` or `this(...)` call, which a hand-written `if` in the body cannot do.

The dotnet/runtime team adopted it immediately to dogfood the preview. [dotnet/runtime#64720](https://github.com/dotnet/runtime/pull/64720), "Initial roll out of !!", merged on February 8, 2022, and [#65108](https://github.com/dotnet/runtime/pull/65108), "Second round of changing null checks to !!", merged on February 11. The second PR is the one that touched `MTNameTable.cs`, rewriting six methods. Two of them, as they appear in the diff:

```diff
-        public override string Get( string value ) {
-            if ( value == null ) {
-                throw new ArgumentNullException(nameof(value));
-            }
+        public override string Get( string value!! ) {
             if ( value.Length == 0 ) {
                 return string.Empty;
             }
@@
-        public override String Add(String value) {
-            if (value == null) {
-                throw new ArgumentNullException(nameof(value));
-            }
-
+        public override String Add(String value!!) {
```

Because the file is skipped, nothing ever checked whether that edit was valid. It just had to look like the other files in the PR.

## Why the feature was pulled from C# 11

The C# language design meeting of [April 13, 2022](https://github.com/dotnet/csharplang/blob/main/meetings/2022/LDM-2022-04-13.md) went through eight alternative syntaxes (`string! s`, `s!`, `notnull string s`, `s ?? throw`, `checked string s`, a `where s is not null` clause, and others), narrowed them to `s!!` and `s!`, and then decided to drop the feature. The notes say the preview feedback was mostly positive but not the large majority the team wants for a feature that would be used this broadly, and that the language design team itself was split. The [C# 11 preview updates post](https://devblogs.microsoft.com/dotnet/csharp-11-preview-updates/#remove-parameter-null-checking-from-c-11) announced the removal publicly. The tracking proposal is [csharplang#2145](https://github.com/dotnet/csharplang/issues/2145).

A week later, [dotnet/runtime#68178](https://github.com/dotnet/runtime/pull/68178), "Remove usage of !! from dotnet/runtime", merged on April 21, 2022. Its description lays out the replacement rules: use `ArgumentNullException.ThrowIfNull` where the project targets .NET 6+, use an existing or new `ThrowHelper` elsewhere, and fall back to `throw new` when nothing else fits (for example inside `this(...)` or `base(...)` arguments).

## Why exactly three !! survived the revert

Diffing `MTNameTable.cs` at the parent of the revert commit against the revert commit itself (`215b39abf9`) shows that #68178 did edit this file, but only half of it:

```diff
-        public override String Get( char[] key!!, int start, int len ) {
+        public override String Get( char[] key, int start, int len ) {
+            ArgumentNullException.ThrowIfNull(key);
+
@@
-        public override String Add(String value!!) {
+        public override String Add(String value) {
+            ArgumentNullException.ThrowIfNull(value);
+
@@
-        public override String Add(char[] key!!, int start, int len) {
+        public override String Add(char[] key, int start, int len) {
+            ArgumentNullException.ThrowIfNull(key);
+
```

Before the revert the file had six `!!` parameters; after it, three, and `main` still has those same three:

- `public override string Add( string key!! )` (line 51)
- `public override string Get( string value!! )` (line 104, the one in the Stack Overflow question)
- `public override String Get( String value!! )` (line 242)

All three sit inside the same dead `#if MTNAMETABLE` block as the three that were fixed, so the revert's partial pass on this file has no build impact either way. A broken `!!` in skipped code produces no compiler error, no analyzer warning, and no failing test, so nothing ever flagged the leftovers. The only later commit to the file is a typo fix from July 2022.

So the answer to "why does invalid C# compile in the runtime repo" is: it does not compile, it is skipped. If someone ever defined `MTNAMETABLE`, the build would fail with `CS1003` on line 51.

## What to write instead in .NET 6 through .NET 11

`ArgumentNullException.ThrowIfNull`, added in .NET 6, is the closest replacement and is what the runtime itself switched to:

```csharp
// .NET 6+ (verified on .NET 11 SDK 11.0.100)
public static string Get(string value)
{
    ArgumentNullException.ThrowIfNull(value);
    return value;
}
```

It uses `[CallerArgumentExpression]` to fill in `ParamName`, so you do not pass `nameof(value)` yourself; the run above prints `ParamName=value`. It is also annotated `[NotNull]`, so after the call the nullable flow analysis treats the argument as non-null. For other shapes and older targets, [the ThrowIfNull and throw-expression options are covered here](/2023/03/c-best-way-to-throw-exception-if-null/).

A few situations where it does not drop in directly:

- **Constructor initializers.** `!!` checked before `base(...)`; `ThrowIfNull` is a statement and cannot run there. Use a throw expression in the argument: `: base(arg ?? throw new ArgumentNullException(nameof(arg)))`.
- **netstandard2.0 or .NET Framework targets.** `ThrowIfNull` does not exist there. Multi-targeted libraries typically add a small internal `ThrowHelper.ThrowIfNull` with the same signature, which is exactly what #68178 did for most of the `Microsoft.Extensions.*` projects.
- **Iterators and async methods.** The check in an `IEnumerable` iterator body only runs on the first `MoveNext()`, not at the call. The fix is a non-iterator wrapper that validates eagerly and then returns a local iterator function.

## Do not confuse it with the null-forgiving operator

The single postfix `!` on an **expression** is the null-forgiving operator from C# 8 nullable reference types, and it is still very much alive. It only silences the nullable warning; it emits no check and throws nothing. Doubling it on an expression is its own error on SDK 11.0.100:

```csharp
// .NET 11 SDK 11.0.100, C# 15
string? s = "x";
string b = s!!;   // error CS8715: Duplicate null suppression operator ('!')
```

So in today's C#, `!` after an expression means "trust me, this is not null", `!!` after an expression is CS8715, and `!!` after a parameter name is a syntax error that only shows up in skipped code or in posts from early 2022. If you came here from a nullable warning rather than from the runtime source, the [CS8618 fix for non-nullable properties](/2026/07/fix-cs8618-non-nullable-property-must-contain-a-non-null-value-when-exiting-constructor/) and the note on [why `[MemberNotNull]` does nothing on a static factory](/2026/10/fix-membernotnull-has-no-effect-on-a-static-factory-method/) cover the annotations that did ship. For the runtime side, [what a NullReferenceException actually is](/2023/10/c-what-is-a-nullreferenceexception-and-how-to-fix-it/) explains what `ThrowIfNull` is guarding against, and C# 14's [null-conditional assignment](/2026/02/csharp-14-null-conditional-assignment/) is the null-related syntax that did make it into the language.

## Sources

- [Stack Overflow: What is the !! operator after a parameter name in C#?](https://stackoverflow.com/questions/79910883)
- [MTNameTable.cs on dotnet/runtime main](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Private.Xml/src/System/Xml/MTNameTable.cs)
- [dotnet/runtime#65108: Second round of changing null checks to !!](https://github.com/dotnet/runtime/pull/65108) and [#64720: Initial roll out of !!](https://github.com/dotnet/runtime/pull/64720)
- [dotnet/runtime#68178: Remove usage of !! from dotnet/runtime](https://github.com/dotnet/runtime/pull/68178)
- [C# LDM notes, April 13, 2022](https://github.com/dotnet/csharplang/blob/main/meetings/2022/LDM-2022-04-13.md) and [csharplang#2145](https://github.com/dotnet/csharplang/issues/2145)
- [Early peek at C# 11 features](https://devblogs.microsoft.com/dotnet/early-peek-at-csharp-11-features/) and [C# 11 preview updates: Remove parameter null-checking](https://devblogs.microsoft.com/dotnet/csharp-11-preview-updates/#remove-parameter-null-checking-from-c-11)
- [C# standard §6.5.5 Conditional compilation directives](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/lexical-structure.md#655-conditional-compilation-directives)
- [ArgumentNullException.ThrowIfNull on MS Learn](https://learn.microsoft.com/dotnet/api/system.argumentnullexception.throwifnull)
