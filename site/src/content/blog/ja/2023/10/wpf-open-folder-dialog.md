---
title: "WPF Open / Select Folder Dialog (.NET 8 の OpenFolderDialog)"
description: ".NET 8 で WPF に追加された新しい `OpenFolderDialog` を使って、ユーザーにフォルダーを 1 つまたは複数選択してもらう方法を解説します。WinForms の FolderBrowserDialog を流用していた従来の方法に取って代わるものです。"
pubDate: 2023-10-09
updatedDate: 2026-12-28
tags:
  - "dotnet"
  - "dotnet-8"
  - "wpf"
lang: "ja"
translationOf: "2023/10/wpf-open-folder-dialog"
translatedBy: "claude"
translationDate: 2026-05-01
---
.NET 8 では、Windows Presentation Foundation (WPF) に新しい `OpenFolderDialog` が追加されます。これにより、アプリケーションのユーザーがフォルダーを参照し、1 つまたは複数を選択できるようになります。

コードビハインド（`.xaml.cs`）の先頭に、`OpenFolderDialog` 用の `using Microsoft.Win32;` と `Environment` 用の `using System;` を追加します。次のコードを WPF ボタンの `Click` イベントハンドラーに貼り付けてください。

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

**キャンセル** をクリックすると、選択結果を読み取らずに処理を終了します。選択を確定すると、`ShowDialog()` が `true` を返し、メッセージボックスにパスが 1 行に 1 つずつ表示されます。

Open folder ダイアログは、`OpenFileDialog` と同様に、フォルダーの参照と選択に Windows Explorer を使います。そのため、OS によって見た目が異なります。Windows 11 では、次のような感じになります。

[![WPF open folder dialog on Windows 11.](/wp-content/uploads/2023/10/image-1.png)](/wp-content/uploads/2023/10/image-1.png)

選択できるフォルダーを 1 つに絞るには、`Multiselect` を既定値の `false` のままにします。`FolderName` でフルパスを、`SafeFolderName` でフォルダー名だけを取得できます。

```text
dialog.FolderName -> "C:\Demo\Fiddler2"
dialog.SafeFolderName -> "Fiddler2"
```

`Multiselect = true` にすると複数のフォルダーを選択できますが、`FolderName` で取得できるのは最初のパスだけです。選択したすべてのフォルダーのパスを取得するには [`FolderNames`](https://github.com/dotnet/wpf/blob/v8.0.0/src/Microsoft.DotNet.Wpf/src/PresentationFramework/Microsoft/Win32/OpenFolderDialog.cs#L152-L192) を、フォルダー名だけを取得するには `SafeFolderNames` を使います。

```text
dialog.FolderNames -> [ "C:\Demo\Fiddler2", "C:\Demo\Graphics" ]
dialog.SafeFolderNames -> [ "Fiddler2", "Graphics" ]
```
