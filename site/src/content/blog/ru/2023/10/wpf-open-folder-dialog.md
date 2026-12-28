---
title: "WPF Open / Select Folder Dialog (OpenFolderDialog в .NET 8)"
description: "Используйте новый `OpenFolderDialog` из .NET 8 в WPF, чтобы пользователи могли открывать и выбирать одну или несколько папок. Заменяет старый костыль с FolderBrowserDialog из WinForms."
pubDate: 2023-10-09
updatedDate: 2026-12-28
tags:
  - "dotnet"
  - "dotnet-8"
  - "wpf"
lang: "ru"
translationOf: "2023/10/wpf-open-folder-dialog"
translatedBy: "claude"
translationDate: 2026-05-01
---
.NET 8 добавляет в Windows Presentation Foundation (WPF) новый `OpenFolderDialog`. Это позволяет пользователям приложения просматривать и выбирать одну или несколько папок.

В начале файла `.xaml.cs` добавьте `using Microsoft.Win32;` для `OpenFolderDialog` и `using System;` для `Environment`. Вставьте этот код в обработчик события `Click` кнопки WPF.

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

Если пользователь нажмёт кнопку **Отмена**, обработчик завершится, не считывая выбранные пути. При подтверждении выбора `ShowDialog()` вернёт `true`, и в окне сообщения появятся пути к выбранным папкам, по одному в каждой строке.

Диалог открытия папки использует для навигации и выбора папок Проводник Windows, как и `OpenFileDialog`. Поэтому в зависимости от ОС диалог будет выглядеть по-разному. В Windows 11 он будет выглядеть примерно так:

[![WPF open folder dialog on Windows 11.](/wp-content/uploads/2023/10/image-1.png)](/wp-content/uploads/2023/10/image-1.png)

Чтобы можно было выбрать только одну папку, оставьте для `Multiselect` значение по умолчанию (`false`). Свойство `FolderName` вернёт полный путь, а `SafeFolderName` — только имя папки.

```text
dialog.FolderName -> "C:\Demo\Fiddler2"
dialog.SafeFolderName -> "Fiddler2"
```

При `Multiselect = true` можно выбрать несколько папок, но `FolderName` вернёт только первый путь. Все пути вернёт свойство [`FolderNames`](https://github.com/dotnet/wpf/blob/v8.0.0/src/Microsoft.DotNet.Wpf/src/PresentationFramework/Microsoft/Win32/OpenFolderDialog.cs#L152-L192), а имена папок без пути — `SafeFolderNames`.

```text
dialog.FolderNames -> [ "C:\Demo\Fiddler2", "C:\Demo\Graphics" ]
dialog.SafeFolderNames -> [ "Fiddler2", "Graphics" ]
```
