---
title: "Why does new CultureInfo(\"en-UN\") work when the culture does not exist in .NET?"
description: "On ICU (and on Windows 10+), .NET builds a made-up culture for any well-formed name the platform has no data for, flags it UserCustomCulture with LCID 4096, and leaves it out of GetCultures. Use GetCultureInfo(name, predefinedOnly: true) or the PredefinedCulturesOnly switch to reject it. Verified on .NET 11.0.0, including the en_US and en-US-POSIX edge cases the strict check still lets through."
pubDate: 2026-12-10
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "globalization"
  - "icu"
---

`new CultureInfo("en-UN")` succeeds on .NET 5 and later because the platform globalization library (ICU on Linux, macOS and modern Windows, or NLS on Windows 10 and later) does not refuse a well-formed name it has no data for. It synthesizes a culture from the language part (`en`) plus whatever it knows about the region (`UN` is a real CLDR region code, so you even get the display name "English (United Nations)"). That synthesized culture is marked `CultureTypes.UserCustomCulture`, gets `LCID` 4096 (`LOCALE_CUSTOM_UNSPECIFIED`), and is not returned by `CultureInfo.GetCultures`, which is why it "exists" and "does not exist" at the same time. If you want a culture only when the platform has real data for it, call `CultureInfo.GetCultureInfo(name, predefinedOnly: true)` or set `PredefinedCulturesOnly` to `true`, and the same name throws `CultureNotFoundException`. Everything below was run on .NET 11.0.0 (SDK 11.0.100) on macOS 27.0.1 arm64, which uses ICU.

The question comes up most often from teams that see the opposite on an old server: on Windows Server 2012 R2 the same `new CultureInfo("en-UN")` throws. That server has no system ICU, so .NET falls back to NLS, and the pre-Windows 10 NLS refuses names it does not know. Same code, different globalization backend, different answer.

## What the runtime actually builds for en-UN

The program below creates a set of real, borderline and fake names three ways: with the constructor, by checking membership in `GetCultures(CultureTypes.AllCultures)`, and with the strict `predefinedOnly` overload.

```csharp
// .NET 11.0.0, C# 15, macOS arm64 (ICU)
using System.Globalization;

var predefined = new HashSet<string>(
    CultureInfo.GetCultures(CultureTypes.AllCultures).Select(c => c.Name),
    StringComparer.OrdinalIgnoreCase);

string[] names = ["en-US", "en-UN", "en-EU", "en-XX", "fr-US", "xx-YY", "klingon",
                  "en_US", "en-USA", "en-US-POSIX", "e", "en--US"];

foreach (var name in names)
{
    string ctor, strict;
    try
    {
        var c = new CultureInfo(name);
        ctor = $"'{c.Name}' {c.DisplayName} | {c.CultureTypes} | LCID {c.LCID} | in list: {predefined.Contains(c.Name)}";
    }
    catch (CultureNotFoundException) { ctor = "CultureNotFoundException"; }

    try { CultureInfo.GetCultureInfo(name, predefinedOnly: true); strict = "ok"; }
    catch (CultureNotFoundException) { strict = "throws"; }

    Console.WriteLine($"{name,-12} new: {ctor} | predefinedOnly: {strict}");
}
```

Output on .NET 11.0.0 with default settings:

```text
en-US        new: 'en-US' English (United States) | SpecificCultures | LCID 1033 | in list: True | predefinedOnly: ok
en-UN        new: 'en-UN' English (United Nations) | SpecificCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: throws
en-EU        new: 'en-EU' English (European Union) | SpecificCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: throws
en-XX        new: 'en-XX' English (XX) | SpecificCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: throws
fr-US        new: 'fr-US' French (United States) | SpecificCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: throws
xx-YY        new: 'xx-YY' xx (YY) | SpecificCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: throws
klingon      new: 'klingon' klingon | NeutralCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: throws
en_US        new: 'en_US' English (United States) | NeutralCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: ok
en-USA       new: 'en-US' English (United States) | SpecificCultures | LCID 1033 | in list: True | predefinedOnly: ok
en-US-POSIX  new: 'en-US-POSIX' English (United States, Computer) | SpecificCultures, UserCustomCulture | LCID 4096 | in list: True | predefinedOnly: ok
e            new: CultureNotFoundException | predefinedOnly: throws
en--US       new: CultureNotFoundException | predefinedOnly: throws
```

So the constructor accepted `en-UN`, `en-XX`, `xx-YY` and even `klingon`. The only names it rejected were syntactically broken (`e` is one character, `en--US` has consecutive separators). On this machine `GetCultures(CultureTypes.AllCultures)` returned 1,073 cultures and `en-UN` was not one of them, exactly as the original Stack Overflow question reported.

The fake culture is not empty. In a separate run, `en-EU` reported `€` as its currency symbol (ICU knows the EU region uses the euro), while `en-UN` and `en-XX` reported the generic currency sign `¤`, and all of them formatted `2026-12-10` as `12/10/2026` because the date patterns came from `en`. That is the danger: nothing fails, you just get plausible looking data assembled from fallbacks.

## Why the constructor does not throw on ICU

The behavior is in `CultureData` in `System.Private.CoreLib`. On ICU, `InitIcuCultureDataCore` only does a cheap syntax check before asking ICU to canonicalize the name:

```csharp
// dotnet/runtime, release/11.0
// src/libraries/System.Private.CoreLib/src/System/Globalization/CultureData.Icu.cs (abridged)
if (!IsValidCultureName(realNameBuffer, out var index, out int indexOfExtensions))
{
    return false;
}
// ...
if (!GetLocaleName(realNameBuffer, out _sWindowsName))
{
    return false;
}
// ...
_iLanguage = LCID;
if (_iLanguage == 0)
{
    _iLanguage = CultureInfo.LOCALE_CUSTOM_UNSPECIFIED;
}
```

`IsValidCultureName` is documented in the source as "a fast approximate implementation based on BCP47". It allows letters, digits, `-` and a single `_`, rejects names of length 1, names that start or end with a separator, and consecutive separators. That explains why `123` and `klingon` pass and `e` and `en--US` fail. ICU's `uloc_getName` canonicalizes almost anything well formed, so `GetLocaleName` succeeds too. When ICU has no LCID for the name, the runtime assigns `LOCALE_CUSTOM_UNSPECIFIED` (`0x1000`, 4096), and `CultureInfo.CultureTypes` adds `UserCustomCulture` whenever the LCID is one of the custom values.

`GetCultures`, on the other hand, enumerates the locales ICU actually ships data for. A synthesized culture never shows up there, because it was never in the data to begin with.

On Windows the story depends on the backend. The [CultureInfo(String) docs](https://learn.microsoft.com/en-us/dotnet/api/system.globalization.cultureinfo.-ctor) say that "starting with Windows 10, name can be any valid BCP-47 language tag", so NLS on Windows 10 and later also constructs a locale instead of failing. [ICU is used on Windows](https://learn.microsoft.com/en-us/dotnet/core/extensions/globalization-icu) from Windows 10 1703 and Windows Server 2019 on .NET 7 and later (1903 and Server 2022 for .NET 5 and 6); on older Windows .NET reverts to NLS. Windows Server 2012 R2 is in that older group, and its NLS predates the constructed-locale behavior, which is why `en-UN` throws there and works on a developer laptop. Windows Server 2012 R2 was not available for this post, so that part rests on the documentation and the runtime source, not a repro.

## Rejecting made-up cultures with predefinedOnly

.NET 5 added an overload for exactly this case. The [`GetCultureInfo(String, Boolean)` docs](https://learn.microsoft.com/en-us/dotnet/api/system.globalization.cultureinfo.getcultureinfo) describe the default behavior as the platform "constructing a culture with data from other cultures or some constant values", and say `predefinedOnly: true` ensures a culture is created only if the platform has real data for it.

A validation helper built on it:

```csharp
// .NET 11.0.0, C# 15
using System.Diagnostics.CodeAnalysis;
using System.Globalization;

static bool TryGetPredefinedCulture(string name, [NotNullWhen(true)] out CultureInfo? culture)
{
    try
    {
        culture = CultureInfo.GetCultureInfo(name, predefinedOnly: true);
        return true;
    }
    catch (CultureNotFoundException)
    {
        culture = null;
        return false;
    }
}

Console.WriteLine(TryGetPredefinedCulture("en-GB", out var gb));  // True
Console.WriteLine(TryGetPredefinedCulture("en-UN", out _));       // False
```

`GetCultureInfo` also returns a cached, read-only instance, which is what you want for a culture you are going to format with repeatedly. Under the hood the check calls `GlobalizationNative_IsPredefinedLocale` in `pal_locale.c`, which opens the ICU resource bundle for the canonical locale name and returns true only when ICU reports `U_ZERO_ERROR` (real data) rather than `U_USING_FALLBACK_WARNING` or `U_USING_DEFAULT_WARNING` (fallback data). On NLS it checks `LOCALE_ICONSTRUCTEDLOCALE` instead.

## Making the whole app refuse unknown cultures

If you would rather have every `new CultureInfo(name)` throw for made-up names, set the predefined-cultures switch. Any of these three work:

```xml
<!-- .csproj, .NET 6+ -->
<PropertyGroup>
  <PredefinedCulturesOnly>true</PredefinedCulturesOnly>
</PropertyGroup>
```

```json
// runtimeconfig.template.json
{ "configProperties": { "System.Globalization.PredefinedCulturesOnly": true } }
```

```bash
export DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY=true
```

With the environment variable set, the same program printed:

```text
en-US        new: 'en-US' English (United States) | SpecificCultures | LCID 1033 | in list: True | predefinedOnly: ok
en-UN        new: CultureNotFoundException | predefinedOnly: throws
en-EU        new: CultureNotFoundException | predefinedOnly: throws
en-XX        new: CultureNotFoundException | predefinedOnly: throws
fr-US        new: CultureNotFoundException | predefinedOnly: throws
xx-YY        new: CultureNotFoundException | predefinedOnly: throws
klingon      new: CultureNotFoundException | predefinedOnly: throws
en_US        new: 'en_US' English (United States) | NeutralCultures, UserCustomCulture | LCID 4096 | in list: False | predefinedOnly: ok
en-USA       new: 'en-US' English (United States) | SpecificCultures | LCID 1033 | in list: True | predefinedOnly: ok
en-US-POSIX  new: 'en-US-POSIX' English (United States, Computer) | SpecificCultures, UserCustomCulture | LCID 4096 | in list: True | predefinedOnly: ok
e            new: CultureNotFoundException | predefinedOnly: throws
en--US       new: CultureNotFoundException | predefinedOnly: throws
```

The exception message is the generic "Culture is not supported. (Parameter 'name')", and `CultureNotFoundException.InvalidCultureName` holds `en-UN`.

The [runtime configuration docs](https://learn.microsoft.com/en-us/dotnet/core/runtime-config/globalization) only describe this setting in the context of globalization-invariant mode, where it defaults to `true`. The runtime does not limit it to invariant mode, though: `CultureData.GetCultureData` checks `GlobalizationMode.PredefinedCulturesOnly` first and returns null for any name the platform has no real data for, which is what the run above shows with ICU fully loaded. Outside invariant mode the default is `false`.

Two details about the switch showed up while testing for this post:

- `AppContext.SetSwitch("System.Globalization.PredefinedCulturesOnly", true)` only works if it runs before anything resolves a culture. The value lives in a static `Settings` class that is read once. Setting it as the first line of `Main` made `en-UN` throw; setting it after creating `fr-FR` had no effect and `en-UN` was created normally. Prefer the MSBuild property, which lands in `runtimeconfig.json` before your code runs.
- In invariant mode (`InvariantGlobalization=true`) every culture except the invariant one throws by default, `en-US` included. If you set `PredefinedCulturesOnly=false` to get around that, invariant mode accepts any name, and `GetCultureInfo(name, predefinedOnly: true)` stops checking anything: the source skips the check when `GlobalizationMode.Invariant` is true, and in the test run all six test names, `en-UN` and `qps-ploc` included, came back "ok". Do not rely on `predefinedOnly` as a validator in an invariant-mode app.

## Names the strict check still lets through

`predefinedOnly: true` asks ICU "do you have real data for this locale?", which is not the same question as "is this a .NET culture name in `GetCultures`?". The run above shows two classes of names that pass the strict check:

- `en_US`, with an underscore. ICU's own locale IDs use underscores, so `en_US` canonicalizes to a locale with real data. .NET still treats it as a neutral culture named `en_US` with LCID 4096 and `UserCustomCulture`, it is not equal to `en-US`, and it is not in `GetCultures`. If `en_US` arrives from a Java service or a Linux `LANG` variable and you store `culture.Name`, you have just persisted a name nothing else in .NET will match.
- `en-USA` and `de-DE_phoneb` are normalized: `new CultureInfo("en-USA").Name` is `en-US`, and `de-DE_phoneb` gives `Name` `de-DE` with the phonebook sort (LCID 66567). That is usually fine, but compare `culture.Name`, not the input string, after creation.

`en-US-POSIX` is a real ICU locale with real data and appears in `GetCultures`, yet `CultureTypes` still includes `UserCustomCulture` because it has no Windows LCID. So `CultureTypes.UserCustomCulture` is a hint, not a reliable "is fake" test. The flag means "LCID is a custom value", nothing more.

Going the other way, `qps-ploc` (the pseudo-localization culture) is created by the constructor with a non-custom LCID of 1281 but fails the strict check on ICU, because ICU ships no data for it.

## Which check to use for user input

For a culture picker, an `Accept-Language` value, or a `?culture=` query parameter, the most robust option is not a platform check at all. Keep an allowlist of the cultures your app is translated into and validate against it, the way ASP.NET Core's `RequestLocalizationOptions.SupportedCultures` does:

```csharp
// .NET 11.0.0, C# 15
using System.Collections.Frozen;
using System.Globalization;

public static class AppCultures
{
    private static readonly FrozenSet<string> Supported =
        new[] { "en-US", "en-GB", "de-DE", "fr-FR", "ja-JP" }
            .ToFrozenSet(StringComparer.OrdinalIgnoreCase);

    public static CultureInfo Resolve(string? requested) =>
        requested is not null && Supported.Contains(requested)
            ? CultureInfo.GetCultureInfo(requested)
            : CultureInfo.GetCultureInfo("en-US");
}
```

If you need "any culture the machine really knows" instead, combine the two checks: `predefinedOnly: true` to reject synthesized data, then confirm the returned `culture.Name` is in `GetCultures(CultureTypes.AllCultures)` to reject `en_US`-style ICU spellings. Build that `HashSet` once at startup; on this Mac `GetCultures` returned 1,073 entries and it is not something to enumerate per request.

Finally, remember that the answer depends on the deployment target, not on your code. A culture that is fine on macOS or a Windows 11 laptop can throw on an old server that falls back to NLS, and a different ICU version (Alpine's `icu-libs`, an app-local `Microsoft.ICU.ICU4C.Runtime` package, or the system ICU on Windows) can have different locale data. If behavior must be identical everywhere, ship app-local ICU as described in the [ICU globalization docs](https://learn.microsoft.com/en-us/dotnet/core/extensions/globalization-icu) and validate against your own list.

## Related reading

- If the culture is accepted but formatting still looks wrong, check which property you set: [CurrentCulture vs CurrentUICulture in .NET](/2026/12/currentculture-vs-currentuiculture-in-dotnet/).
- Invariant mode, and the error you get when ICU is missing on Linux containers: [fix "Couldn't find a valid ICU package installed on the system"](/2026/07/fix-couldnt-find-a-valid-icu-package-installed-on-the-system/).
- A practical case where ICU culture data, not your code, decides the output: [formatting numbers with Indian lakh and crore grouping in .NET](/2026/10/how-to-format-numbers-with-indian-lakh-crore-digit-grouping-in-dotnet/).
- Why `InvariantGlobalization` is popular in serverless deployments, and what it costs you: [reducing cold start time for a .NET 11 AWS Lambda](/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/).

## Sources

- [CultureInfo(String) constructor](https://learn.microsoft.com/en-us/dotnet/api/system.globalization.cultureinfo.-ctor), MS Learn.
- [CultureInfo.GetCultureInfo(String, Boolean)](https://learn.microsoft.com/en-us/dotnet/api/system.globalization.cultureinfo.getcultureinfo), MS Learn.
- [Runtime configuration options for globalization](https://learn.microsoft.com/en-us/dotnet/core/runtime-config/globalization), MS Learn.
- [.NET globalization and ICU](https://learn.microsoft.com/en-us/dotnet/core/extensions/globalization-icu), MS Learn.
- [`CultureData.Icu.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Private.CoreLib/src/System/Globalization/CultureData.Icu.cs), [`CultureData.cs`](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Private.CoreLib/src/System/Globalization/CultureData.cs) and [`pal_locale.c`](https://github.com/dotnet/runtime/blob/release/11.0/src/native/libs/System.Globalization.Native/pal_locale.c), dotnet/runtime release/11.0.
- The original question: [Why can I create "en-UN" as a culture, when it does not exist](https://stackoverflow.com/questions/79929392), Stack Overflow.
