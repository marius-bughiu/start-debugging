---
title: "WPF Open / Select Folder Dialog (OpenFolderDialog de .NET 8)"
description: "Usa el nuevo `OpenFolderDialog` de .NET 8 en WPF para que los usuarios puedan abrir y seleccionar una o varias carpetas. Sustituye al antiguo apaño con FolderBrowserDialog de WinForms."
pubDate: 2023-10-09
updatedDate: 2026-12-28
tags:
  - "dotnet"
  - "dotnet-8"
  - "wpf"
lang: "es"
translationOf: "2023/10/wpf-open-folder-dialog"
translatedBy: "claude"
translationDate: 2026-05-01
---
.NET 8 incorpora un nuevo `OpenFolderDialog` a Windows Presentation Foundation (WPF). Esto permite a los usuarios de la aplicación examinar y seleccionar una o varias carpetas.

Añade `using Microsoft.Win32;` para `OpenFolderDialog` y `using System;` para `Environment` al principio del archivo `.xaml.cs`. Pega este código en el controlador del evento `Click` de un botón de WPF.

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

Si el usuario pulsa **Cancelar**, el controlador termina sin leer la selección. Si pulsa **Seleccionar carpeta**, `ShowDialog()` devuelve `true` y el cuadro de mensaje muestra una ruta por línea.

El cuadro de diálogo de apertura de carpeta usa el Explorador de Windows para navegar y seleccionar las carpetas, igual que `OpenFileDialog`. Como resultado, el diálogo se verá diferente según tu sistema operativo. En Windows 11 tendrá un aspecto similar a este:

[![WPF open folder dialog on Windows 11.](/wp-content/uploads/2023/10/image-1.png)](/wp-content/uploads/2023/10/image-1.png)

Para que el usuario solo pueda elegir una carpeta, deja `Multiselect` en `false`, su valor predeterminado. `FolderName` devuelve la ruta completa y `SafeFolderName`, solo el nombre de la carpeta.

```text
dialog.FolderName -> "C:\Demo\Fiddler2"
dialog.SafeFolderName -> "Fiddler2"
```

Con `Multiselect = true`, el usuario puede seleccionar varias carpetas. Aun así, `FolderName` solo devuelve la primera ruta. Usa [`FolderNames`](https://github.com/dotnet/wpf/blob/v8.0.0/src/Microsoft.DotNet.Wpf/src/PresentationFramework/Microsoft/Win32/OpenFolderDialog.cs#L152-L192) para obtener todas las rutas y `SafeFolderNames` si solo necesitas los nombres.

```text
dialog.FolderNames -> [ "C:\Demo\Fiddler2", "C:\Demo\Graphics" ]
dialog.SafeFolderNames -> [ "Fiddler2", "Graphics" ]
```
