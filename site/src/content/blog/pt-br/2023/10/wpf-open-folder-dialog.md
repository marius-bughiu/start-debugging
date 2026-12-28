---
title: "WPF Open / Select Folder Dialog (OpenFolderDialog do .NET 8)"
description: "Use o novo `OpenFolderDialog` do .NET 8 no WPF para deixar os usuários abrirem e selecionarem uma ou várias pastas. Substitui o antigo workaround com FolderBrowserDialog do WinForms."
pubDate: 2023-10-09
updatedDate: 2026-12-28
tags:
  - "dotnet"
  - "dotnet-8"
  - "wpf"
lang: "pt-br"
translationOf: "2023/10/wpf-open-folder-dialog"
translatedBy: "claude"
translationDate: 2026-05-01
---
O .NET 8 traz um novo `OpenFolderDialog` para o Windows Presentation Foundation (WPF). Com isso, os usuários da aplicação podem navegar e selecionar uma ou várias pastas.

No início do arquivo `.xaml.cs`, adicione `using Microsoft.Win32;` para usar `OpenFolderDialog` e `using System;` para usar `Environment`. Cole este código no manipulador do evento `Click` de um botão do WPF.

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

Se o usuário clicar em **Cancelar**, o manipulador termina sem ler a seleção. Quando o usuário confirma a seleção, `ShowDialog()` retorna `true` e a caixa de mensagem exibe um caminho por linha.

O dialog de abrir pasta usa o Windows Explorer para navegar e selecionar as pastas, assim como o `OpenFileDialog`. Por isso, o dialog tem uma aparência diferente dependendo do seu sistema operacional. No Windows 11, fica parecido com isto:

[![WPF open folder dialog on Windows 11.](/wp-content/uploads/2023/10/image-1.png)](/wp-content/uploads/2023/10/image-1.png)

Para permitir a seleção de uma única pasta, deixe `Multiselect` com o valor padrão, `false`. `FolderName` retorna o caminho completo e `SafeFolderName` retorna apenas o nome da pasta.

```text
dialog.FolderName -> "C:\Demo\Fiddler2"
dialog.SafeFolderName -> "Fiddler2"
```

Com `Multiselect = true`, o usuário pode selecionar várias pastas. Mesmo assim, `FolderName` só retorna o primeiro caminho. Use [`FolderNames`](https://github.com/dotnet/wpf/blob/v8.0.0/src/Microsoft.DotNet.Wpf/src/PresentationFramework/Microsoft/Win32/OpenFolderDialog.cs#L152-L192) para obter todos os caminhos e `SafeFolderNames` se precisar apenas dos nomes.

```text
dialog.FolderNames -> [ "C:\Demo\Fiddler2", "C:\Demo\Graphics" ]
dialog.SafeFolderNames -> [ "Fiddler2", "Graphics" ]
```
