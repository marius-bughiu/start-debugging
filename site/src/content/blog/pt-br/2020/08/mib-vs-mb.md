---
title: "Qual é a diferença entre um megabyte (MB) e um mebibyte (MiB)?"
description: "1 MB equivale a 1.000.000 bytes e 1 MiB a 1.048.576 bytes. Converta nos dois sentidos, confira um limite de 10 MB e conte os bytes em UTF-8 com C#."
pubDate: 2020-08-07
updatedDate: 2023-10-28
tags:
  - "technology"
lang: "pt-br"
translationOf: "2020/08/mib-vs-mb"
translatedBy: "claude"
translationDate: 2026-05-01
---
**1 MB (megabyte) equivale a 1.000.000 bytes e 1 MiB (mebibyte) a 1.048.576 bytes.** Em 1 MiB cabem 48.576 bytes a mais do que em 1 MB, uma diferença de cerca de 4,86%.

O [megabyte](/pt-br/2023/08/what-does-megabyte-mean/) usa o prefixo decimal *mega* (10⁶). O prefixo binário *mebi* significa 2²⁰. A mesma [distinção entre prefixos decimais e binários](https://physics.nist.gov/cuu/Units/binary.html) vale para o quilobyte (kB) e o kibibyte (KiB).

| Decimal | Binário |
| --- | --- |
| 1 kB = 1.000 B | 1 KiB = 1.024 B |
| 1 MB = 1.000 kB | 1 MiB = 1.024 KiB |

O **B** maiúsculo indica bytes. Cada byte tem oito bits, então 1 MB equivale a 8 megabits (8 Mbit).

## Como converter de MB para MiB e de MiB para MB

**1 MiB = 1,048576 MB** exatamente. No sentido inverso, **1 MB ≈ 0,953674 MiB**.

- **De MB para MiB** – Divida por 1,048576. Por exemplo, 10 MB = 10.000.000 bytes. Divida essa quantidade de bytes por 1.048.576 para obter cerca de **9,54 MiB**.
- **De MiB para MB** – Multiplique por 1,048576. Um arquivo de 10 MiB contém 10 × 1.048.576 = 10.485.760 bytes, exatamente **10,48576 MB**.

Imagine que um formulário aceite arquivos de até **10 MB (10.000.000 bytes)**. O arquivo de 10 MiB ultrapassa o limite em **485.760 bytes**. Compare os valores exatos em bytes antes de arredondar para exibição. Com duas casas decimais, até um arquivo de 10.000.001 bytes aparece como 10,00 MB.

## Como contar 1.000 e 1.024 bytes em C#

Use este código como conteúdo de `Program.cs` em um novo projeto de console do .NET e execute `dotnet run`. [GetByteCount](https://learn.microsoft.com/en-us/dotnet/api/system.text.encoding.getbytecount?view=net-10.0) calcula em memória quantos bytes são necessários para codificar cada string. O exemplo só escreve no console.

```csharp
using System;
using System.Text;

void Show(char c, int n)
{
    string s = new(c, n);
    int size = Encoding.UTF8
        .GetByteCount(s);
    Console.WriteLine(size);
}

Show('A', 1000); // 1000
Show('A', 1024); // 1024
Show('é', 1000); // 2000
```

Em UTF-8, cada letra `A` do conjunto ASCII ocupa um byte. Com 1.000 repetições você obtém 1 kB e com 1.024, 1 KiB. Cada `é` (U+00E9) ocupa dois bytes, então 1.000 repetições ocupam 2.000 bytes. No .NET, `string.Length` conta unidades de código UTF-16 e retorna 1.000 tanto para a primeira string quanto para a última.

As strings não contêm quebra de linha nem marca de ordem de bytes (BOM). Se o editor inserir uma quebra de linha no fim do arquivo, em UTF-8 ela acrescenta um byte para LF ou dois para CRLF. A BOM do UTF-8 acrescenta três bytes.

## Por que a captura de tela mostra 1.00 KB?

![Propriedades do arquivo no Windows com 1.00 KB (1.024 bytes) em Size e 4.00 KB (4.096 bytes) em Size on disk](/wp-content/uploads/2020/08/image-2.png)

Nesta janela do Windows, **Size** indica o tamanho lógico do arquivo. Aqui, `1.00 KB` representa 1.024 bytes, exatamente 1 KiB ou 1,024 kB. Se a unidade exibida por uma ferramenta deixar dúvida, confira a quantidade de bytes entre parênteses.

**Size on disk** mostra os 4.096 bytes (4 KiB) alocados para esse arquivo. O sistema de arquivos pode reservar blocos inteiros. O espaço que sobra não faz parte do conteúdo enviado.
