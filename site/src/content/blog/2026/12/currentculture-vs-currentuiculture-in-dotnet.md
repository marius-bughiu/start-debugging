---
title: "CurrentCulture vs CurrentUICulture in .NET: which one formats, which one translates, and why CA1305 rejects CurrentUICulture"
description: "CurrentCulture drives number, date, currency, parsing, sorting and casing; CurrentUICulture only picks which .resx resources ResourceManager loads. Measured on .NET 11.0.0: what each one changes, why CA1305 says CurrentUICulture is inappropriate for formatting, where each comes from on Windows, macOS and Linux, and how they flow across await and threads."
pubDate: 2026-12-09
template: vs
tags:
  - "comparison"
  - "dotnet-11"
  - "csharp"
  - "globalization"
  - "localization"
  - "code-analysis"
---

**Short answer:** pass `CultureInfo.CurrentCulture` (or `InvariantCulture` for machine-readable text) to anything that formats, parses, compares or changes case. `CultureInfo.CurrentUICulture` has exactly one job: it tells `ResourceManager` (and therefore `.resx` files, `IStringLocalizer` and generated `Resources.Designer.cs` classes) which language to load. They are two independent settings, so a German user with an English UI is a normal configuration, and the UI culture is often a neutral culture like `fr` that has no country and therefore no currency. That is why CA1305 reports "This property returns a culture that is inappropriate for formatting methods" when you hand `CurrentUICulture` to `ToString`, `string.Format` or `Parse`.

Everything below was run on macOS (Apple Silicon) with .NET SDK 11.0.100 and runtime 11.0.0, C# 15, ICU globalization. The APIs involved have behaved the same way since .NET Core 3.0, so the advice applies to .NET 8, 9 and 10 too. The Windows-specific startup behavior is described from the runtime source, not from a Windows run.

## The comparison in one table

| Concern (.NET 11.0.0)                                   | `CurrentCulture`                         | `CurrentUICulture`                         |
| ------------------------------------------------------- | ---------------------------------------- | ------------------------------------------ |
| `ToString()`, `$"{x}"`, `string.Format` without provider | Yes                                      | No                                         |
| `double.Parse`, `DateTime.Parse` without provider       | Yes                                      | No                                         |
| `string.Compare`, `List<string>.Sort()`, `ToUpper()`    | Yes                                      | No                                         |
| `ResourceManager.GetString`, `.resx`, `IStringLocalizer` | No                                       | Yes                                        |
| Typically a specific culture (`de-DE`)                  | Yes, needs a region for currency         | Often neutral (`de`, `fr`) and that is fine |
| CA1305 accepts it as an `IFormatProvider`               | Yes                                      | No, reported as "inappropriate"            |
| Windows startup source                                  | "Regional format" (user locale)          | "Windows display language"                 |
| macOS / Linux startup source                            | `LC_ALL`, then `LC_MESSAGES`, then `LANG` | Same value as `CurrentCulture`             |
| ASP.NET Core `RequestLocalizationOptions`               | `SupportedCultures`                      | `SupportedUICultures`                      |

If you remember one rule: **CurrentCulture is about how data looks, CurrentUICulture is about which words appear.**

## Watching the two settings move independently

The fastest way to stop mixing them up is to flip one at a time. This program has a `Strings.resx` with `Total: {0:C}` and a `Strings.de.resx` with `Gesamt: {0:C}`, and it prints the same amount and date under four combinations:

```csharp
// .NET 11.0.0, C# 15. Strings.resx: "Total: {0:C}", Strings.de.resx: "Gesamt: {0:C}"
using System.Globalization;
using System.Resources;

var rm = new ResourceManager("probe.Strings", typeof(Program).Assembly);
decimal amount = 1234.5m;
var date = new DateTime(2026, 12, 9, 18, 30, 0);

void Show(string label)
{
    Console.WriteLine($"--- {label}: Culture={CultureInfo.CurrentCulture.Name} UICulture={CultureInfo.CurrentUICulture.Name}");
    Console.WriteLine($"  amount.ToString()    = {amount.ToString()}");
    Console.WriteLine($"  interpolated {{date}}  = {date}");
    Console.WriteLine($"  rm.GetString         = {rm.GetString("Total")}");
    Console.WriteLine($"  string.Format(rm)    = {string.Format(rm.GetString("Total")!, amount)}");
    Console.WriteLine($"  double.Parse(\"1,5\")  = {double.Parse("1,5")}");
}

CultureInfo.CurrentCulture = new CultureInfo("en-US");
CultureInfo.CurrentUICulture = new CultureInfo("en-US");
Show("both en-US");

CultureInfo.CurrentCulture = new CultureInfo("de-DE");
Show("Culture de-DE only");

CultureInfo.CurrentCulture = new CultureInfo("en-US");
CultureInfo.CurrentUICulture = new CultureInfo("de-DE");
Show("UICulture de-DE only");

CultureInfo.CurrentCulture = new CultureInfo("de-DE");
Show("both de-DE");
```

Output on .NET 11.0.0:

```text
--- both en-US: Culture=en-US UICulture=en-US
  amount.ToString()    = 1234.5
  interpolated {date}  = 12/9/2026 6:30:00 PM
  rm.GetString         = Total: {0:C}
  string.Format(rm)    = Total: $1,234.50
  double.Parse("1,5")  = 15
--- Culture de-DE only: Culture=de-DE UICulture=en-US
  amount.ToString()    = 1234,5
  interpolated {date}  = 09.12.2026 18:30:00
  rm.GetString         = Total: {0:C}
  string.Format(rm)    = Total: 1.234,50 €
  double.Parse("1,5")  = 1,5
--- UICulture de-DE only: Culture=en-US UICulture=de-DE
  amount.ToString()    = 1234.5
  interpolated {date}  = 12/9/2026 6:30:00 PM
  rm.GetString         = Gesamt: {0:C}
  string.Format(rm)    = Gesamt: $1,234.50
  double.Parse("1,5")  = 15
--- both de-DE: Culture=de-DE UICulture=de-DE
  amount.ToString()    = 1234,5
  interpolated {date}  = 09.12.2026 18:30:00
  rm.GetString         = Gesamt: {0:C}
  string.Format(rm)    = Gesamt: 1.234,50 €
  double.Parse("1,5")  = 1,5
```

Two lines deserve a second look. With only the UI culture set to German, the label is translated but the amount is still `$1,234.50`, because `{0:C}` is resolved by `CurrentCulture`. And `double.Parse("1,5")` returns `15` under `en-US` because the comma is accepted as a group separator. Parsing user input with the wrong culture does not throw; it silently produces a number ten times larger. That is the class of bug CA1305 exists to catch.

## Why CA1305 calls CurrentUICulture "inappropriate for formatting"

CA1305 ("Specify IFormatProvider") is off by default in .NET 10 and .NET 11. Turn it on with one line in `.editorconfig`:

```ini
# .editorconfig, .NET SDK 11.0.100
[*.cs]
dotnet_diagnostic.CA1305.severity = warning
```

Then build this:

```csharp
// .NET 11.0.0, C# 15, SDK 11.0.100
using System.Globalization;

decimal amount = 1234.5m;
string a = amount.ToString();                                            // line 5
string b = amount.ToString(CultureInfo.CurrentCulture);                  // line 6
string c = amount.ToString(CultureInfo.CurrentUICulture);                // line 7
string d = string.Format(CultureInfo.CurrentUICulture, "{0:C}", amount); // line 8
string e = amount.ToString(Thread.CurrentThread.CurrentUICulture);       // line 9
string f = amount.ToString(CultureInfo.InstalledUICulture);              // line 10
var ui = CultureInfo.CurrentUICulture;
string g = amount.ToString(ui);                                          // line 12
string h = $"{amount}";                                                  // line 13
Console.WriteLine(string.Join("|", a, b, c, d, e, f, g, h));
```

`dotnet build --no-incremental` reports five warnings (trimmed):

```text
Program.cs(5,12): warning CA1305: The behavior of 'decimal.ToString()' could vary based on the current user's locale settings. Replace this call in '<top-level-statements-entry-point>' with a call to 'decimal.ToString(IFormatProvider)'.
Program.cs(7,12): warning CA1305: '<top-level-statements-entry-point>' passes 'CultureInfo.CurrentUICulture' as the 'IFormatProvider' parameter to 'decimal.ToString(IFormatProvider)'. This property returns a culture that is inappropriate for formatting methods.
Program.cs(8,12): warning CA1305: '<top-level-statements-entry-point>' passes 'CultureInfo.CurrentUICulture' as the 'IFormatProvider' parameter to 'string.Format(IFormatProvider, string, object)'. This property returns a culture that is inappropriate for formatting methods.
Program.cs(9,12): warning CA1305: '<top-level-statements-entry-point>' passes 'Thread.CurrentUICulture' as the 'IFormatProvider' parameter to 'decimal.ToString(IFormatProvider)'. This property returns a culture that is inappropriate for formatting methods.
Program.cs(10,12): warning CA1305: '<top-level-statements-entry-point>' passes 'CultureInfo.InstalledUICulture' as the 'IFormatProvider' parameter to 'decimal.ToString(IFormatProvider)'. This property returns a culture that is inappropriate for formatting methods.
```

So the analyzer flags three properties by name: `CultureInfo.CurrentUICulture`, `Thread.CurrentUICulture` and `CultureInfo.InstalledUICulture`. The current CA1305 page on Microsoft Learn no longer explains why, but the older version of the rule documentation said it plainly: `CurrentUICulture` "is used only to retrieve localized resources by using an instance of the `ResourceManager` class." Formatting with it is a category error, not a style preference, and it goes wrong in two concrete ways.

**The UI culture's region may not be the user's region.** A Swiss user who reads French sees `CHF 1'234.50` under `fr-CH`. If the app only ships French resources and someone sets the UI culture to `fr-FR` (or to whatever `SupportedUICultures` negotiated), formatting with it prints `1 234,50 €`: a different currency, not just a different layout.

**The UI culture is frequently neutral, and neutral cultures cannot format currency.** Resource lookup works best with neutral cultures, because one `Strings.fr.resx` serves `fr-FR`, `fr-CA` and `fr-CH`. But a neutral culture has no country:

```csharp
// .NET 11.0.0, C# 15
var fr = new CultureInfo("fr");
Console.WriteLine(fr.IsNeutralCulture);                   // True
Console.WriteLine(1234.5m.ToString("C", fr));             // 1 234,50 ¤
Console.WriteLine(fr.NumberFormat.CurrencySymbol);        // ¤
Console.WriteLine(1234.5m.ToString("C", new CultureInfo("fr-CA"))); // 1 234,50 $
```

`¤` (U+00A4) is the generic currency sign, ICU's placeholder for "no country, no currency". On .NET 11 with ICU, formatting with a neutral culture does not throw; it quietly prints that placeholder (the group separator is a narrow no-break space, U+202F, if you are comparing strings in tests). If your formatting code reads `CurrentUICulture` and someone sets it to `fr`, every price on the page turns into `¤`.

Two blind spots of the analyzer showed up in the same build. Line 12 copied `CurrentUICulture` into a local first and got no warning, because CA1305 only matches the property access in the argument itself. Line 13, a plain interpolated string, was not reported either, although `$"{amount}"` formats with `CurrentCulture` exactly like `amount.ToString()`. So a clean CA1305 build does not prove that no formatting depends on the wrong culture. The rule also deliberately ignores `ResourceManager.GetString` and `GetObject`, `bool.ToString`, `char.ToString` and `Guid.ToString`, as its documentation lists.

## When to use CurrentCulture

- Formatting values a person will read: prices, dates, percentages, file sizes in a UI, an email, or a PDF. `amount.ToString("C", CultureInfo.CurrentCulture)`, or `string.Create(CultureInfo.CurrentCulture, $"...")` to make the intent explicit and silence CA1305.
- Parsing values a person typed: `decimal.TryParse(input, NumberStyles.Number, CultureInfo.CurrentCulture, out var value)`. The `1,5` to `15` result above is the reason.
- Sorting and comparing strings shown to a person. Under `sv-SE`, `["zebra", "ärlig", "apa", "örn"]` sorts to `apa, zebra, ärlig, örn` because Swedish puts `å`, `ä`, `ö` after `z`; under `de-DE` the same list sorts to `apa, ärlig, örn, zebra`. `CurrentUICulture` has no effect on either.
- Case conversion of user-facing text, with care. `"title".ToUpper()` returns `TİTLE` when `CurrentCulture` is `tr-TR`, and `TITLE` when only `CurrentUICulture` is `tr-TR`. For identifiers, keys and protocol tokens use `ToUpperInvariant()` instead; that is a different bug, but it comes from the same property.

## When to use CurrentUICulture

- Picking resources. `ResourceManager.GetString("Total")` reads `CurrentUICulture` and walks the parent chain: with the UI culture set to `fr-CA` and only `Strings.fr.resx` shipped, the lookup returned `Total : {0:C}` from the neutral French file. You rarely pass it explicitly; the generated `Resources.Designer.cs` class and `IStringLocalizer<T>` read it for you.
- Choosing which language-specific assets to show: help files, images with text in them, the language of an email template.
- Deciding the language half of an `Accept-Language` negotiation in ASP.NET Core, through `SupportedUICultures`.

And then format the placeholders inside that translated string with `CurrentCulture`. The correct pairing in the `de-DE` UI / `en-US` data case above is exactly what the program printed: `Gesamt: $1,234.50`. If that looks odd, the fix is to change `CurrentCulture`, not to format with `CurrentUICulture`.

## Where the two values come from at startup

On **Windows**, the runtime asks two different OS settings. `CurrentCulture` comes from `GetLocaleInfoEx(LOCALE_NAME_USER_DEFAULT)`, which is the "Regional format" in Settings. `CurrentUICulture` comes from `GetUserPreferredUILanguages`, which is the Windows display language. That is how a developer with English Windows and German regional settings ends up with `CurrentCulture = de-DE` and `CurrentUICulture = en-US` without writing a line of code.

On **macOS and Linux**, .NET's `CultureInfo.Unix.cs` initializes the UI culture from the same default as the culture, and the default comes from ICU, which reads the POSIX environment variables. Measured on macOS with .NET 11.0.0:

```text
(no LANG/LC_*)                         Culture=en-RO  UICulture=en-RO   <- macOS system locale
LANG=de_DE.UTF-8                       Culture=de-DE  UICulture=de-DE
LC_ALL=fr_FR.UTF-8 LANG=de_DE.UTF-8    Culture=fr-FR  UICulture=fr-FR
LANG=de_DE.UTF-8 LC_MESSAGES=ja_JP.UTF-8  Culture=ja-JP  UICulture=ja-JP
LANG=de_DE.UTF-8 LC_NUMERIC=fr_FR.UTF-8   Culture=de-DE  UICulture=de-DE
LANG=C                                 Culture=en-RO  UICulture=en-RO   <- macOS falls back to system locale
DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1   Culture=(invariant) UICulture=(invariant)
```

Three things are worth knowing from that table. Both properties always get the same value on Unix; you cannot split them with environment variables. `LC_MESSAGES` wins over `LANG`, and `LC_NUMERIC` is ignored, so setting `LC_NUMERIC=fr_FR.UTF-8` does not change number formatting the way it would for a C program. And `LANG=C` behaves differently per OS: `pal_locale.c` maps ICU's `en_US_POSIX` to the system locale on Apple platforms but to the invariant culture everywhere else, so a Linux container with `LANG=C` (or no `LANG` at all) runs with `CultureInfo.InvariantCulture`. That last one is why a Docker image formats dates as `12/09/2026 18:30:00` regardless of where its users live.

## How the values flow across await, Task.Run and threads

Since .NET Framework 4.6 both properties are stored in an `AsyncLocal<CultureInfo>`, so they follow the `ExecutionContext` instead of the OS thread. Setting them inside an async method does not leak back to the caller:

```csharp
// .NET 11.0.0, C# 15
CultureInfo.CurrentCulture = new CultureInfo("en-US");
CultureInfo.CurrentUICulture = new CultureInfo("en-US");

async Task SetInside()
{
    CultureInfo.CurrentCulture = new CultureInfo("de-DE");
    CultureInfo.CurrentUICulture = new CultureInfo("de-DE");
    await Task.Yield();
    Console.WriteLine($"inside after await: {CultureInfo.CurrentCulture.Name}"); // de-DE
}
await SetInside();
Console.WriteLine($"caller after await: {CultureInfo.CurrentCulture.Name}");     // en-US
```

This is the same copy-on-write behavior as any [`AsyncLocal<T>` value set inside an awaited method](/2026/11/what-is-asynclocal-and-why-doesnt-a-value-set-in-an-awaited-method-flow-back/), so a helper like `async Task UseGermanAsync()` that sets the culture for "the rest of the request" does nothing for its caller. Set the culture before the work starts, at the top of the request or job.

`DefaultThreadCurrentCulture` and `DefaultThreadCurrentUICulture` look like the global override, but they only apply where no explicit value has flowed in. In one run:

```text
start:                         Culture=en-RO UICulture=en-RO
main after defaults (ja-JP):   Culture=ja-JP UICulture=ja-JP
Task.Run:                      Culture=ja-JP UICulture=ja-JP
new Thread:                    Culture=ja-JP UICulture=ja-JP
main after explicit fr-FR:     Culture=fr-FR UICulture=ja-JP
new Thread (flows fr):         Culture=fr-FR UICulture=ja-JP
new Thread (flow suppressed):  Culture=ja-JP UICulture=ja-JP
```

A thread started after the main code set `CurrentCulture` explicitly inherits `fr-FR` through the execution context and ignores the default. Only `ExecutionContext.SuppressFlow()` brings the default back. If you set the defaults at startup, set them before anything assigns `CurrentCulture` or `CurrentUICulture` directly, and note that the two are independent here too: the explicit `fr-FR` changed only the formatting culture.

## The ASP.NET Core version of the same split

`RequestLocalizationMiddleware` keeps the two concepts apart through two lists, and the result of the negotiation can differ between them:

```csharp
// ASP.NET Core 11.0.0, C# 15
app.UseRequestLocalization(o =>
{
    o.SetDefaultCulture("en-US");
    o.SupportedCultures   = [new("en-US"), new("de-DE"), new("fr-FR")]; // formatting
    o.SupportedUICultures = [new("en"), new("de"), new("fr")];          // resources
});

app.MapGet("/", () =>
    $"Culture={CultureInfo.CurrentCulture.Name} UICulture={CultureInfo.CurrentUICulture.Name} amount={1234.5m:C}");
```

Requests with different `Accept-Language` headers against that endpoint:

```text
de-DE                  -> Culture=de-DE UICulture=de     amount=1.234,50 €
de                     -> Culture=en-US UICulture=de     amount=$1,234.50
de-AT                  -> Culture=en-US UICulture=de     amount=$1,234.50
fr-CH,fr;q=0.9         -> Culture=en-US UICulture=fr     amount=$1,234.50
ja-JP                  -> Culture=en-US UICulture=en-US  amount=$1,234.50
?culture=de-DE&ui-culture=fr -> Culture=de-DE UICulture=fr amount=1.234,50 €
```

An Austrian browser gets German text and US dollars, because `de-AT` falls back to its parent `de` for UI cultures (`FallBackToParentUICultures` is on by default), but `de` is not in `SupportedCultures`, so formatting falls through to the default `en-US`. Each row is the middleware doing what it was configured to do. The bug appears when code downstream formats with `CurrentUICulture` to "match the language", turning `fr` into `¤` prices. Keep neutral cultures in `SupportedUICultures`, list every region you can format for in `SupportedCultures`, and format with `CurrentCulture`.

## The gotcha that decides it for you

If a value is going to a file, a database, a URL, a log you will parse, JSON, or any other machine, neither property is right: use `CultureInfo.InvariantCulture`. Both current cultures change with the user, the container image, or a single `Accept-Language` header, and data written under one culture will not parse under another. The same trap shows up in [why `Math.Round(2.5)` returns 2](/2026/11/why-does-math-round-2-5-return-2-in-csharp/) and [decimal trailing zeros](/2026/11/why-does-csharp-decimal-keep-trailing-zeros/): what looks like a number problem is usually a formatting decision made implicitly.

## Which one to pick

Use `CurrentCulture` for every `IFormatProvider` that formats or parses user-facing data, every culture-sensitive comparison, and every user-facing case conversion. Use `CurrentUICulture` only to choose resources, and let `ResourceManager`, `IStringLocalizer` or the generated resource class read it for you. Use `InvariantCulture` for everything a machine reads back. Turn CA1305 on to catch the obvious cases, but remember from the build above that it misses interpolated strings and values passed through a local variable.

## Related

- [How to format numbers with Indian lakh/crore digit grouping in .NET](/2026/10/how-to-format-numbers-with-indian-lakh-crore-digit-grouping-in-dotnet/) goes deeper into `NumberFormatInfo`, the object both cultures expose.
- [What is AsyncLocal<T>, and why doesn't a value set inside an awaited method flow back?](/2026/11/what-is-asynclocal-and-why-doesnt-a-value-set-in-an-awaited-method-flow-back/) explains the mechanism behind the culture flow results.
- [CommunityToolkit.Maui 17.0: converters now use the binding's culture](/2026/11/communitytoolkit-maui-17-dotnet-11-converters-use-the-binding-culture/) shows the same split in MAUI bindings.
- [Fix: TimeZoneNotFoundException in .NET on Linux and Docker](/2026/11/fix-timezonenotfoundexception-time-zone-id-not-found-in-dotnet-on-linux/) covers the other globalization surprise that Linux containers bring.
- [Why does Math.Round(2.5) return 2 in C#?](/2026/11/why-does-math-round-2-5-return-2-in-csharp/)

## Sources

- [CA1305: Specify IFormatProvider](https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca1305) (Microsoft Learn)
- [CultureInfo.CurrentUICulture](https://learn.microsoft.com/dotnet/api/system.globalization.cultureinfo.currentuiculture) and [CultureInfo.CurrentCulture](https://learn.microsoft.com/dotnet/api/system.globalization.cultureinfo.currentculture) API docs
- [Globalization and localization in ASP.NET Core](https://learn.microsoft.com/aspnet/core/fundamentals/localization)
- dotnet/runtime source: [CultureInfo.Windows.cs](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Private.CoreLib/src/System/Globalization/CultureInfo.Windows.cs), [CultureInfo.Unix.cs](https://github.com/dotnet/runtime/blob/release/11.0/src/libraries/System.Private.CoreLib/src/System/Globalization/CultureInfo.Unix.cs), [pal_locale.c](https://github.com/dotnet/runtime/blob/release/11.0/src/native/libs/System.Globalization.Native/pal_locale.c)
- [Stack Overflow: What is inappropriate about CultureInfo.CurrentUICulture?](https://stackoverflow.com/questions/79949267)
