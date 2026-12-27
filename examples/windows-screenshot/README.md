# Windows desktop screenshot

Use Windows with the .NET 8, 10 or 11 SDK and Windows Desktop Runtime. The `net8.0-windows` build can use the next higher installed major runtime if .NET 8 is missing. The first command checks PNG handling with a synthetic image. Run it on its own to avoid capturing your screen.

```powershell
dotnet run -c Release -- --self-test
```

Only run one of these commands when you want to save a screenshot of the current desktop.

```powershell
dotnet run -c Release
dotnet run -c Release -- C:\Screenshots
```

The self-test round-trips a synthetic bitmap through PNG without capturing the desktop. The other commands capture the current Windows session's virtual-screen bounding rectangle and write a uniquely named PNG to Pictures or the specified output folder.

Displays left or above the primary display can have negative coordinates; `CopyFromScreen` must use `screen.Left` and `screen.Top`. The bounding rectangle can also include unused space between differently arranged displays. This does not capture other users' sessions, secure desktops, or guaranteed protected content.

The project can be cross-built using its `EnableWindowsTargeting` setting, but it requires Windows to run. A cross-build does not verify real display capture, DPI behavior, or a particular multi-monitor arrangement.
