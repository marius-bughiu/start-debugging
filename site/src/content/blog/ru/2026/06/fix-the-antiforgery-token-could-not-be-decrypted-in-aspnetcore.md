---
title: "Решение: The antiforgery token could not be decrypted в ASP.NET Core"
description: "Если ASP.NET Core отклоняет токен antiforgery, проверьте кольцо ключей Data Protection и имя приложения. Сохраните проверку токенов при отправке формы."
pubDate: 2026-06-12
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "dotnet"
  - "dotnet-11"
lang: "ru"
translationOf: "2026/06/fix-the-antiforgery-token-could-not-be-decrypted-in-aspnetcore"
translatedBy: "claude"
translationDate: 2026-06-12
---

ASP.NET Core сообщает `The antiforgery token could not be decrypted`, когда Data Protection не может прочитать токен. Если ошибка появилась после развёртывания, проверьте, доступны ли экземпляру, который обрабатывает POST, ключ и имя приложения, использованные при выдаче токена.

Пример рассчитан на ASP.NET Core 10 и 11.

## Ошибка в контексте

После развёртывания, горизонтального масштабирования или замены контейнера в журнале сервера при обработке POST может появиться такое исключение.

```
Microsoft.AspNetCore.Antiforgery.AntiforgeryValidationException: The antiforgery token could not be decrypted.
 ---> System.Security.Cryptography.CryptographicException: The key {0cf0e637-...} was not found in the key ring.
   at Microsoft.AspNetCore.DataProtection.KeyManagement.KeyRingBasedDataProtector.UnprotectCore(...)
   at Microsoft.AspNetCore.Antiforgery.DefaultAntiforgeryTokenSerializer.Deserialize(String serializedToken)
```

`The key {guid} was not found in the key ring` означает, что этому экземпляру недоступен нужный ключ. `The payload was invalid` может указывать на несовпадение имени приложения или повреждение данных. Не включайте эти сообщения в ответ.

## Почему это происходит

Data Protection шифрует токены antiforgery и проверяет их целостность. Прочитать выданный ранее токен могут помешать несколько изменений.

- **Изменилось хранилище.** Настройки по умолчанию зависят от среды размещения. Сохранённые в постоянном хранилище ключи могут пережить перезапуск. Ключи в памяти теряются при завершении процесса, а файлы в записываемом слое контейнера могут пропасть при его замене.
- **Вы масштабировались горизонтально.** Токен, выданный экземпляром A, попадает на экземпляр B, в кольце которого нет ключа A.
- **Сменилась учётная запись.** У новой учётной записи службы может не быть доступа к хранилищу или к сертификату, защищающему ключи.
- **Изменилось имя приложения.** По умолчанию идентификатор приложения может зависеть от пути к корневому каталогу содержимого. При переносе приложения этот путь может измениться.

[Срок действия ключа по умолчанию](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-management?view=aspnetcore-11.0) составляет 90 дней. Этот срок определяет ротацию ключей. Форма не становится недействительной автоматически через 90 дней. Ключ с истёкшим сроком действия по-прежнему может расшифровать старые токены, если он сохранён, доступен для чтения и не отозван.

## Минимальное воспроизведение

Замените `Program.cs` в проекте, созданном командой `dotnet new web`. В этом локальном примере ключи намеренно хранятся только в памяти, чтобы проверить поведение при перезапуске. Используйте только вымышленные данные.

```csharp
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.DataProtection;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAntiforgery();
// Local demo only. A restart invalidates old forms.
builder.Services.AddDataProtection()
    .UseEphemeralDataProtectionProvider();
var app = builder.Build();

app.MapGet("/", (HttpContext ctx, IAntiforgery af) =>
{
    var tokens = af.GetAndStoreTokens(ctx);
    var name = HtmlEncoder.Default.Encode(tokens.FormFieldName);
    var value = HtmlEncoder.Default.Encode(tokens.RequestToken!);
    return Results.Content($"""
        <form action="/submit" method="post">
          <input type="hidden" name="{name}" value="{value}">
          <label>Message <input name="message" required></label>
          <button type="submit">Submit</button>
        </form>
        """, "text/html");
});

app.MapPost("/submit", async (HttpContext ctx, IAntiforgery af) =>
{
    if (!ctx.Request.HasFormContentType)
        return Results.BadRequest();

    try
    {
        await af.ValidateRequestAsync(ctx);
    }
    catch (AntiforgeryValidationException)
    {
        return Results.BadRequest();
    }

    var form = await ctx.Request.ReadFormAsync();
    if (string.IsNullOrWhiteSpace(form["message"]))
        return Results.BadRequest();

    return Results.Text("OK");
});

app.Run();
```

Выполните `dotnet run --no-launch-profile -- --urls http://127.0.0.1:5000` и откройте `/`. При необходимости `GetAndStoreTokens` устанавливает cookie. Форма содержит токен запроса с HTML-кодированием. Отправьте сообщение, чтобы получить `200 OK`. Без скрытого поля тот же POST вернёт `400` без подробностей. Обработчик проверяет пару токенов до обработки сообщения.

Оставьте новую форму открытой, перезапустите пример по тому же адресу и отправьте форму. Прежняя пара токенов не пройдёт проверку. Обновите страницу, чтобы получить новую форму.

## Решение, подробно

При развёртывании замените регистрацию временного провайдера перед `builder.Build()` одним из следующих вариантов. Общее постоянное кольцо ключей допустимо только для доверенных реплик одного приложения в одной среде. На каждой реплике явно вызывайте `SetApplicationName` с одним и тем же стабильным именем.

Ограничьте права на чтение и запись самим приложением. Явный выбор хранилища заменяет политику по умолчанию, поэтому явно настройте и шифрование ключей при хранении. В этих фрагментах `certificate` обозначает безопасно предоставленный приложению сертификат RSA типа `X509Certificate2`. Для чтения кольца каждой реплике нужен доступ к закрытому ключу сертификата.

### 1. Файловая шара (UNC или смонтированный том): проще всего для виртуальных машин и физического железа

```csharp
// .NET 11, ASP.NET Core 11
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(@"\\fileserver\dpkeys\myapp"))
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

В Kubernetes смонтируйте общий `PersistentVolume` (ReadWriteMany) и направьте `PersistKeysToFileSystem` на путь монтирования. Тогда ключи переживут любой отдельный pod. Это решение с наименьшим трением, когда у вас уже есть общее хранилище.

### 2. База данных через EF Core: без дополнительной инфраструктуры, если у вас уже есть БД

Добавьте пакет [`Microsoft.AspNetCore.DataProtection.EntityFrameworkCore`](https://www.nuget.org/packages/Microsoft.AspNetCore.DataProtection.EntityFrameworkCore/) и контекст, реализующий `IDataProtectionKeyContext`:

```csharp
// .NET 11, EF Core 11
public class KeysDbContext : DbContext, IDataProtectionKeyContext
{
    public KeysDbContext(DbContextOptions<KeysDbContext> options) : base(options) { }
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
}
```

```csharp
// Program.cs
builder.Services.AddDbContext<KeysDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("Keys")));

builder.Services.AddDataProtection()
    .PersistKeysToDbContext<KeysDbContext>()
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

Приложению нужен доступ к таблице `DataProtectionKeys`. В примере используется провайдер SQL Server для EF Core.

### 3. Azure Blob Storage: чистый выбор для App Service и Azure Container Apps

Добавьте [`Azure.Extensions.AspNetCore.DataProtection.Blobs`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Blobs). Используйте управляемую идентичность вместо строки подключения:

```csharp
// .NET 11, ASP.NET Core 11
var credential = new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned);
builder.Services.AddDataProtection()
    .PersistKeysToAzureBlobStorage(blobUri, credential)
    .ProtectKeysWithAzureKeyVault(keyUri, credential)
    .SetApplicationName("MyApp");
```

Добавьте [`Azure.Extensions.AspNetCore.DataProtection.Keys`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Keys) и `Azure.Identity`. Укажите URI большого двоичного объекта (`blobUri`) и URI ключа Key Vault без версии (`keyUri`). Сохраняйте версии, необходимые для чтения существующих ключей.

### 4. Redis с постоянным хранением

Используйте `Microsoft.AspNetCore.DataProtection.StackExchangeRedis` с постоянным хранением данных. Защитите кольцо ключей от вытеснения и истечения срока хранения. Во временном кеше кольцо можно потерять.

```csharp
// .NET 11, ASP.NET Core 11
var redis = ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("Redis")!);
builder.Services.AddDataProtection()
    .PersistKeysToStackExchangeRedis(redis, "DataProtection-Keys")
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

## Тонкости и варианты

**Слоты развёртывания.** Используйте разные ключи, учётные данные и имена приложений в рабочей среде и в staging. Никогда не передавайте секреты за границы доверия. Разных имён приложений недостаточно для защиты общего хранилища.

**После развёртывания.** Сохраните прежнее хранилище, доступ к исходному механизму защиты и фактическое имя приложения. Новое кольцо с тем же именем не расшифрует старые токены.

**Сохраняйте проверку antiforgery включённой.** При ошибке проверки верните `400` без подробностей и предложите пользователю обновить форму. Не отправляйте клиенту подробности исключения и не записывайте токены в журнал.

## Связанное чтение

- [.NET 10.0.7 выходит вне очереди для устранения CVE-2026-40372 в ASP.NET Core Data Protection](/ru/2026/04/dotnet-10-0-7-oob-cve-2026-40372-dataprotection/) описывает изъян проверки HMAC в том же стеке и почему вам нужно пропатченное кольцо ключей.
- [Как реализовать refresh-токены в ASP.NET Core Identity](/ru/2026/04/how-to-implement-refresh-tokens-in-aspnetcore-identity/) опирается на Data Protection для того же конвейера шифрования.
- [Формы Blazor со статическим SSR получают клиентскую валидацию в .NET 11 Preview 5](/ru/2026/06/blazor-static-ssr-client-side-validation-dotnet-11-preview-5/) - это место, где токены antiforgery появляются в статически отрендеренных формах Blazor.
- [Как сохранить состояние через границу статического-к-интерактивному рендеринга Blazor в .NET 11](/ru/2026/06/how-to-persist-state-across-the-blazor-static-to-interactive-render-boundary-in-dotnet-11/) разбирает связанный класс багов "состояние потеряно через границу".

## Источники

- [Защита от подделки запросов в ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery?view=aspnetcore-11.0)
- [Configure ASP.NET Core Data Protection](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/overview?view=aspnetcore-11.0) - точные API `PersistKeysTo*`, `ProtectKeysWith*` и `SetApplicationName` и имена пакетов.
- [Key storage providers in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-storage-providers?view=aspnetcore-11.0) - провайдеры файловой системы, Azure Blob, Redis и EF Core.
- [Data Protection key management and lifetime](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/default-settings?view=aspnetcore-11.0) - срок жизни по умолчанию 90 дней и расположения хранилища по умолчанию.
- [dotnet/aspnetcore #47185: The antiforgery token could not be decrypted](https://github.com/dotnet/aspnetcore/issues/47185) - реальные сообщения и рекомендации сопровождающих.
