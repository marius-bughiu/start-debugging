---
title: "Исправление: System.IO.FileNotFoundException: Could not load file or assembly в опубликованном приложении"
description: "Работает с dotnet run, падает после dotnet publish. DLL обычно отсутствует в папке публикации, а не в среде выполнения. Проверьте deps.json, Private у ProjectReference и trimming."
pubDate: 2026-05-12
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "publish"
  - "trimming"
lang: "ru"
translationOf: "2026/05/fix-could-not-load-file-or-assembly-in-published-app"
translatedBy: "claude"
translationDate: 2026-05-12
---

Начните с пустой папки вывода. Сравните результат запуска `dotnet run -c Release` и опубликованного приложения. Если оба запуска завершаются ошибкой, сначала проверьте настройки Release. При обычной публикации в папку поищите указанную DLL в этой папке и в `MyApp.deps.json`.

```text
Unhandled exception. System.IO.FileNotFoundException: Could not load file or assembly 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'. The system cannot find the file specified.
File name: 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
   at MyApp.Program.Main(String[] args)

--- End of stack trace from previous location ---
   at System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()
   at System.Runtime.CompilerServices.TaskAwaiter.ThrowForNonSuccess(Task task)
```

На macOS arm64 с SDK 11.0.100 и средой выполнения 11.0.0 пример выводит `Hello world` в режиме Debug. В сборке Release отсутствует DLL. Если удалить одну строку, заработают и сборка Release, и опубликованное приложение.

## Почему среда выполнения не находит сборку

Хост использует манифест зависимостей приложения и выбранный фреймворк для настройки [стандартного поиска сборок](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/default-probing). Если зависимость отсутствует в манифесте, трассировка хоста может её не упомянуть. Проверьте условные ссылки, цели сборки и параметры пакетов.

## Минимальное воспроизведение

Создайте два проекта в пустом каталоге. Все команды выполняйте из этого каталога.

```bash
dotnet new classlib -n Contoso.Shared -f net11.0 --no-restore
dotnet new console -n MyApp -f net11.0 --no-restore
```

Замените содержимое трёх файлов, приведённых ниже.

**`Contoso.Shared/Class1.cs`**

```csharp
namespace Contoso.Shared;

public sealed class Greeter
{
    public string Hello(string name) => $"Hello {name}";
}
```

**`MyApp/MyApp.csproj`**

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="../Contoso.Shared/Contoso.Shared.csproj">
      <Private Condition="'$(Configuration)' == 'Release'">false</Private>
    </ProjectReference>
  </ItemGroup>
</Project>
```

**`MyApp/Program.cs`**

```csharp
using System;
using Contoso.Shared;

Console.WriteLine(new Greeter().Hello("world"));
```

Запустите приложение в режиме Debug, опубликуйте сборку Release в новой папке и запустите эту копию.

```bash
dotnet run --project MyApp -c Debug
dotnet publish MyApp -c Release -o ./out
dotnet ./out/MyApp.dll
```

Последняя команда завершается с `FileNotFoundException`. Библиотеки `Contoso.Shared.dll` нет ни в папке `out/`, ни в файле `out/MyApp.deps.json`. Команда `dotnet run --project MyApp -c Release` тоже завершается ошибкой. Условие ограничивает проблему конфигурацией Release. Без него не запустится и Debug.

## Исправление 1: перестаньте подавлять копирование

Удалите всю строку `<Private ...>false</Private>`, сохранив ссылку на проект. [Private](https://learn.microsoft.com/en-us/visualstudio/msbuild/common-msbuild-project-items#projectreference) управляет параметром «Копировать локально». Повторите публикацию в пустую папку, чтобы старые файлы не повлияли на результат.

```bash
dotnet publish MyApp -c Release -o ./out-fixed
dotnet ./out-fixed/MyApp.dll
```

Убедитесь, что файл `out-fixed/Contoso.Shared.dll` существует и команда выводит `Hello world`.

В NuGet параметр `PrivateAssets=all` определяет, что передаётся вышестоящему проекту. Проект с прямой ссылкой на пакет продолжает использовать его ресурсы. Проверьте, не ограничивают ли `IncludeAssets` и `ExcludeAssets` категорию `runtime`.

Страница MS Learn [Controlling dependency assets](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) перечисляет все значения, принимаемые `PrivateAssets`, и что каждое из них отключает.

## Исправление 2: включите host tracing и прочитайте журнал поиска

В .NET 10 и более поздних версиях запустите проблемную копию с включённой [трассировкой хоста](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace). Выполните команды в отдельном сеансе PowerShell.

```powershell
$env:DOTNET_HOST_TRACE = "1"
$env:DOTNET_HOST_TRACEFILE = "host-trace.log"
dotnet ./out/MyApp.dll
```

В Bash задайте переменные только для этой команды.

```bash
DOTNET_HOST_TRACE=1 DOTNET_HOST_TRACEFILE=host-trace.log dotnet ./out/MyApp.dll
```

Найдите выбранную среду выполнения и путь к `MyApp.deps.json`. В этом примере в журнале нет упоминаний `Contoso.Shared`. В таком случае сравните два манифеста и ссылки на проекты.

## Исправление 3: когда trimming тихо удаляет сборку

Trimming self-contained приложения на .NET 11 удаляет любую сборку, достижимость которой trimmer не может доказать статическим анализом. `Assembly.Load("Plugins.Foo")`, `Type.GetType("Some.Type, Some.Assembly")` и большинство DI-контейнеров на основе рефлексии для trimmer невидимы. Сборка исключается из вывода публикации и проявляется во время выполнения как `FileNotFoundException`.

Чтобы подтвердить, что причина — trimming, опубликуйте один раз, превратив предупреждения trimmer в ошибки:

```xml
<!-- .NET 11 -->
<PropertyGroup>
  <PublishTrimmed>true</PublishTrimmed>
  <TrimmerSingleWarn>false</TrimmerSingleWarn>
  <SuppressTrimAnalysisWarnings>false</SuppressTrimAnalysisWarnings>
  <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
</PropertyGroup>
```

Если публикация теперь падает с `IL2026` или `IL3050`, указывая на точку вызова рефлексии, причина — trimming. Исправление — закрепить сборку как корневую, чтобы trimmer её сохранил:

```xml
<!-- .NET 11 -->
<ItemGroup>
  <TrimmerRootAssembly Include="Plugins.Foo" />
</ItemGroup>
```

Для отдельного типа пометьте метод, инициирующий загрузку, атрибутом `DynamicDependencyAttribute`:

```csharp
// .NET 11, C# 14
using System;
using System.Diagnostics.CodeAnalysis;

public static class PluginLoader
{
    [DynamicDependency(DynamicallyAccessedMemberTypes.PublicConstructors, "Plugins.Foo.Entry", "Plugins.Foo")]
    public static object Load() => Activator.CreateInstance(Type.GetType("Plugins.Foo.Entry, Plugins.Foo")!)!;
}
```

Полный список корней trimmer и атрибутов зависимостей приведён в [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming). Для более глубокого взгляда со стороны среды выполнения в статье [Native AOT с минимальными API ASP.NET Core](/ru/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) разбираются те же предупреждения trimmer в более агрессивной форме.

## Исправление 4: проверьте среду выполнения и целевой RID

По одному этому сообщению нельзя определить, установлена ли на целевой машине совместимая среда выполнения .NET.

```text
Could not load file or assembly 'System.Runtime, Version=11.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'
```

Если при запуске зависимого от платформы приложения хост предлагает установить или обновить .NET, сравните версию фреймворка из `MyApp.runtimeconfig.json` с выводом `dotnet --list-runtimes` на целевой машине. Установите совместимую среду выполнения или опубликуйте автономное приложение для целевого RID. Для Windows x64 выполните команду из общего родительского каталога обоих проектов. Используйте пустую папку вывода.

```bash
# .NET 11
dotnet publish MyApp -c Release -r win-x64 --self-contained true -o ./out-win-x64
```

Если не указать `MyApp`, возникнет ошибка `MSB1003`, поскольку в родительском каталоге нет файла проекта или решения. При автономной публикации в папку вывода попадут `MyApp.exe` и среда выполнения .NET. Если для Release оставить `Private=false`, файл `Contoso.Shared.dll` по-прежнему будет отсутствовать. Удалите эту строку, как в исправлении 1, и повторите публикацию в пустую папку. Проверьте, что DLL есть в этой папке и указана в `MyApp.deps.json`.

Соответствующая статья [сокращение времени холодного старта AWS Lambda на .NET 11](/ru/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) подробнее обсуждает компромиссы публикации (размер против переносимости против холодного старта).

Другой сбой в форме RID — это NuGet-пакет с нативными бинарниками, поставляющий только некоторые RID. Если вы публикуете для `osx-arm64`, а пакет несёт только нативы `win-x64` и `linux-x64`, файл `runtimes/win-x64/native/foo.dll` из пакета исключается из вашей публикации, и управляемая обёртка бросает `FileNotFoundException`. Исправление — сообщить о пробеле сопровождающему пакета или зафиксировать версию, которая поставляет нужный вам RID. Папка `runtimes/` пакета — источник истины.

## Подводные камни и похожие случаи

**`Could not load file or assembly 'X' or one of its dependencies`.** По одному сообщению нельзя установить, какой DLL не хватает. Проверьте указанную сборку и её зависимости.

**`FileLoadException`, а не `FileNotFoundException`.** `FileLoadException: Could not load file or assembly 'X, Version=2.0.0.0'` означает, что файл присутствует, но версия, культура или public key token не совпадают с запрошенными. Это проблема перенаправления привязки сборок (часто встречается, когда транзитивная зависимость обновлена только на верхнем уровне). Исправление — добавить совпадающую версию в `PackageReference` верхнего уровня, чтобы разрешённый граф схлопнулся в одну версию. Среда выполнения больше не читает binding redirect из `app.config` в .NET (Core); это делала только среда .NET Framework. Если вы перенесли из `app.config`, перенаправления теперь игнорируются, и загружается версия, разрешённая в `deps.json`.

**`TypeLoadException` и `MissingMethodException`.** Это не ошибки "сборка не найдена". Они означают, что сборка загрузилась, но тип или метод внутри неё имеет сигнатуру, отличную от ожидаемой вызывающим, почти всегда из-за расхождения версий. Форма исправления та же, что и у `FileLoadException`: выровнять граф версий.

**`BadImageFormatException`.** Файл на диске, имя верное, но архитектура неверная (DLL `x86`, загруженная в процесс `x64`, или управляемая DLL, загруженная как нативная). Проверьте RID и `Platform` с обеих сторон. Это смежная категория, а не замаскированный `FileNotFoundException`.

**Публикация в один файл.** Управляемые сборки обычно загружаются прямо из пакета. В этом случае `Assembly.Location` может быть пустым. Для файлов рядом с приложением используйте `AppContext.BaseDirectory`.

**Развёртывание ASP.NET Core в IIS.** Если публикация поставляет файл, а IIS всё равно бросает исключение, проверьте, что `Identity` пула приложений имеет права на чтение папки публикации и что `aspnetcorev2.dll` имеет актуальную версию (`%programfiles%\IIS\Asp.Net Core Module\V2\aspnetcorev2.dll`). Устаревший ANCM подбирает старый `deps.json`. Это проблема развёртывания, а не сборки.

**Плагины / динамические контексты загрузки.** Если вы загружаете плагины через `AssemblyLoadContext`, контекст плагина не наследует сборки контекста по умолчанию. Плагину, вызывающему `Newtonsoft.Json`, нужна собственная `Newtonsoft.Json.dll` рядом с плагином или `AssemblyDependencyResolver`, построенный из пути к плагину. Форма та же, что и в Исправлении 1, но поверхность — папка плагина, а не папка приложения. Руководство MS Learn [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) показывает паттерн резолвера от начала до конца.

**Сборка скопировала, публикация — нет.** Для файлов содержимого проверьте вычисленное значение `CopyToPublishDirectory`. При необходимости задайте его явно, например `<None Update="settings.json" CopyToPublishDirectory="PreserveNewest" />`.

## Связанное

- [Исправление: Тип или имя пространства имён не удаётся найти после ссылки на проект](/ru/2026/05/fix-the-type-or-namespace-name-could-not-be-found-after-project-reference/) — родственник этого исключения времени компиляции: те же расхождения по `Private` и `TargetFramework` проявляются как `CS0246` при сборке или как `FileNotFoundException` во время выполнения.
- [Исправление: MSBuild MSB3027 could not copy exceeded retry count](/ru/2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count/) разбирает соответствующий сбой копирования на этапе публикации, оставляющий половину опубликованной папки.
- [Исправление: PlatformNotSupportedException в Native AOT](/ru/2026/05/fix-platformnotsupportedexception-in-native-aot/) — похожий случай trim-and-publish, где сборка присутствует, а путь кода — нет.
- [Как сократить время холодного старта AWS Lambda на .NET 11](/ru/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) обсуждает компромиссы self-contained против framework-dependent для того же шага публикации.
- [Как использовать Native AOT с минимальными API ASP.NET Core](/ru/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) — более глубокий взгляд на предупреждения trimmer, которые ловят этот класс багов на этапе сборки.

## Источники

- [Understand dependency loading in .NET](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/overview) (MS Learn)
- [Host tracing in the .NET runtime host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) (Microsoft Learn)
- [Controlling dependency assets with PackageReference](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) (MS Learn)
- [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming) (MS Learn)
- [`DynamicDependencyAttribute` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.codeanalysis.dynamicdependencyattribute) (MS Learn)
- [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) (MS Learn)
- [`AppContext.BaseDirectory` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.appcontext.basedirectory) (MS Learn)
