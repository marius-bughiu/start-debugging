---
title: "MudBlazor 9.17: DataGrid Select All No Longer Ticks Rows From an Outdated Request"
description: "MudBlazor 9.17.0 fixes MudDataGrid select all picking off-screen rows with VirtualizeServerData, and the first click being lost with a bound SelectedItem. The second fix can break your workaround."
pubDate: 2026-12-26
tags:
  - "blazor"
  - "mudblazor"
  - "aspnet-core"
  - "dotnet"
---

[MudBlazor 9.17.0](https://github.com/MudBlazor/MudBlazor/releases/tag/v9.17.0), released on December 22, 2026, is mostly a bug fix release, but two of the `MudDataGrid` fixes decide which rows your code acts on. If you have a "Delete selected" button over a virtualized grid, read the first one. If you bind `SelectedItem` with multi-selection, read the second before upgrading.

## The screen was right, the selection was not

When [MudBlazor 9.12 stopped slow ServerData calls from overwriting newer results](/2026/10/mudblazor-9-12-ignores-stale-serverdata-and-autocomplete-results/), the `VirtualizeServerData` path was left out. [PR #14532](https://github.com/MudBlazor/MudBlazor/pull/14532) closes that gap.

Scrolling, searching or the first load can start a request while an older one is still running. If your data source ignored the cancellation token and the older request finished last, the grid displayed the new rows but stored the old ones internally. Select all, `ServerItems`, `GetFilteredItemsCount()`, the footer and row groups all read the stored copy.

A bUnit 2.15.2 check on .NET 11.0.0 reproduces the race. The newer request returns "Apple Pie", then the older one returns three rows, then the header checkbox is ticked:

```text
MudBlazor 9.16.0  select all: [Apple, Apple Cider, Apple Pie] count=3
MudBlazor 9.17.0  select all: [Apple Pie] count=1
```

The grid now numbers each request and stores a result only if nothing newer has been stored already:

```csharp
if (currentRequest > storedRequest)
{
    _serverData = serverData;
    storedRequest = currentRequest;
}
```

Passing the token to your query is still worth doing, because discarding a late result does not give you back the database time:

```csharp
private async Task<GridData<Order>> LoadOrders(
    GridStateVirtualize<Order> state, CancellationToken ct)
{
    var query = Db.Orders.AsNoTracking().OrderBy(o => o.Id);

    return new GridData<Order>
    {
        TotalItems = await query.CountAsync(ct),
        Items = await query.Skip(state.StartIndex).Take(state.Count).ToListAsync(ct)
    };
}
```

## One click now selects the row

[PR #14503](https://github.com/MudBlazor/MudBlazor/pull/14503) fixes a bug present since v8.4.0. With `MultiSelection` and a bound `SelectedItem`, the binding handed the clicked item back to the grid, which toggled it off again. In the same bUnit setup, clicking one row twice gives:

```text
MudBlazor 9.16.0  click 1: []       click 2: [Latte]
MudBlazor 9.17.0  click 1: [Latte]  click 2: []
```

That reversal is the upgrade risk. If your `SelectedItemChanged` handler waits and then calls `SetSelectedItemAsync` to tick the row again, delete the call. The method is a toggle, so on 9.17 it unticks the row.

If you used `SelectedItem` as the "current row" for a details panel, clicked rows now stay ticked, and clicking a ticked row unticks it instead of making it current. The PR recommends `RowClick` for that job:

```razor
<MudDataGrid T="Order" Items="_orders" MultiSelection="true"
             RowClick="@(args => _current = args.Item)">
```

## Two more changes to check

- Grids with in-memory `Items` and an `InitialDirection` now [open sorted](https://github.com/MudBlazor/MudBlazor/pull/14505). Page 1 may hold different rows, a `SortBy` that throws on null fails when the page opens, and a query passed as `Items` runs again because the grid renders twice.
- `PickerOpened` and `PickerClosed` [fire at different times](https://github.com/MudBlazor/MudBlazor/pull/14550) for keyboard users. Escape in an open date picker now raises `PickerClosed` once instead of twice.

```bash
dotnet add package MudBlazor --version 9.17.0
```
