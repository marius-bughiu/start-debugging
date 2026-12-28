---
title: "WPF Open / Select Folder Dialog (OpenFolderDialog in .NET 8)"
description: "Lassen Sie Anwender mit dem neuen `OpenFolderDialog` aus .NET 8 in WPF Ordner durchsuchen und einzeln oder mehrfach auswählen. Ersetzt den alten Umweg über den FolderBrowserDialog aus WinForms."
pubDate: 2023-10-09
updatedDate: 2026-12-28
tags:
  - "dotnet"
  - "dotnet-8"
  - "wpf"
lang: "de"
translationOf: "2023/10/wpf-open-folder-dialog"
translatedBy: "claude"
translationDate: 2026-05-01
---
.NET 8 bringt einen neuen `OpenFolderDialog` in Windows Presentation Foundation (WPF). Damit können Anwender einer Anwendung Ordner durchsuchen und einen oder mehrere auswählen.

Fügen Sie am Anfang der Code-Behind-Datei (`.xaml.cs`) `using Microsoft.Win32;` für `OpenFolderDialog` und `using System;` für `Environment` ein. Kopieren Sie den folgenden Code in den `Click`-Handler einer WPF-Schaltfläche.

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

Klickt der Benutzer auf **Abbrechen**, endet der Ereignishandler, ohne die Auswahl auszulesen. Bei einem Klick auf **Ordner auswählen** gibt `ShowDialog()` den Wert `true` zurück. Das Meldungsfenster zeigt jeden Pfad in einer eigenen Zeile an.

Der Open-Folder-Dialog nutzt für das Browsen und Auswählen der Ordner den Windows Explorer, genau wie der `OpenFileDialog`. Deshalb sieht der Dialog je nach Betriebssystem unterschiedlich aus. Unter Windows 11 sieht er etwa so aus:

[![WPF open folder dialog on Windows 11.](/wp-content/uploads/2023/10/image-1.png)](/wp-content/uploads/2023/10/image-1.png)

Soll nur ein Ordner auswählbar sein, belassen Sie `Multiselect` beim Standardwert `false`. `FolderName` liefert den vollständigen Pfad und `SafeFolderName` nur den Ordnernamen.

```text
dialog.FolderName -> "C:\Demo\Fiddler2"
dialog.SafeFolderName -> "Fiddler2"
```

Mit `Multiselect = true` lassen Sie die Auswahl mehrerer Ordner zu. Trotzdem liefert `FolderName` nur den ersten Pfad. Mit [`FolderNames`](https://github.com/dotnet/wpf/blob/v8.0.0/src/Microsoft.DotNet.Wpf/src/PresentationFramework/Microsoft/Win32/OpenFolderDialog.cs#L152-L192) erhalten Sie alle Pfade, mit `SafeFolderNames` nur die Ordnernamen.

```text
dialog.FolderNames -> [ "C:\Demo\Fiddler2", "C:\Demo\Graphics" ]
dialog.SafeFolderNames -> [ "Fiddler2", "Graphics" ]
```
