---
title: "Fix: CreatedAtAction throws \"No route matches the supplied values\" in ASP.NET Core"
description: "MVC strips the Async suffix from action names, so CreatedAtAction(nameof(GetByIdAsync)) finds no action. Pass the stripped name, use CreatedAtRoute, and pass API versions as strings."
pubDate: 2026-12-12
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "routing"
  - "api-versioning"
  - "dotnet-11"
---

If `return CreatedAtAction(nameof(GetByIdAsync), new { id = item.Id }, item);` throws `System.InvalidOperationException: No route matches the supplied values.`, MVC cannot find an action whose name is `GetByIdAsync`. Since ASP.NET Core 3.0, `MvcOptions.SuppressAsyncSuffixInActionNames` defaults to `true`, so the action is registered as `GetById`. Pass `"GetById"` instead, or switch to `CreatedAtRoute` with a route name. With Asp.Versioning there is a second cause: the `version` route value must be a `string`. An `ApiVersion` object fails the `apiVersion` route constraint, and that happens with `CreatedAtRoute` too.

All of the results below come from one repro app run on .NET 11.0.0 (SDK 11.0.100, ASP.NET Core 11.0.0) with `Microsoft.AspNetCore.TestHost` 11.0.0 and `Asp.Versioning.Mvc` 10.2.1, on macOS 27.0.1 (Apple M4). It sends 27 POST requests through `TestServer`, each one hitting a variant of the call, and records the status code and `Location` header. Nothing here is specific to macOS or to .NET 11: the suffix rule has been the default since 3.0, and the versioning constraint is the same code on every platform.

## The error in context

The exception is thrown after your action method returns, while MVC writes the `201 Created` response and builds the `Location` header:

```text
System.InvalidOperationException: No route matches the supplied values.
   at Microsoft.AspNetCore.Mvc.CreatedAtActionResult.OnFormatting(ActionContext context)
   at Microsoft.AspNetCore.Mvc.Infrastructure.ObjectResultExecutor.ExecuteAsyncCore(ActionContext context, ObjectResult result, Type objectType, Object value)
   at Microsoft.AspNetCore.Mvc.Infrastructure.ResourceInvoker.ResultNext[TFilter,TFilterAsync](State& next, Scope& scope, Object& state, Boolean& isCompleted)
   at Microsoft.AspNetCore.Mvc.Infrastructure.ResourceInvoker.InvokeNextResultFilterAsync[TFilter,TFilterAsync]()
```

`CreatedAtRouteResult` throws the same message, and so do the minimal API results `Results.CreatedAtRoute` and `TypedResults.CreatedAtRoute`. They all ask the link generator for a URL, get `null` back, and throw. The message never says which value was wrong. The routing debug log does, as shown further down.

## Why link generation returns null

[`CreatedAtActionResult.OnFormatting`](https://github.com/dotnet/aspnetcore/blob/v11.0.0/src/Mvc/Mvc.Core/src/CreatedAtActionResult.cs) calls `IUrlHelper.Action(actionName, controllerName, routeValues, scheme, host)` and throws `InvalidOperationException` when the result is empty. The URL comes back empty for one of these reasons, listed from most to least common:

1. **The action name has an `Async` suffix.** MVC registers `GetByIdAsync` as `GetById`, but `nameof(GetByIdAsync)` is still the full method name.
2. **A route value is an object the route constraint does not accept.** The common case is an `ApiVersion` passed for `{version:apiVersion}`.
3. **A route value has the wrong name.** The template is `{id}` but you passed `new { itemId = ... }`.
4. **A route value fails a constraint.** A `Guid` for `{id:int}`, or `null` for a required parameter.
5. **The target action is on another controller** and you did not pass `controllerName`, or you passed `"OrdersController"` instead of `"Orders"`.

## Minimal repro on .NET 11

This is the shape of the [Stack Overflow question](https://stackoverflow.com/questions/79956559) that prompted this post, cut down to the parts that matter:

```csharp
// .NET 11.0.0, ASP.NET Core 11.0.0
[ApiController]
[Route("api/items")]
public class ItemsController : ControllerBase
{
    [HttpGet("{id:int}", Name = "GetItemRoute")]
    public Task<ActionResult<Item>> GetByIdAsync(int id)
        => Task.FromResult<ActionResult<Item>>(new Item(id));

    [HttpPost]
    public IActionResult Create()
        => CreatedAtAction(nameof(GetByIdAsync), new { id = 1 }, new Item(1)); // 500
}

public record Item(int Id);
```

To see what MVC thinks the action is called, list the action descriptors. Add this endpoint temporarily in a development build:

```csharp
// .NET 11.0.0, ASP.NET Core 11.0.0 - diagnostic only, remove after use
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Infrastructure;

app.MapGet("/debug/actions", (IActionDescriptorCollectionProvider provider) =>
    provider.ActionDescriptors.Items
        .OfType<ControllerActionDescriptor>()
        .Select(a => $"{a.ControllerName}.{a.ActionName} (method {a.MethodInfo.Name}) " +
                     $"route='{a.AttributeRouteInfo?.Template}' name='{a.AttributeRouteInfo?.Name}'"));
```

In the repro app it printed:

```text
Items.GetById (method GetByIdAsync) route='api/items/{id:int}' name='GetItemRoute'
NamedItems.GetByIdAsync (method GetByIdAsync) route='api/items-named/{id:int}' name=''
Orders.GetOrder (method GetOrder) route='api/orders/{id:int}' name=''
CarTypes.GetCarTypeById (method GetCarTypeByIdAsync) route='api/v{version:apiVersion}/car-types/{carTypeId}' name='GetCarTypeByIdAsync'
```

The method is `GetByIdAsync`, but MVC knows the action as `GetById`. `CreatedAtAction` looks actions up by `ActionName`, so the lookup fails.

## What each variant actually does

Each row is one POST against the same app, run twice: once with the default `SuppressAsyncSuffixInActionNames = true`, and once with it set to `false`. The `Location` column shows the header MVC produced. `500` means the action threw `No route matches the supplied values.`

| Call                                                                   | Suffix trimmed (default) | Suffix kept         |
| ---------------------------------------------------------------------- | ------------------------ | ------------------- |
| `CreatedAtAction(nameof(GetByIdAsync), new { id = 1 })`                | 500                      | `/api/items/1`      |
| `CreatedAtAction("GetById", new { id = 1 })`                           | `/api/items/1`           | 500                 |
| `[ActionName(nameof(GetByIdAsync))]` on the GET, then `nameof`         | `/api/items-named/1`     | `/api/items-named/1` |
| `CreatedAtRoute("GetItemRoute", new { id = 1 })`                       | `/api/items/1`           | `/api/items/1`      |
| `new { itemId = 1 }` for `{id:int}`                                    | 500                      | 500                 |
| `new { id = Guid.NewGuid() }` for `{id:int}`                           | 500                      | 500                 |
| `new { id = (int?)null }`                                              | 500                      | 500                 |
| Action on `OrdersController`, no `controllerName`                      | 500                      | 500                 |
| Same, `controllerName: "Orders"`                                       | `/api/orders/1`          | `/api/orders/1`     |
| Same, `controllerName: "OrdersController"`                             | 500                      | 500                 |
| Target GET has no `{id}` in its template                               | `/api/orders?id=1`       | `/api/orders?id=1`  |

Two rows matter most. Only `CreatedAtRoute` and `[ActionName]` work under both settings. And flipping the global option does not fix the problem: it moves the failure to every call site that already used the trimmed name.

## Fixes, in order of preference

### 1. Use CreatedAtRoute with a route name

Route names are not affected by the suffix rule. Name the GET route once and point at it:

```csharp
// .NET 11.0.0, ASP.NET Core 11.0.0
public const string GetItemRoute = "GetItemRoute";

[HttpGet("{id:int}", Name = GetItemRoute)]
public async Task<ActionResult<Item>> GetByIdAsync(int id, CancellationToken ct) { /* ... */ }

[HttpPost]
public async Task<IActionResult> CreateAsync(CreateItem request, CancellationToken ct)
{
    var item = await _service.AddAsync(request, ct);
    return CreatedAtRoute(GetItemRoute, new { id = item.Id }, item);
}
```

Route names must be unique across the whole app, not just inside one controller. A prefix such as `"Items_GetById"` or a `const` on the controller avoids collisions. `Name = nameof(GetByIdAsync)` works too (the route is then literally named `GetByIdAsync`), but once two controllers name a route `GetByIdAsync` with different templates, the app fails at startup with an attribute routing error.

### 2. Pass the trimmed action name

If you want to keep `CreatedAtAction`, pass the name MVC registered:

```csharp
// .NET 11.0.0, ASP.NET Core 11.0.0
return CreatedAtAction("GetById", new { id = item.Id }, item);
```

This is a magic string, so a rename will not update it. If you want `nameof` to keep working, put `[ActionName(nameof(GetByIdAsync))]` on the GET action. The [docs for the option](https://learn.microsoft.com/en-us/dotnet/api/microsoft.aspnetcore.mvc.mvcoptions.suppressasyncsuffixinactionnames) say an explicit `ActionNameAttribute` is never trimmed, and the repro confirms it works under both settings.

### 3. Turn the trimming off globally

```csharp
// .NET 11.0.0, ASP.NET Core 11.0.0
builder.Services.AddControllers(options =>
    options.SuppressAsyncSuffixInActionNames = false);
```

This makes `nameof(GetByIdAsync)` work everywhere. It also changes the action name in conventional routes (`/Items/GetByIdAsync`), in view lookup (`Views/Items/GetByIdAsync.cshtml`), and in any existing `CreatedAtAction("GetById", ...)` or `Url.Action("GetById")` calls, which now fail. Only do this in a new codebase, or after searching for every string action name.

## The API versioning variant: pass the version as a string

The original question also used Asp.Versioning with `[Route("api/v{version:apiVersion}/car-types")]` and passed `new { version = apiVersion, carTypeId = ... }`, where `apiVersion` is the bound `ApiVersion` parameter. The answer posted there blames the suffix and adds `.ToString()` in passing. The repro shows that the `.ToString()` is required, not cosmetic. Fixing the suffix alone is not enough:

| Call (suffix trimmed, request to `/api/v1/car-types/...`)                      | Result                    |
| ------------------------------------------------------------------------------ | ------------------------- |
| `CreatedAtAction(nameof(GetCarTypeByIdAsync), new { version = apiVersion, ... })` | 500                       |
| `CreatedAtAction("GetCarTypeById", new { version = apiVersion, ... })`         | 500                       |
| `CreatedAtRoute(nameof(GetCarTypeByIdAsync), new { version = apiVersion, ... })` | 500                       |
| `CreatedAtAction("GetCarTypeById", new { version = apiVersion.ToString(), ... })` | `/api/v1/car-types/{id}`   |
| `CreatedAtAction("GetCarTypeById", new { version = "1.0", ... })`              | `/api/v1.0/car-types/{id}` |
| `CreatedAtAction("GetCarTypeById", new { carTypeId = ... })` (version omitted)  | `/api/v1/car-types/{id}`   |
| `CreatedAtAction("GetCarTypeById", new { version = "2.0", ... })` (undeclared)  | `/api/v2.0/car-types/{id}` |

The `ApiVersion` object was bound correctly: a probe action returned `ToString() == "1"`, and the type implements `IFormattable`. The link still fails, because of how [`ApiVersionRouteConstraint`](https://github.com/dotnet/aspnet-api-versioning/blob/v10.2.0/src/AspNetCore/WebApi/src/Asp.Versioning.Http/Routing/ApiVersionRouteConstraint.cs) reads the value in 10.2.0:

```csharp
// Asp.Versioning.Http 10.2.0, ApiVersionRouteConstraint.Match (abridged)
if ( !values.TryGetValue( routeKey, out string? value ) )
{
    return false;
}

if ( routeDirection == RouteDirection.UrlGeneration )
{
    return !string.IsNullOrEmpty( value );
}
```

That `TryGetValue<TValue>` is an internal extension in the library's `CollectionExtensions` that does `val is TValue v`. An `ApiVersion` is not a `string`, so the constraint rejects it during URL generation. Nothing calls `ToString()` first. `CreatedAtRoute` runs the same constraint, so changing the method does not help. The value from `IApiVersioningFeature.RequestedApiVersion` fails the same way. The fix is to pass a string, or to leave `version` out. This exact controller returned `201` with `Location: /api/v1/car-types2/{id}` in the repro (the path is `car-types2` only because it sat next to the original), and a GET on that `Location` returned `200`:

```csharp
// .NET 11.0.0, ASP.NET Core 11.0.0, Asp.Versioning.Mvc 10.2.1
public const string GetCarTypeRoute = "CarTypes_GetById";

[HttpGet("{carTypeId:guid}", Name = GetCarTypeRoute)]
public async Task<IActionResult> GetCarTypeByIdAsync(Guid carTypeId, CancellationToken ct) { /* ... */ }

[HttpPost]
public async Task<IActionResult> AddCarTypeAsync(ApiVersion apiVersion, CarTypeCreateRequest request, CancellationToken ct)
{
    var carType = await _carTypeService.AddAsync(request.ToDto(), ct);
    return CreatedAtRoute(
        GetCarTypeRoute,
        new { version = apiVersion.ToString(), carTypeId = carType.Id },
        carType.ToResponse());
}
```

Leaving `version` out works because the POST and the GET share the `api/v{version:apiVersion}` prefix. The link generator reuses the current request's `version` as an *ambient value*, and ambient values are strings taken from the URL. A request to `/api/v1.0/car-types` then produced `/api/v1.0/...` and a request to `/api/v1/car-types` produced `/api/v1/...`, so the format of the incoming URL is kept. Passing the version explicitly is safer when the target lives under a different route prefix.

Two more things the table shows. First, link generation does not check that the version exists: `"2.0"` produced a `Location` for a version the controller does not serve, and a client following it would get a 400. Second, `"1.0"` and `apiVersion.ToString()` give different URLs (`v1.0` vs `v1`). Both resolve to the same action, but pick one so your `Location` headers are consistent.

## Find the exact reason with the routing debug log

The exception message is generic, but `DefaultLinkGenerator` logs why it failed at `Debug` level. Turn on that one category while you debug:

```json
// appsettings.Development.json, ASP.NET Core 11.0.0
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.AspNetCore.Routing": "Debug"
    }
  }
}
```

These are the lines the repro produced, one per cause (shortened slightly):

```text
DefaultLinkGenerator[101] No endpoints found for address (id=[1],action=[GetByIdAsync],controller=[Items])

DefaultLinkGenerator[103] Failed to process the template api/items/{id:int} for ItemsController.GetByIdAsync.
  A required route value is missing, or has a different value from the required default values.
  Supplied ambient values { "action": "A5", "controller": "Items" } and
  { "action": "GetById", "controller": "Items", "itemId": "1" } ...

DefaultLinkGenerator[107] Failed to process the template api/items/{id:int} for ItemsController.GetByIdAsync.
  The constraint Microsoft.AspNetCore.Routing.Constraints.IntRouteConstraint for parameter id failed
  with values { ..., "id": "f91fe013-9e85-4ef3-8ca5-68cf89e112e2" }

DefaultLinkGenerator[107] Failed to process the template api/v{version:apiVersion}/car-types/{carTypeId}
  for CarTypesController.GetCarTypeByIdAsync. The constraint Asp.Versioning.Routing.ApiVersionRouteConstraint
  for parameter version failed with values { ..., "version": "1" }
```

Event `101` means the action name or controller name is wrong (the suffix case). `103` means a route value is missing or has the wrong name. `107` names the constraint that failed. Be careful with the last line: the log converts the values to strings for display, so it shows `"version": "1"`, which looks valid. The object the constraint actually received was an `ApiVersion`, not that string.

## Gotchas and lookalikes

- **A try/catch around `CreatedAtAction` never fires.** In the repro, catching `InvalidOperationException` inside the action did nothing, because the exception is thrown later, in `OnFormatting`, during result execution. Handle it in middleware or an exception filter instead; see [the global exception filter guide](/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/). Better yet, fix the call, since this is a bug and not a runtime condition.
- **A missing `{id}` in the target template does not throw.** If the GET action has no `{id}` segment, `CreatedAtAction` puts the extra value in the query string (`/api/orders?id=1`). The response is a `201` with a `Location` that points somewhere unexpected.
- **`controllerName` takes the short name.** `"Orders"` works, `"OrdersController"` does not. `nameof(OrdersController)` gives the long form, so trim it or use `CreatedAtRoute`.
- **Minimal APIs have the same error and no suffix trimming.** `TypedResults.CreatedAtRoute(value, "GetMinimalItem", new { id = 1 })` worked. A misspelled route name or a wrong value name both threw `No route matches the supplied values.` The route name comes from `.WithName(...)` on the GET endpoint. If you are deciding between the two styles, [minimal APIs vs controllers in ASP.NET Core 11](/2026/05/minimal-apis-vs-controllers-in-aspnetcore-11/) compares them in detail.
- **`Headers are read-only, response has already started`** is a different error that shows up near this one when a filter writes the response before the result runs. It has [its own fix](/2026/07/fix-headers-are-read-only-response-has-already-started-in-aspnetcore/).

## Related

- [API versioning with OpenAPI in .NET 10](/2026/04/api-versioning-openapi-dotnet-10/) covers the Asp.Versioning setup that the versioned variant above relies on.
- [Minimal APIs vs controllers in ASP.NET Core 11](/2026/05/minimal-apis-vs-controllers-in-aspnetcore-11/) explains when `TypedResults.CreatedAtRoute` is the simpler choice.
- [Organizing minimal API endpoints with MapGroup](/2026/06/how-to-organize-minimal-api-endpoints-with-mapgroup-in-aspnetcore-11/) shows the route prefixes that ambient values come from.
- [Adding a global exception filter in ASP.NET Core 11](/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/) is the place to catch result-execution exceptions like this one.

## Sources

- [Breaking change: Async suffix trimmed from controller action names](https://learn.microsoft.com/en-us/dotnet/core/compatibility/aspnetcore#mvc-async-suffix-trimmed-from-controller-action-names) (ASP.NET Core 3.0) and the original issue [dotnet/aspnetcore#4849](https://github.com/dotnet/aspnetcore/issues/4849).
- [`MvcOptions.SuppressAsyncSuffixInActionNames`](https://learn.microsoft.com/en-us/dotnet/api/microsoft.aspnetcore.mvc.mvcoptions.suppressasyncsuffixinactionnames) API docs.
- [`CreatedAtActionResult.cs` at v11.0.0](https://github.com/dotnet/aspnetcore/blob/v11.0.0/src/Mvc/Mvc.Core/src/CreatedAtActionResult.cs), where the exception is thrown.
- [`ApiVersionRouteConstraint.cs` at v10.2.0](https://github.com/dotnet/aspnet-api-versioning/blob/v10.2.0/src/AspNetCore/WebApi/src/Asp.Versioning.Http/Routing/ApiVersionRouteConstraint.cs) in dotnet/aspnet-api-versioning.
- [Routing to controller actions in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/mvc/controllers/routing) and [Routing fundamentals](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/routing), for route names and ambient values.
- The Stack Overflow question [CreatedAtAction throws "No route matches the supplied values"](https://stackoverflow.com/questions/79956559).
