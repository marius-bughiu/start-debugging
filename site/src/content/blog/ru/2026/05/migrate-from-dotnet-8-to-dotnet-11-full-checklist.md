---
title: "Миграция с .NET 8 на .NET 11: полный чек-лист"
description: "Переход с .NET 8 на .NET 11. Выберите стабильный SDK, проверьте несовместимые изменения, запустите опубликованное приложение ASP.NET Core и подготовьте откат."
pubDate: 2026-05-28
updatedDate: 2026-11-02
template: migration
tags:
  - "migration"
  - "dotnet-8"
  - "dotnet-11"
  - "csharp-14"
  - "ef-core-11"
lang: "ru"
translationOf: "2026/05/migrate-from-dotnet-8-to-dotnet-11-full-checklist"
translatedBy: "claude"
translationDate: 2026-05-28
---

**Исправление — 2 ноября 2026 года:** .NET 11 ошибочно назывался уже выпущенной LTS-версией. Также исправлены выбор SDK, пакеты, хостинг, сериализация, запросы EF, блокировки и откат. Прежние утверждения о результатах миграций не подтверждались записанными тестами.

Поддержка .NET 8 завершилась **10 ноября 2026 года**. По [данным Microsoft](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), поддержка .NET 10 LTS и .NET 11 STS заканчивается в один день, **14 ноября 2028 года**. Устанавливайте обновления среды выполнения и заново развёртывайте приложение. Установка SDK сама по себе не меняет уже развёрнутые приложения.

## 1. Зафиксируйте исходное состояние и выберите SDK

Запишите runtime сервера, SDK сборки, ОС, зависимости, результаты тестов и характерное поведение приложения. Успешные исходные тесты помогают искать регрессии, но не доказывают, что любой последующий сбой вызван миграцией.

```bash
dotnet --info
dotnet --list-sdks
dotnet --version
dotnet restore
dotnet list package --include-transitive
dotnet test -c Release
```

Выполните эти команды в каталоге решения до смены SDK. Установите [стабильный SDK для .NET 11](https://dotnet.microsoft.com/en-us/download/dotnet/11.0) локально и в среде CI. Для [выбора SDK](https://learn.microsoft.com/en-us/dotnet/core/tools/global-json) сохраните этот `global.json` в корне решения. Целевая платформа задаётся в файле проекта.

```json
{
  "sdk": {
    "version": "11.0.100",
    "rollForward": "latestFeature",
    "allowPrerelease": false
  }
}
```

Проверьте результат командой `dotnet --version` в том же каталоге. Политика `latestFeature` выбирает новейший установленный стабильный SDK ветки 11.0 начиная с 11.0.100. Чтобы зафиксировать SDK вместе с зависимостями, укажите в `version` полную версию, установленную в обеих средах, а в `rollForward` задайте `disable`. Если файл по-прежнему требует старую RC-версию, а установлен только стабильный SDK, появится ошибка «A compatible .NET SDK was not found».

## 2. Измените целевую платформу и проверьте зависимости

Чтобы проверить пример отдельно, скопируйте `global.json` в пустой каталог и сохраните там следующий файл под именем `Smoke.csproj`.

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
```

Оставьте версию языка по умолчанию для SDK и TFM, если её не нужно фиксировать. C# 14 вышел вместе с .NET 10.

**Не обновляйте все пакеты `Microsoft.*` до версии 11.** У продуктов независимые версии. Проверяйте целевые платформы, зависимости, совместимость провайдера и статус выпуска. Согласуйте EF Core, провайдер, Design-пакет и инструменты по их документации. При централизованном управлении проверьте `Directory.Packages.props`. Пакет `net8.0` может остаться совместимым; NuGet не предпочитает автоматически старый .NET Standard asset только потому, что цель новее.

## 3. Прочитайте изменения всех промежуточных версий

Проверьте списки [.NET 9](https://learn.microsoft.com/en-us/dotnet/core/compatibility/9.0), [.NET 10](https://learn.microsoft.com/en-us/dotnet/core/compatibility/10.0), [.NET 11](https://learn.microsoft.com/en-us/dotnet/core/compatibility/11) и примечания используемых платформ/провайдеров. Список .NET 11 прямо обозначен как незавершённый.

- **BinaryFormatter:** Начиная с .NET 9 встроенная реализация выбрасывает исключение; типы API остаются. Предпочтите другой формат. [Руководство](https://learn.microsoft.com/en-us/dotnet/standard/serialization/binaryformatter-migration-guide/) также описывает чтение NRBF без создания произвольных сериализованных типов. Конвертация не обязательно требует старого приложения на .NET 8.
- **Хостинг:** `WebHostBuilder`, `IWebHost` и `WebHost` [объявлены устаревшими в .NET 10](https://learn.microsoft.com/en-us/aspnet/core/breaking-changes/10/webhostbuilder-deprecated?view=aspnetcore-10.0). Это не доказательство удаления всего кода с `IWebHostBuilder` или `ConfigureWebHostDefaults`. Для нового кода предпочтителен `WebApplication.CreateBuilder`; исправляйте фактические диагностики.
- **Запросы EF:** Для SQL Server EF8 ввёл JSON-параметры коллекций; [EF10 по умолчанию использует скалярные параметры](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#improved-translation-for-parameterized-collection). Проверяйте SQL и планы на настоящем провайдере. Бездумное добавление `ToList()` может перенести работу в память; это не универсальное исправление.
- **Сериализация и компиляция:** Проверяйте реальные JSON-контракты, даты, числа, enum и полиморфизм. Разбирайте конкретные ошибки, включая преобразования span, вместо предположения, что любая span-перегрузка побеждает массив.
- **Блокировки:** `System.Threading.Lock` и Monitor допускают повторный вход. Статически типизированный `Lock` использует другой механизм, чем ссылка, приведённая к `object`; не смешивайте их для одного состояния. Замена блокировок не обязательна для смены платформы.
- [**Azure Functions 4.x**](https://learn.microsoft.com/en-us/azure/azure-functions/dotnet-isolated-process-guide#supported-versions) поддерживает .NET 11 в модели изолированного рабочего процесса. Требуются `Azure.Functions.Sdk` версии 1.0.1 или новее и явная ссылка на `Microsoft.Azure.Functions.Worker`. Перед переходом проверьте поддержку языка и плана размещения.

## 4. Проверьте развёртываемый артефакт

Этот полный `Program.cs` предоставляет небольшой smoke-эндпоинт. Он не настраивает производственную аутентификацию, контроллеры или базу:

```csharp
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.Run();
```

```bash
dotnet restore
dotnet build -c Release --no-restore
dotnet test -c Release --no-build
dotnet publish -c Release --self-contained false
dotnet bin/Release/net11.0/publish/Smoke.dll --urls http://127.0.0.1:5080
```

Проверьте опубликованное приложение из второго терминала. В примере нет тестового проекта, поэтому успешное выполнение `dotnet test` само по себе не подтверждает работоспособность конечной точки.

```bash
curl -i http://127.0.0.1:5080/health
```

В macOS arm64 с SDK 11.0.101 и ASP.NET Core 11.0.1 сервер вернул HTTP 200 и `{"status":"ok"}`. Остановите его сочетанием Ctrl+C. При развёртывании с зависимостью от платформы на сервере нужна совместимая среда выполнения. Для автономного развёртывания укажите целевой RID и `--self-contained true` и проверьте результат на целевой ОС.

В staging также проверьте аутентификацию, авторизацию, контракты чтения/записи, транзакции, фоновые задачи и откат. Измеряйте согласованную нагрузку. При trimming/AOT устраняйте реальные предупреждения и запускайте опубликованный результат; аннотации не делают произвольную генерацию кода во время выполнения совместимой с Native AOT.

## 5. Сохраните возможность совместимого отката

Сохраните прежний артефакт и конфигурацию. Схема, сохранённые данные, сообщения и состояние аутентификации определяют возможность совместной работы версий. Первая запись не делает откат автоматически невозможным, а смена SDK не создаёт миграцию базы. Применяйте совместимые изменения и заранее репетируйте возврат трафика.

Локально проверено только это минимальное веб-приложение. Миграция рабочей системы, обновление EF или базы данных, развёртывание в Azure и замеры производительности не проводились.

## Дополнительные первичные источники

- [System.Threading.Lock](https://learn.microsoft.com/en-us/dotnet/api/system.threading.lock?view=net-10.0)
- [C# 14 span overload resolution](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/csharp-overload-resolution)
- [.NET application publishing](https://learn.microsoft.com/en-us/dotnet/core/deploying/)
