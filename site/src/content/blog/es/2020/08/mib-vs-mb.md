---
title: "¿Cuál es la diferencia entre un megabyte (MB) y un mebibyte (MiB)?"
description: "1 MB equivale a 1 000 000 bytes y 1 MiB a 1 048 576 bytes. Convierte entre ambas unidades, comprueba un límite de 10 MB y cuenta los bytes en UTF-8 con C#."
pubDate: 2020-08-07
updatedDate: 2026-12-28
tags:
  - "technology"
lang: "es"
translationOf: "2020/08/mib-vs-mb"
translatedBy: "claude"
translationDate: 2026-05-01
---
**1 MB (megabyte) equivale a 1 000 000 bytes y 1 MiB (mebibyte) a 1 048 576 bytes.** En 1 MiB caben 48 576 bytes más que en 1 MB, un 4,86 % más aproximadamente.

El [megabyte](/es/2023/08/what-does-megabyte-mean/) lleva el prefijo decimal *mega* (10⁶). El prefijo binario *mebi* significa 2²⁰. La misma [distinción entre prefijos decimales y binarios](https://physics.nist.gov/cuu/Units/binary.html) se aplica al kilobyte (kB) y al kibibyte (KiB).

| Decimal | Binario |
| --- | --- |
| 1 kB = 1000 B | 1 KiB = 1024 B |
| 1 MB = 1000 kB | 1 MiB = 1024 KiB |

La **B** mayúscula indica bytes. Un byte tiene ocho bits, así que 1 MB equivale a 8 megabits (8 Mbit).

## Cómo convertir de MB a MiB y de MiB a MB

**1 MiB = 1,048576 MB** exactamente. En sentido inverso, **1 MB ≈ 0,953674 MiB**.

- **De MB a MiB** – Divide entre 1,048576. Por ejemplo, 10 MB = 10 000 000 bytes. Al dividir esa cantidad de bytes entre 1 048 576 obtienes unos **9,54 MiB**.
- **De MiB a MB** – Multiplica por 1,048576. Un archivo de 10 MiB contiene 10 × 1 048 576 = 10 485 760 bytes, exactamente **10,48576 MB**.

Supongamos que un formulario permite subir archivos de hasta **10 MB (10 000 000 bytes)**. El archivo de 10 MiB supera el límite en **485 760 bytes**. Compara los bytes exactos antes de redondear para mostrar el tamaño. Con dos decimales, incluso un archivo de 10 000 001 bytes aparece como 10,00 MB.

## Cómo contar 1000 y 1024 bytes en C#

Usa este código como contenido de `Program.cs` en un proyecto de consola de .NET nuevo y ejecuta `dotnet run`. [GetByteCount](https://learn.microsoft.com/en-us/dotnet/api/system.text.encoding.getbytecount?view=net-10.0) calcula en memoria cuántos bytes se necesitan para codificar cada cadena. El ejemplo solo escribe en la consola.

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

En UTF-8, cada `A` del conjunto ASCII ocupa un byte. Con 1000 repeticiones obtienes 1 kB y con 1024, 1 KiB. Cada `é` (U+00E9) ocupa dos bytes, así que 1000 repeticiones ocupan 2000 bytes. En .NET, `string.Length` cuenta unidades de código UTF-16 y devuelve 1000 tanto para la primera cadena como para la última.

Las cadenas no incluyen saltos de línea ni marca de orden de bytes (BOM). Si el editor añade un salto de línea al final, en UTF-8 se suma un byte para LF o dos para CRLF. Una BOM de UTF-8 añade tres bytes.

## ¿Por qué aparece 1.00 KB en la captura?

![Propiedades del archivo en Windows con 1.00 KB (1024 bytes) en Size y 4.00 KB (4096 bytes) en Size on disk](/wp-content/uploads/2020/08/image-2.png)

En esta ventana de Windows, **Size** indica el tamaño lógico del archivo. Aquí `1.00 KB` representa 1024 bytes, exactamente 1 KiB o 1,024 kB. Si la etiqueta de una herramienta resulta ambigua, consulta el número de bytes entre paréntesis.

**Size on disk** muestra los 4096 bytes (4 KiB) asignados a este archivo. El sistema de archivos puede reservar bloques enteros. El espacio sobrante no forma parte del contenido que subes.
