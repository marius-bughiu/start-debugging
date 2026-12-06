---
title: "How to render an interactive Blazor component inside an ASP.NET Core MVC view on .NET 10"
description: "Add AddRazorComponents().AddInteractiveServerComponents(), map the Blazor hub, load blazor.web.js from _Layout.cshtml, and render with <component render-mode=\"ServerPrerendered\">. Why the buttons stay dead without the hub, why an EditForm HTTP post to an MVC action is silently ignored, and the exact errors you hit. Reproduced on .NET 10 SDK 10.0.403."
pubDate: 2026-12-06
template: how-to
tags:
  - "blazor"
  - "aspnet-core"
  - "aspnet-mvc"
  - "dotnet-10"
  - "csharp"
---

To run a Blazor component interactively inside an existing ASP.NET Core MVC view on .NET 10, you need four things: register `AddRazorComponents().AddInteractiveServerComponents()`, map the SignalR hub with `app.MapBlazorHub()` (or `app.MapRazorComponents<App>().AddInteractiveServerRenderMode()`), add `<script src="~/_framework/blazor.web.js"></script>` to `_Layout.cshtml`, and render the component with `<component type="typeof(Counter)" render-mode="ServerPrerendered" />`. Forms inside such a component only work in an interactive render mode, where `EditForm` submits over the circuit. A plain HTTP post from a component rendered by a view goes to the MVC action, and Blazor never binds it. Everything below was reproduced on .NET SDK 10.0.403 with the ASP.NET Core 10.0.14 runtime, starting from `dotnet new mvc`, on macOS arm64, with the interactive parts checked in a real browser.

## Why the component renders but never responds

The Component Tag Helper is happy to render a component even when nothing else is set up. That is the trap. In the first stage of the repro, the MVC template had only the tag helper added to `Views/Home/Index.cshtml`, with no Blazor services, no hub and no script tag. The result:

```text
GET /                                       -> 200
GET /_framework/blazor.web.js               -> 200
GET /_framework/blazor.server.js            -> 200
POST /_blazor/negotiate?negotiateVersion=1  -> 405
```

The page returns 200, the prerendered HTML is there (the button, the count, even the form with its antiforgery token), and the markup contains server component markers such as `<!--Blazor:{"type":"server","prerenderId":"..."}-->`. Prerendering is just HTML generation. What makes the button live is a SignalR circuit at `/_blazor`, and nothing was mapped there.

The script files return 200 even without a script tag because, since .NET 10, the framework adds the Blazor scripts as static web assets whenever the project contains at least one `.razor` file. That is the mechanism behind the Stack Overflow question this post answers: the asker's project set `<EnableDefaultContentItems>false</EnableDefaultContentItems>`, so the `.razor` files were not picked up the normal way, and `/_framework/blazor.server.js` returned 404. You can confirm the rule from the other side. With every `.razor` file removed from the repro project, both `/_framework/blazor.web.js` and `/_framework/blazor.server.js` return 404. Adding `<RequiresAspNetWebAssets>true</RequiresAspNetWebAssets>` to the `.csproj` brings them back to 200. The full story of that switch is in [the fix for blazor.server.js returning 404 after a new SDK](/2026/08/fix-404-not-found-for-blazor-server-js-after-installing-a-new-dotnet-sdk/).

## The setup that works, step by step

Starting from `dotnet new mvc --framework net10.0`:

1. Add the Razor component services in `Program.cs`.
2. Map the Blazor SignalR hub after the controller route.
3. Add an `_Imports.razor` for your components.
4. Load `blazor.web.js` in `Views/Shared/_Layout.cshtml`.
5. Render the component from a view with the Component Tag Helper and an interactive render mode.

Here is the complete `Program.cs` from the working repro:

```csharp
// .NET 10, ASP.NET Core 10.0.14, SDK 10.0.403
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllersWithViews();
builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents();

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Home/Error");
    app.UseHsts();
}

app.UseHttpsRedirection();
app.UseRouting();

app.UseAuthorization();
app.UseAntiforgery();

app.MapStaticAssets();

app.MapControllerRoute(
    name: "default",
    pattern: "{controller=Home}/{action=Index}/{id?}")
    .WithStaticAssets();

// The circuit endpoint at /_blazor. Without this, nothing is interactive.
app.MapBlazorHub();

app.Run();
```

`MapBlazorHub()` is enough when all your components are hosted from MVC views. It does not need an `App.razor` root component, and in the repro it produced a working circuit with `blazor.web.js` and the services from `AddInteractiveServerComponents()`. The alternative is what the Blazor Web App template does:

```csharp
// .NET 10: use this instead of MapBlazorHub() if you also want routable @page components
app.MapRazorComponents<MvcBlazor.Components.App>()
    .AddInteractiveServerRenderMode();
```

`MapRazorComponents<TRootComponent>` needs a root component (an `App.razor` with `<html>`, `<HeadOutlet />` and a `<Routes />` router), because that component becomes the document for every `@page` component it maps. It also maps `/_blazor` for you through `AddInteractiveServerRenderMode()`. Both versions produced the same result for components inside MVC views. Choose `MapRazorComponents` only if you plan to add routable Blazor pages alongside the MVC views. That also matters for forms, as shown further down.

The `_Imports.razor`, placed in a `Components` folder:

```razor
@* .NET 10 *@
@using System.ComponentModel.DataAnnotations
@using Microsoft.AspNetCore.Components.Forms
@using Microsoft.AspNetCore.Components.Routing
@using Microsoft.AspNetCore.Components.Web
@using static Microsoft.AspNetCore.Components.Web.RenderMode
@using MvcBlazor.Components
```

The script goes at the end of `_Layout.cshtml`, after the template's jQuery and Bootstrap tags:

```razor
    <script src="~/lib/jquery/dist/jquery.min.js"></script>
    <script src="~/lib/bootstrap/dist/js/bootstrap.bundle.min.js"></script>
    <script src="~/js/site.js" asp-append-version="true"></script>
    <script src="~/_framework/blazor.web.js"></script>
    @await RenderSectionAsync("Scripts", required: false)
</body>
```

Use `blazor.web.js`, not `blazor.server.js`. Both are served in .NET 10, and the [official MVC integration article](https://learn.microsoft.com/en-us/aspnet/core/blazor/components/integration?view=aspnetcore-10.0) still describes the Blazor Server setup with `AddServerSideBlazor()` and `blazor.server.js`. That still works, but `blazor.web.js` is the script the current templates use. If you ever move components to routable pages or enhanced navigation, you will need it anyway.

Then the component and the view:

```razor
@* Components/Counter.razor, .NET 10 *@
<p>Count: <strong id="count">@count</strong></p>
<button class="btn btn-primary" id="inc" @onclick="() => count++">Click me</button>

@code {
    private int count;
}
```

```razor
@* Views/Home/Index.cshtml, .NET 10 *@
@using MvcBlazor.Components
@{
    ViewData["Title"] = "Home Page";
}
<h1>MVC view hosting Blazor components</h1>
<component type="typeof(Counter)" render-mode="ServerPrerendered" />
```

With this in place the browser console shows `WebSocket connected to ws://localhost:5199/_blazor.`, and clicking the button twice moves the count from 0 to 2.

### Which render-mode values the tag helper takes

The `render-mode` attribute of the [Component Tag Helper](https://learn.microsoft.com/en-us/aspnet/core/mvc/views/tag-helpers/built-in/component-tag-helper?view=aspnetcore-10.0) takes the older `RenderMode` enum, not the `InteractiveServer` names you write in `.razor` files:

- `ServerPrerendered`: HTML now, interactive once the circuit connects. Use this one by default.
- `Server`: only a marker, the content appears when the circuit connects. No flash of non-interactive UI, but nothing is visible until JavaScript runs.
- `Static`: plain HTML, never interactive.
- `WebAssembly` / `WebAssemblyPrerendered`: for components that live in a WebAssembly client project.

Parameters go through `param-` attributes (`param-InitialCount="5"`). They must be JSON serializable, because the tag helper writes them into the marker so the circuit can rebuild the component. `RenderFragment` child content is not supported. If you need it, wrap the composition in another `.razor` component and render that one. For more on how these modes relate to the `@rendermode` names, see [what a Blazor render mode is and which one runs my component](/2026/09/what-is-a-blazor-render-mode-and-which-one-runs-my-component/).

## What breaks when the hub is not mapped

The most common half-done setup registers the services and adds the script but forgets the endpoint mapping. In the repro, that means removing `MapBlazorHub()` (or `MapRazorComponents`). The page still prerenders perfectly. In the browser, the network tab shows:

```text
GET  /_blazor/initializers -> 404 Not Found
```

The console shows a single, unhelpful error:

```text
Uncaught (in promise) SyntaxError: Unexpected end of JSON input
```

Clicking the counter does nothing, and the count stays at 0. There is no server-side exception, because the server never saw a circuit request it could fail on. If you see that JSON parse error on a page with Blazor components from MVC, check the endpoint mapping first.

If the circuit connects and later drops (deploys, idle proxies, sticky-session issues), the symptom changes to the reconnect UI. That case is covered in [fixing "Attempting to reconnect to the server" after a circuit disconnects](/2026/08/fix-attempting-to-reconnect-to-the-server-after-a-blazor-circuit-disconnects/).

## Making an EditForm work inside the MVC view

This is the part that trips people up, because a component rendered from a view looks like it supports Blazor's static SSR form handling, but it does not.

Here is the test component, written the way the .NET 8+ docs teach static forms, with `FormName` and `[SupplyParameterFromForm]`:

```razor
@* Components/Feedback.razor, .NET 10 *@
<EditForm Model="Model" OnValidSubmit="Save" FormName="feedback">
    <DataAnnotationsValidator />
    <InputText id="email" @bind-Value="Model!.Email" class="form-control" />
    <ValidationMessage For="() => Model!.Email" />
    <button type="submit" id="send" class="btn btn-secondary mt-2">Send</button>
</EditForm>
<p id="status">@status</p>

@code {
    [SupplyParameterFromForm]
    private FeedbackModel? Model { get; set; }

    private string status = "not submitted";

    protected override void OnInitialized() => Model ??= new();

    private void Save() => status = $"saved {Model!.Email}";

    public class FeedbackModel
    {
        [Required, EmailAddress]
        public string? Email { get; set; }
    }
}
```

Rendered from `Index.cshtml` with `render-mode="ServerPrerendered"`, the prerendered markup is a real form:

```html
<form method="post" action="/">
<input type="hidden" name="_handler" value="feedback" />
<input type="hidden" name="__RequestVerificationToken" value="CfDJ8..." />
<input id="email" name="Model.Email" class="form-control" />
```

### Interactive: the submit never leaves the page

Once the circuit is connected, `EditForm` intercepts the submit. In the browser repro:

- Clicking Send with an empty field showed `The Email field is required.` and the status stayed `not submitted`.
- After typing `dev@example.com` and clicking Send, the status changed to `saved dev@example.com`. A marker variable set on `window` before the click was still there afterwards, so no navigation or HTTP post happened. The submit ran as a circuit event.

`FormName` and `[SupplyParameterFromForm]` are ignored in this mode. They do no harm, and you can drop them if the component is only ever used interactively.

### HTTP post to the MVC action: silently ignored

Now post the same form the way a browser does before the circuit is up, or with JavaScript disabled. Using `curl` with the cookie and token from a `GET /`:

```bash
# .NET 10 repro: replay the prerendered form as a real HTTP post
curl -s -b jar -X POST http://localhost:5199/ \
  --data-urlencode "_handler=feedback" \
  --data-urlencode "__RequestVerificationToken=$TOKEN" \
  --data-urlencode "Model.Email=dev@example.com"
```

The response is `200`, and the page contains `<p id="status">not submitted`. The post went to `/`, which is `HomeController.Index`. MVC executed the action, the view rendered the component again from scratch, and nothing bound `Model.Email` or called `OnValidSubmit`. There was no error and no log entry. Blazor's form handling (`_handler` dispatch, `[SupplyParameterFromForm]`, antiforgery validation) runs only on endpoints that `MapRazorComponents` creates, and an MVC view is not one of them. The same applies to `render-mode="Static"`: the form renders, posts and is thrown away.

So inside an MVC view you have two honest choices:

- **Keep the component interactive** (`ServerPrerendered` or `Server`) and let `EditForm` handle submit over the circuit. If the user can click before the circuit connects, consider `render-mode="Server"` so there is no clickable form until it is live, or disable the button until `OnAfterRender(firstRender: true)` runs.
- **Use an MVC form for static posts.** Post to a controller action with model binding, `[ValidateAntiForgeryToken]` and the jQuery unobtrusive validation stack. If that validation stack does nothing in a new project, the cause is usually [jQuery 4 with jquery-validation-unobtrusive](/2026/11/fix-jquery-validation-unobtrusive-not-working-with-jquery-4-in-aspnetcore-mvc/).

### The third option: make the form a routable Blazor page

If you really want static SSR form posts handled by Blazor, the form has to live on an endpoint Blazor owns. In the repro, adding `App.razor`/`Routes.razor`, switching to `MapRazorComponents<App>().AddInteractiveServerRenderMode()`, and creating this page:

```razor
@* Components/Pages/FeedbackPage.razor, .NET 10, static SSR *@
@page "/feedback-static"
<h1>Static SSR feedback</h1>
<Feedback />
```

made the same HTTP post work: `POST /feedback-static` returned 200 with `<p id="status">saved dev@example.com`. The page is then rendered by `App.razor`, not by your MVC `_Layout.cshtml`, so you have to rebuild the layout as a Blazor layout. That is often the first step of [moving the whole app to the Blazor Web App model](/2026/06/migrate-a-blazor-server-app-to-blazor-united-in-dotnet-11/).

On that endpoint, the two missing pieces fail loudly instead of silently. A post without the token returns 400 with:

```text
A valid antiforgery token was not provided with the request. Add an antiforgery token, or disable antiforgery validation for this endpoint.
```

A post without `_handler` (an `EditForm` without `FormName`, or a raw `<form>` without `@formname`) returns 400 with:

```text
The POST request does not specify which form is being submitted. To fix this, ensure <form> elements have a @formname attribute with any unique value, or pass a FormName parameter if using <EditForm>.
```

And if you remove `app.UseAntiforgery()` while using `MapRazorComponents`, even a `GET /feedback-static` fails with a 500:

```text
System.InvalidOperationException: Endpoint /feedback-static (/feedback-static) contains anti-forgery metadata, but a middleware was not found that supports anti-forgery.
```

`UseAntiforgery()` must come after `UseRouting()`, `UseAuthentication()` and `UseAuthorization()`, which is where the `Program.cs` above puts it. With `MapBlazorHub()` alone there are no Blazor page endpoints, so that exception cannot occur. Keep the call anyway, because it costs nothing and you will need it the day you add a routable component.

## Gotchas worth knowing before you ship

- **Components cannot use view features.** A view can host a component, but a component cannot render partial views, sections or tag helpers. Rendering server components from a plain `.html` file is also unsupported.
- **Each `<component>` tag is a separate root.** Two tags on one page do not share component state. To share state, put both inside one wrapper component and render that, or use a scoped service (in interactive server rendering, a scoped service lives as long as the circuit).
- **`HttpContext` is only there during prerendering.** Inside the interactive circuit, code that reads `IHttpContextAccessor` gets a stale or null context. Read what you need in the controller and pass it through a `param-` attribute.
- **Custom `.csproj` content rules can hide your `.razor` files.** If you set `EnableDefaultContentItems` to `false` or rewrite `Content` items, make sure `.razor` files and `_Imports.razor` still reach the build. Otherwise the framework stops shipping the Blazor scripts, and you get the 404 from the Stack Overflow question. `<RequiresAspNetWebAssets>true</RequiresAspNetWebAssets>` forces the scripts in, but it does not fix a component that was never compiled.
- **Sticky sessions.** As soon as a view hosts an interactive server component, every page that uses it holds a WebSocket to one server. Behind a load balancer you need session affinity, exactly as for a full Blazor Server app.

## Related

- [What is a Blazor render mode and which one runs my component](/2026/09/what-is-a-blazor-render-mode-and-which-one-runs-my-component/)
- [Fix: 404 Not Found for blazor.server.js after installing a new .NET SDK](/2026/08/fix-404-not-found-for-blazor-server-js-after-installing-a-new-dotnet-sdk/)
- [Fix "Attempting to reconnect to the server" after a Blazor circuit disconnects](/2026/08/fix-attempting-to-reconnect-to-the-server-after-a-blazor-circuit-disconnects/)
- [Fix jquery-validation-unobtrusive not working with jQuery 4 in ASP.NET Core MVC](/2026/11/fix-jquery-validation-unobtrusive-not-working-with-jquery-4-in-aspnetcore-mvc/)
- [Migrate a Blazor Server app to Blazor United in .NET 11](/2026/06/migrate-a-blazor-server-app-to-blazor-united-in-dotnet-11/)

## Sources

- [Integrate ASP.NET Core Razor components with MVC or Razor Pages](https://learn.microsoft.com/en-us/aspnet/core/blazor/components/integration?view=aspnetcore-10.0), Microsoft Learn (ASP.NET Core 10.0)
- [Component Tag Helper in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/mvc/views/tag-helpers/built-in/component-tag-helper?view=aspnetcore-10.0), Microsoft Learn
- [ASP.NET Core Blazor forms overview](https://learn.microsoft.com/en-us/aspnet/core/blazor/forms/?view=aspnetcore-10.0), Microsoft Learn
- [Rendering Blazor Component into ASP.NET Core MVC web app project (.NET 10.0.403)](https://stackoverflow.com/questions/80014512), Stack Overflow, the question and accepted answer that identified `EnableDefaultContentItems` as the cause of the 404
