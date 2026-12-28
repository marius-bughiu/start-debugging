---
title: "WPF Open / Select Folder Dialog (.NET 8 OpenFolderDialog)"
description: "Use the new .NET 8 `OpenFolderDialog` in WPF to let users open and select one or multiple folders. Replaces the old WinForms FolderBrowserDialog hack."
pubDate: 2023-10-09
updatedDate: 2026-12-28
tags:
  - "dotnet"
  - "dotnet-8"
  - "wpf"
---
.NET 8 introduces a new `OpenFolderDialog` to Windows Presentation Foundation (WPF). This enables application users to browse and select one or multiple folders.

Add `using Microsoft.Win32;` for `OpenFolderDialog` and `using System;` for `Environment` at the top of your code-behind file. Paste this code into a WPF button’s `Click` handler.

```cs
var dialog = new OpenFolderDialog()
{
    Title = "Foo",
    InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Personal),
    Multiselect = true
};

if (dialog.ShowDialog() != true)
{
    return;
}

string[] paths = dialog.FolderNames;
System.Windows.MessageBox.Show(string.Join(Environment.NewLine, paths));
```

If the user clicks **Cancel**, the handler returns without reading the selection. When the user clicks **Select Folder**, `ShowDialog()` returns `true` and the message box shows one path per line.

When different features in your app use separate folder pickers, [give each dialog a stable ClientGuid](/2023/10/wpf-individual-dialog-states-using-clientguid/) to keep their remembered folders and window state independent.

The open folder dialog uses Windows Explorer for browsing and selecting the folders, just like the `OpenFileDialog`. As a result, the dialog will look different depending on your OS. On Windows 11, it will look similar to this:

[![WPF open folder dialog on Windows 11.](/wp-content/uploads/2023/10/image-1.png)](/wp-content/uploads/2023/10/image-1.png)

To let the user pick just one folder, set `Multiselect` to `false` (the default). `FolderName` gives you the full path and `SafeFolderName` gives you just the folder name.

```text
dialog.FolderName -> "C:\Demo\Fiddler2"
dialog.SafeFolderName -> "Fiddler2"
```

Set `Multiselect` to `true` to let the user select several folders. `FolderName` still returns only the first path. Use [`FolderNames`](https://github.com/dotnet/wpf/blob/v8.0.0/src/Microsoft.DotNet.Wpf/src/PresentationFramework/Microsoft/Win32/OpenFolderDialog.cs#L152-L192) for all the paths and `SafeFolderNames` for the names alone.

```text
dialog.FolderNames -> [ "C:\Demo\Fiddler2", "C:\Demo\Graphics" ]
dialog.SafeFolderNames -> [ "Fiddler2", "Graphics" ]
```
