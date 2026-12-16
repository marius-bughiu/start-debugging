---
title: "How to make a reusable FluentValidation rule skip null or empty strings"
description: "A typed Optional() / WhenNotEmpty() extension for FluentValidation 12 that skips any validator chain when the value is null, empty or whitespace, without reflection. Tested on .NET 11, including nested rules, RuleForEach and the pitfalls of the PropertyPath-reflection approach."
pubDate: 2026-12-16
template: how-to
tags:
  - "fluentvalidation"
  - "validation"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
---

**Short answer:** in FluentValidation 12, write an extension that calls `Configure()` and reads the property value through the rule itself, not through reflection: `rule.Configure(cfg => cfg.ApplySharedCondition(ctx => cfg.TryGetPropertyValue(ctx.InstanceToValidate, out TProperty? v) && new NotEmptyValidator<T, TProperty>().IsValid(ctx, v!)))`. Put it first in the chain as `RuleFor(x => x.Website).Optional().ValidateUrl()` and every validator after it is skipped for `null`, `""` and whitespace. For `RuleForEach`, do not use a rule-level condition at all; filter elements with `.Where(...)`. Everything below was run on .NET 11.0.0 (SDK 11.0.100) with FluentValidation 12.2.0.

The question comes up constantly once a team starts packaging rules as extension methods. You have a shared library with `ValidateAddress()`, `ValidateUrl()`, `ValidateCustomId()`, and every optional field in every validator ends up looking like this:

```csharp
// .NET 11, C# 14, FluentValidation 12.2.0
RuleFor(x => x.WebsiteURL)
    .ValidateAgentWebsiteUrl()
    .When(x => !string.IsNullOrEmpty(x.WebsiteURL)); // repeated on every optional field
```

You want `.ValidateWhenNotEmpty()` (or `.Optional()`) that works for any chain and, ideally, any property type. The [accepted Stack Overflow answer](https://stackoverflow.com/questions/79662915) reaches for reflection on `context.PropertyPath`. That compiles and passes the flat case, but it silently turns validation off for nested rules, which is worse than the boilerplate it replaces. There is a cleaner hook built into the rule API.

## Why the extension method cannot just call `When`

`When(Func<T, bool>)` hands you the root object (`T`), not the property value. Inside a generic extension on `IRuleBuilderOptions<T, TProperty>` you do not know which member of `T` the rule targets, so you cannot write `x => !string.IsNullOrEmpty(x.Something)`. That is the whole reason people end up with reflection.

But the rule knows. `Configure()` gives you the underlying `IValidationRule<T, TProperty>`, and in FluentValidation 11 and 12 that interface inherits from `IValidationRule<T>`, which exposes:

- `object GetPropertyValue(T instance)`
- `bool TryGetPropertyValue<TProp>(T instance, out TProp value)`
- `void ApplyCondition(Func<ValidationContext<T>, bool>, ApplyConditionTo)`
- `void ApplySharedCondition(Func<ValidationContext<T>, bool>)`

`TryGetPropertyValue` runs the rule's own compiled property accessor, the same one used during validation. No string paths, no `GetProperty(...)`, no assumption that the expression is a direct member access.

## The reusable extension

Two variants, depending on where you want to put the call in the chain:

```csharp
// .NET 11, C# 14, FluentValidation 12.2.0
using FluentValidation;
using FluentValidation.Validators;

public static class OptionalRuleExtensions
{
    // Put FIRST: RuleFor(x => x.Website).Optional().ValidateUrl()...
    // Applies to every validator in the rule, including ones added later.
    public static IRuleBuilderInitial<T, TProperty> Optional<T, TProperty>(
        this IRuleBuilderInitial<T, TProperty> rule)
    {
        var emptiness = new NotEmptyValidator<T, TProperty>();
        return rule.Configure(cfg => cfg.ApplySharedCondition(ctx =>
            cfg.TryGetPropertyValue(ctx.InstanceToValidate, out TProperty? value)
            && emptiness.IsValid(ctx, value!)));
    }

    // Put LAST: RuleFor(x => x.Website).ValidateUrl().WhenNotEmpty()
    // Applies only to the validators that precede it, like .When().
    public static IRuleBuilderOptions<T, TProperty> WhenNotEmpty<T, TProperty>(
        this IRuleBuilderOptions<T, TProperty> rule)
    {
        var emptiness = new NotEmptyValidator<T, TProperty>();
        return rule.Configure(cfg =>
        {
            // See "RuleForEach needs Where" below: on a collection rule this would disable everything.
            if (cfg is ICollectionRule<T, TProperty>)
                throw new InvalidOperationException(
                    "WhenNotEmpty() cannot filter RuleForEach elements. Use .Where(...) instead.");

            cfg.ApplyCondition(ctx =>
                cfg.TryGetPropertyValue(ctx.InstanceToValidate, out TProperty? value)
                && emptiness.IsValid(ctx, value!),
                ApplyConditionTo.AllValidators);
        });
    }
}
```

Reusing `NotEmptyValidator<T, TProperty>.IsValid` is deliberate: "empty" now means exactly what `NotEmpty()` means across the library, which answers the "generic version that works for all data types" part of the question. For strings that is `null`, `""` and whitespace. For collections it is `null` or zero items. For value types it is `default` (more on that below, because it bites).

Usage with a typical shared rule:

```csharp
// .NET 11, C# 14, FluentValidation 12.2.0
public static class Rules
{
    public static IRuleBuilderOptions<T, string?> ValidateUrl<T>(this IRuleBuilder<T, string?> rule) =>
        rule.MaximumLength(200).WithMessage("URL cannot exceed 200 characters.")
            .Must(u => Uri.TryCreate(u, UriKind.Absolute, out var x)
                       && (x.Scheme == "https" || x.Scheme == "http"))
            .WithMessage("'{PropertyName}' must be an absolute http(s) URL.");
}

public class CustomerValidator : AbstractValidator<Customer>
{
    public CustomerValidator()
    {
        RuleFor(x => x.Website).Optional().ValidateUrl();
    }
}
```

## The test matrix

Every variant below ran against the same five inputs for `Website`, in a .NET 11 console app (`dotnet run`, osx-arm64, runtime 11.0.0, FluentValidation 12.2.0 from NuGet). The `MinimumLength(12)` column variants add a validator *after* the optional marker, to show which validators the condition actually covers.

| Variant | `null` | `""` | `"   "` | `"https://example.com"` | `"not a url!"` |
| --- | --- | --- | --- | --- | --- |
| A: `ValidateUrl().When(x => !string.IsNullOrEmpty(x.Website))` | valid | valid | URL error | valid | URL error |
| B: `ValidateUrl().WhenNotEmpty()` | valid | valid | valid | valid | URL error |
| C: `ValidateUrl().WhenNotEmpty().MinimumLength(12)` | valid | length error | length error | valid | URL + length errors |
| D: `Optional().ValidateUrl().MinimumLength(12)` | valid | valid | valid | valid | URL + length errors |
| E: SO answer, reflection on `PropertyPath` | valid | valid | URL error | valid | URL error |
| F: `Must(u => string.IsNullOrEmpty(u) \|\| ...)` | valid | valid | URL error | valid | URL error |

Three things fall out of this:

1. **Whitespace is the first divergence.** `string.IsNullOrEmpty` lets `"   "` through to the URL check, so the user gets "must be an absolute URL" for a field they left blank by pressing space. The `NotEmptyValidator`-based check treats whitespace as empty, which is what a form user expects. If you really want whitespace validated, swap `emptiness.IsValid` for `!string.IsNullOrEmpty(value as string)`.
2. **`WhenNotEmpty()` at the end only covers what came before it** (row C). That is standard FluentValidation behaviour: per the [conditions documentation](https://docs.fluentvalidation.net/en/latest/conditions.html), `When` defaults to `ApplyConditionTo.AllValidators`, meaning "all preceding validators in the same chain". Anything appended later runs unconditionally.
3. **`Optional()` at the start covers the whole rule** (row D), because `ApplySharedCondition` attaches to the rule rather than to the components that exist at that moment. That makes `Optional()` the better default and keep `WhenNotEmpty()` only for people who want `.When`-style placement.

`ValidateAsync` honours both conditions too: `await new CustomerValidator().ValidateAsync(new Customer { Website = "" })` returned `IsValid == true` in the same run.

## Where the reflection answer breaks

The accepted answer does this:

```csharp
// Do not ship this: shown only to explain the failure
return rule.When((instance, context) =>
{
    var value = instance?.GetType()?.GetProperty(context.PropertyPath)?.GetValue(instance)?.ToString();
    return !string.IsNullOrEmpty(value);
});
```

`context.PropertyPath` is a *path*, not a member name. As soon as the rule is not a direct property of the root, the lookup fails. Both approaches ran against this validator, with `Customer.Website = "not a url!"` and `Tags = ["", "ok", "bad tag!"]`:

```csharp
// .NET 11, C# 14, FluentValidation 12.2.0
public class OrderValidator : AbstractValidator<Order>
{
    public OrderValidator()
    {
        RuleFor(x => x.Customer).ChildRules(c => c.RuleFor(x => x.Website).ValidateUrl().ReflectionWhenNotEmpty());
        RuleForEach(x => x.Tags).ValidateTag().ReflectionWhenNotEmpty();
    }
}

// ValidateTag() is a shared rule: Matches("^[a-z0-9-]+$").WithMessage("Tag '{PropertyValue}' has invalid characters.")
```

Output with the reflection condition:

```text
Tags[0]: Tag '' has invalid characters.
Tags[2]: Tag 'bad tag!' has invalid characters.
```

Two bugs at once:

- **The nested URL error is gone.** Inside `ChildRules` the path is `Customer.Website`, `GetProperty("Customer.Website")` returns `null`, the condition returns `false`, and the rule never runs. An invalid URL passes validation. Nothing logs, nothing throws.
- **The empty tag is still validated.** For `RuleForEach` the condition is evaluated against the collection, so `ToString()` returns the list's type name, which is non-empty, so every element is validated, including `""`.

The same silent skip happens with `OverridePropertyName("ProductName")` (the path no longer matches a member) and with expressions that are not plain member access, such as `RuleFor(x => x.Name!.Trim())`: in both cases a `MaximumLength(3)` rule returned valid for `"toolong"`. Anything whose `ToString()` is not meaningful is a further trap. The rule-based accessor has none of those problems.

## RuleForEach needs `Where`, not a condition

The typed extension is not a fix for collections either. Before the guard shown above was added, `RuleForEach(x => x.Tags).ValidateTag().WhenNotEmpty()` produced **no Tags errors at all**, not even for `"bad tag!"`. The reason: a collection rule's `TProperty` is the element type (`string`), but the rule's property accessor returns the `List<string>`. `TryGetPropertyValue<string>` fails, the condition returns `false`, and the entire `RuleForEach` is switched off.

Rule-level and component-level conditions are the wrong tool for per-element filtering. FluentValidation has a dedicated one, documented in [collections](https://docs.fluentvalidation.net/en/latest/collections.html):

```csharp
// .NET 11, C# 14, FluentValidation 12.2.0
public class OrderValidator : AbstractValidator<Order>
{
    public OrderValidator()
    {
        RuleFor(x => x.Customer).ChildRules(c => c.RuleFor(x => x.Website).Optional().ValidateUrl());
        RuleForEach(x => x.Tags).Where(t => !string.IsNullOrWhiteSpace(t)).ValidateTag();
    }
}
```

Output:

```text
Customer.Website: 'Website' must be an absolute http(s) URL.
Tags[2]: Tag 'bad tag!' has invalid characters.
```

That is the correct result: the nested invalid URL is reported, the empty tag is skipped, the bad tag is reported.

The two extensions protect against this misuse differently. `Optional()` extends `IRuleBuilderInitial<T, TProperty>`, and `RuleForEach` returns `IRuleBuilderInitialCollection<T, TElement>`, so `RuleForEach(x => x.Tags).Optional()` fails to compile with CS0411. `WhenNotEmpty()` extends `IRuleBuilderOptions<T, TProperty>`, which `RuleForEach` chains do return, so it compiles; that is what the `ICollectionRule<T, TProperty>` check (namespace `FluentValidation`) is for. With it in place, constructing the validator throws `InvalidOperationException` instead of silently skipping every element.

## Gotchas worth knowing before you roll this out

### Do not combine it with a "required" rule

Another variant in the same run was `RuleFor(x => x.Website).NotEmpty().ValidateUrl().WhenNotEmpty()`. The result for `null`, `""` and `"   "` was **valid**. The condition skips `NotEmpty()` along with everything else, so the required check can never fire. That sounds obvious written down, but it happens easily when the shared extension (like `ValidateCustomId()` in the original question) starts with `NotEmpty()` internally. A field is either optional or required; if your shared rule enforces presence, it cannot be made optional by a trailing condition. Split it into `ValidateCustomIdFormat()` and let call sites add `NotEmpty()` explicitly.

### `ApplyConditionTo.CurrentValidator` is not "skip when empty"

Some answers suggest `.When(..., ApplyConditionTo.CurrentValidator)`. With `RuleFor(x => x.Website).MinimumLength(12).ValidateUrl().When(x => !string.IsNullOrEmpty(x.Website), ApplyConditionTo.CurrentValidator)`, input `""` still produced "Website must be at least 12 characters." Only the `Must` inside `ValidateUrl()` was conditioned. Because your shared extension usually contains several validators, `CurrentValidator` leaves the earlier ones exposed.

### Value types: `default` counts as empty

`NotEmptyValidator` treats `0`, `false`, `Guid.Empty` and `default(DateTime)` as empty. In the same run, `RuleFor(x => x.Discount).InclusiveBetween(1, 100).WhenNotEmpty()` returned **valid** for `Discount = 0`, which may or may not be what you mean. For value types that genuinely can be absent, model them as `int?` so "not provided" is `null` and `0` is still validated. If you must keep a non-nullable `int`, write a string-only overload (`where TProperty : class` or a dedicated `IRuleBuilderInitial<T, string?>` extension) and do not use the generic one on numbers.

### Collections as single properties are fine

`RuleFor(x => x.Codes).Must(c => c.Count <= 3).WhenNotEmpty()` behaved as expected: an empty list skipped the rule, a four-item list reported "At most 3 codes." This is `RuleFor` on the list, not `RuleForEach` over its elements, so the accessor and `TProperty` agree.

### `Must` with an early return is still a valid choice

For a single bespoke check, `Must(u => string.IsNullOrWhiteSpace(u) || IsValidUrl(u))` is the most readable option and needs no infrastructure. It just does not compose: you cannot retrofit it onto `MaximumLength` or `Matches` coming from a shared library, which is the scenario the extension solves.

### Top-level `When` blocks are still the right tool for cross-field conditions

If the condition depends on another property (`When(x => x.HasWebsite, () => { ... })`), use the top-level `When` block from the conditions docs. `Optional()` is only for "this property's own value is missing".

## The complete minimal repro

Create a console app and run it:

```bash
dotnet new console -n FvRepro
cd FvRepro
dotnet add package FluentValidation --version 12.2.0
dotnet run
```

```csharp
// Program.cs -- .NET 11 (SDK 11.0.100), C# 14, FluentValidation 12.2.0
using FluentValidation;
using FluentValidation.Validators;

var v = new CustomerValidator();
foreach (var input in new string?[] { null, "", "   ", "https://example.com", "not a url!" })
{
    var r = v.Validate(new Customer { Website = input });
    Console.WriteLine($"{(input is null ? "null" : $"\"{input}\""),-24} -> " +
        (r.IsValid ? "valid" : string.Join(" | ", r.Errors.Select(e => e.ErrorMessage))));
}

public class Customer { public string? Website { get; set; } }

public class CustomerValidator : AbstractValidator<Customer>
{
    public CustomerValidator() => RuleFor(x => x.Website).Optional().ValidateUrl();
}

public static class Rules
{
    public static IRuleBuilderOptions<T, string?> ValidateUrl<T>(this IRuleBuilder<T, string?> rule) =>
        rule.MaximumLength(200)
            .Must(u => Uri.TryCreate(u, UriKind.Absolute, out var x) && (x.Scheme == "https" || x.Scheme == "http"))
            .WithMessage("'{PropertyName}' must be an absolute http(s) URL.");

    public static IRuleBuilderInitial<T, TProperty> Optional<T, TProperty>(this IRuleBuilderInitial<T, TProperty> rule)
    {
        var emptiness = new NotEmptyValidator<T, TProperty>();
        return rule.Configure(cfg => cfg.ApplySharedCondition(ctx =>
            cfg.TryGetPropertyValue(ctx.InstanceToValidate, out TProperty? value) && emptiness.IsValid(ctx, value!)));
    }
}
```

Expected output:

```text
null                     -> valid
""                       -> valid
"   "                    -> valid
"https://example.com"    -> valid
"not a url!"             -> 'Website' must be an absolute http(s) URL.
```

`IValidationRule<T>.TryGetPropertyValue` and `ApplySharedCondition` are public API in FluentValidation 11 and 12, but they live on the rule-level interfaces that most applications never touch. If a future major version reshapes them, the failure will be a compile error in one extension method, not silent skipped validation spread across every validator, which is the trade you want.

### Read next

- [Minimal API validation vs FluentValidation in ASP.NET Core 11](/2026/06/minimal-api-validation-vs-fluentvalidation-in-aspnetcore-11/) if you are deciding whether to keep FluentValidation at all.
- [FluentValidation 12.2 fixes IsInEnum() crashing native AOT apps on [Flags] enums](/2026/10/fluentvalidation-12-2-isinenum-on-flags-enums-works-under-native-aot/) for another 12.x behaviour change worth knowing.
- [How to share validation logic between server and Blazor WebAssembly](/2026/04/how-to-share-validation-logic-between-server-and-blazor-webassembly/), where shared rule libraries like this one usually end up.
- [Fix: ASP.NET Core returns 400 "The X field is required" for a non-nullable string](/2026/09/fix-aspnetcore-400-the-field-is-required-non-nullable-string/) when the "optional" field is rejected before FluentValidation even runs.

### Sources

- [FluentValidation docs: Conditions](https://docs.fluentvalidation.net/en/latest/conditions.html) (`When`, `Unless`, `ApplyConditionTo`)
- [FluentValidation docs: Collections](https://docs.fluentvalidation.net/en/latest/collections.html) (`RuleForEach`, `Where`)
- [FluentValidation docs: Custom validators](https://docs.fluentvalidation.net/en/latest/custom-validators.html) (reusable property validators and extension methods)
- [FluentValidation 12.2.0 on NuGet](https://www.nuget.org/packages/FluentValidation/12.2.0)
- [Stack Overflow: How to make FluentValidation rules optional (skip validation for null/empty strings)?](https://stackoverflow.com/questions/79662915)
