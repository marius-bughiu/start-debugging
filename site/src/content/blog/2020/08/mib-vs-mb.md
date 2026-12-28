---
title: "What is the difference between a megabyte (MB) and a mebibyte (MiB)?"
description: "1 MB is 1,000,000 bytes. 1 MiB is 1,048,576 bytes. Convert either way, check a 10 MB upload limit and count UTF-8 bytes in C#."
pubDate: 2020-08-07
updatedDate: 2026-12-28
tags:
  - "technology"
---
**1 MB (megabyte) is 1,000,000 bytes. 1 MiB (mebibyte) is 1,048,576 bytes.** That makes 1 MiB larger than 1 MB by 48,576 bytes, or about 4.86%.

The [megabyte](/2023/08/what-does-megabyte-mean/) uses the decimal prefix *mega* (10⁶). The binary prefix *mebi* means 2²⁰. The same [distinction between decimal and binary prefixes](https://physics.nist.gov/cuu/Units/binary.html) applies to kilobytes (kB) and kibibytes (KiB).

| Decimal | Binary |
| --- | --- |
| 1 kB = 1,000 B | 1 KiB = 1,024 B |
| 1 MB = 1,000 kB | 1 MiB = 1,024 KiB |

The capital **B** stands for byte. One byte is eight bits, so 1 MB is 8 megabits (8 Mbit).

## Converting MB to MiB and back

**1 MiB = 1.048576 MB** exactly. Going the other way, **1 MB ≈ 0.953674 MiB**.
- **MB to MiB** – Divide by 1.048576. For example, 10 MB = 10,000,000 bytes. Divide by 1,048,576 to get about **9.54 MiB**.
- **MiB to MB** – Multiply by 1.048576. A 10 MiB file contains 10 × 1,048,576 = 10,485,760 bytes, exactly **10.48576 MB**.

Suppose an upload form accepts files up to **10 MB (10,000,000 bytes)**. The 10 MiB file exceeds the limit by **485,760 bytes**. Compare the exact byte counts before rounding for display. Even a file of 10,000,001 bytes displays as 10.00 MB to two decimal places.

## Counting 1,000 and 1,024 bytes in C#

Use this as the contents of `Program.cs` in a new .NET console project and run `dotnet run`. [GetByteCount](https://learn.microsoft.com/en-us/dotnet/api/system.text.encoding.getbytecount?view=net-10.0) counts the bytes needed to encode each string in memory. The example writes only to the console.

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

In UTF-8 each ASCII `A` takes one byte. Repeating it 1,000 times gives you exactly 1 kB. It takes 1,024 repetitions to reach 1 KiB. Each `é` (U+00E9) takes two bytes, so 1,000 of them take 2,000 bytes. In .NET, `string.Length` counts UTF-16 code units. It returns 1,000 for both the first and the last string.

The strings contain no line break or byte order mark (BOM). If an editor adds a final LF, that adds one byte in UTF-8. CRLF adds two and a UTF-8 BOM adds three.

## Why does the screenshot say 1.00 KB?

![Windows file properties showing Size of 1.00 KB (1,024 bytes) and Size on disk of 4.00 KB (4,096 bytes)](/wp-content/uploads/2020/08/image-2.png)

In this Windows dialog, **Size** gives the logical file length. The label `1.00 KB` here represents 1,024 bytes, exactly 1 KiB or 1.024 kB. When a tool uses an ambiguous label, check the byte count in parentheses.

**Size on disk** shows 4,096 bytes (4 KiB) allocated to this file. A file system can allocate space in whole blocks. The extra space adds nothing to the contents you upload.
