---
title: "Correção: System.IO.FileNotFoundException: Could not load file or assembly em um app publicado"
description: "Funciona com dotnet run, falha após dotnet publish. A DLL geralmente está faltando na pasta de publicação, não no runtime. Verifique deps.json, Private em ProjectReference e trimming."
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
lang: "pt-br"
translationOf: "2026/05/fix-could-not-load-file-or-assembly-in-published-app"
translatedBy: "claude"
translationDate: 2026-05-12
---

Comece com uma pasta de saída vazia. Compare `dotnet run -c Release` com o aplicativo publicado. Se os dois falharem, confira primeiro a configuração Release. Em uma publicação em pasta, procure a DLL indicada na saída e em `MyApp.deps.json`.

```text
Unhandled exception. System.IO.FileNotFoundException: Could not load file or assembly 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'. The system cannot find the file specified.
File name: 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
   at MyApp.Program.Main(String[] args)

--- End of stack trace from previous location ---
   at System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()
   at System.Runtime.CompilerServices.TaskAwaiter.ThrowForNonSuccess(Task task)
```

No macOS arm64 com o SDK 11.0.100 e o runtime 11.0.0, o exemplo imprime `Hello world` em Debug. Em Release, a DLL fica de fora. Basta remover uma linha para que a versão Release e o aplicativo publicado funcionem.

## Por que o runtime não acha o assembly

O host usa o manifesto de dependências do aplicativo e o framework selecionado para configurar a [busca padrão de assemblies](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/default-probing). Se a dependência não aparecer no manifesto, ela também pode ficar de fora do log do host. Confira referências condicionais, destinos de compilação e configurações dos pacotes.

## Uma reprodução mínima

Crie dois projetos em um diretório vazio. Execute todos os comandos nesse diretório.

```bash
dotnet new classlib -n Contoso.Shared -f net11.0 --no-restore
dotnet new console -n MyApp -f net11.0 --no-restore
```

Substitua o conteúdo dos três arquivos a seguir.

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

Execute o aplicativo em Debug, publique uma versão Release em uma pasta nova e execute essa cópia.

```bash
dotnet run --project MyApp -c Debug
dotnet publish MyApp -c Release -o ./out
dotnet ./out/MyApp.dll
```

O último comando falha com `FileNotFoundException`. A DLL `Contoso.Shared.dll` não aparece em `out/` nem em `out/MyApp.deps.json`. O comando `dotnet run --project MyApp -c Release` também falha. A condição limita o problema à configuração Release. Sem ela, Debug também falha.

## Correção 1: pare de suprimir a cópia

Remova a linha inteira `<Private ...>false</Private>` e mantenha a referência ao projeto. [Private](https://learn.microsoft.com/en-us/visualstudio/msbuild/common-msbuild-project-items#projectreference) controla a opção Copiar Local. Publique de novo em uma pasta vazia para evitar que arquivos antigos escondam o resultado.

```bash
dotnet publish MyApp -c Release -o ./out-fixed
dotnet ./out-fixed/MyApp.dll
```

Confira se `out-fixed/Contoso.Shared.dll` existe e se o comando imprime `Hello world`.

No NuGet, `PrivateAssets=all` controla o que é repassado ao projeto que consome a biblioteca. O projeto que referencia o pacote diretamente continua usando os recursos dele. Verifique se `IncludeAssets` ou `ExcludeAssets` restringem a categoria `runtime`.

A página do MS Learn [Controlling dependency assets](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) lista todos os valores que `PrivateAssets` aceita e o que cada um desabilita.

## Correção 2: ative o host tracing e leia o log de probe

No .NET 10 ou posterior, execute a cópia que falha com o [rastreamento do host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) habilitado. Use uma sessão separada do PowerShell.

```powershell
$env:DOTNET_HOST_TRACE = "1"
$env:DOTNET_HOST_TRACEFILE = "host-trace.log"
dotnet ./out/MyApp.dll
```

No Bash, defina as variáveis só para este comando.

```bash
DOTNET_HOST_TRACE=1 DOTNET_HOST_TRACEFILE=host-trace.log dotnet ./out/MyApp.dll
```

Procure o runtime selecionado e o caminho de `MyApp.deps.json`. Neste exemplo, o log não mencionou `Contoso.Shared`. Se acontecer o mesmo, compare os dois manifestos e as referências do projeto.

## Correção 3: quando o trimming descarta o assembly silenciosamente

Aplicar trimming em um app .NET 11 self-contained remove qualquer assembly que o trimmer não consiga provar ser alcançável via análise estática. `Assembly.Load("Plugins.Foo")`, `Type.GetType("Some.Type, Some.Assembly")` e a maioria dos containers de DI baseados em reflexão são invisíveis para o trimmer. O assembly é excluído da saída de publish e aparece em runtime como `FileNotFoundException`.

Para confirmar que o trimming é a causa, publique uma vez com os avisos do trimmer transformados em fatais:

```xml
<!-- .NET 11 -->
<PropertyGroup>
  <PublishTrimmed>true</PublishTrimmed>
  <TrimmerSingleWarn>false</TrimmerSingleWarn>
  <SuppressTrimAnalysisWarnings>false</SuppressTrimAnalysisWarnings>
  <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
</PropertyGroup>
```

Se o publish agora falhar com `IL2026` ou `IL3050` apontando para a sua chamada de reflexão, o trimming é a causa. A correção é enraizar o assembly para que o trimmer o preserve:

```xml
<!-- .NET 11 -->
<ItemGroup>
  <TrimmerRootAssembly Include="Plugins.Foo" />
</ItemGroup>
```

Para um tipo individual, marque o método que dispara a carga com `DynamicDependencyAttribute`:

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

A lista completa de roots do trimmer e atributos de dependência está em [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming). Para um olhar mais profundo no lado do runtime, o post sobre [Native AOT com minimal APIs do ASP.NET Core](/pt-br/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) percorre os mesmos avisos do trimmer em uma forma mais agressiva.

## Correção 4: verifique o runtime e o RID de destino

Essa mensagem por si só não indica se há um runtime do .NET compatível na máquina de destino.

```text
Could not load file or assembly 'System.Runtime, Version=11.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'
```

Se o aplicativo for framework-dependent e o host pedir que você instale ou atualize o .NET, compare o framework indicado em `MyApp.runtimeconfig.json` com a saída de `dotnet --list-runtimes` na máquina de destino. Instale um runtime compatível ou publique o aplicativo como self-contained para o RID de destino. Para Windows x64, execute este comando na pasta que contém os dois projetos e use uma pasta de saída vazia.

```bash
# .NET 11
dotnet publish MyApp -c Release -r win-x64 --self-contained true -o ./out-win-x64
```

Se você omitir `MyApp`, ocorrerá o erro `MSB1003` porque a pasta pai não contém nenhum arquivo de projeto ou de solução. A publicação self-contained inclui `MyApp.exe` e o runtime do .NET. Se você mantiver `Private=false` em Release, `Contoso.Shared.dll` continuará ausente. Remova essa linha como na correção 1 e publique de novo em uma pasta vazia. Confira se a DLL está nessa pasta e se consta em `MyApp.deps.json`.

O post correspondente [reduzir o cold start de um AWS Lambda em .NET 11](/pt-br/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) discute os tradeoffs do publish (tamanho vs portabilidade vs cold start) com mais profundidade.

A outra falha em forma de RID é um pacote NuGet com binários nativos que distribui apenas alguns RIDs. Se você publica para `osx-arm64` mas um pacote só traz nativos `win-x64` e `linux-x64`, o `runtimes/win-x64/native/foo.dll` do pacote é excluído do seu publish e o wrapper gerenciado lança `FileNotFoundException`. A correção é abrir uma issue com o mantenedor do pacote ou fixar uma versão que distribui o RID que você precisa. A pasta `runtimes/` do pacote é a fonte da verdade.

## Pegadinhas e casos parecidos

**`Could not load file or assembly 'X' or one of its dependencies`.** A mensagem sozinha não identifica qual DLL está faltando. Confira o assembly indicado e as dependências dele.

**`FileLoadException`, não `FileNotFoundException`.** Um `FileLoadException: Could not load file or assembly 'X, Version=2.0.0.0'` significa que o arquivo está presente mas a versão, cultura ou public key token não bate com o que foi solicitado. Esse é um problema de binding redirect de assembly (comum quando uma dependência transitiva é atualizada só no nível superior). A correção é adicionar uma versão correspondente ao seu `PackageReference` de nível superior para que o grafo resolvido colapse em uma única versão. O runtime não lê mais os binding redirects do `app.config` no .NET (Core); apenas o runtime do .NET Framework lia. Se você portou de `app.config`, os redirects agora são ignorados e a versão resolvida em `deps.json` é a que é carregada.

**`TypeLoadException` e `MissingMethodException`.** Não são erros de "assembly não encontrado". Significam que o assembly foi carregado, mas o tipo ou método dentro dele tem uma assinatura diferente da esperada pelo chamador, quase sempre um descompasso de versão. A forma da correção é a mesma do `FileLoadException`: alinhar o grafo de versões.

**`BadImageFormatException`.** O arquivo está em disco e tem o nome certo, mas é da arquitetura errada (uma DLL `x86` carregada em um processo `x64`, ou uma DLL gerenciada carregada como nativa). Verifique o RID e a `Platform` dos dois lados. É uma categoria irmã, não um `FileNotFoundException` disfarçado.

**Publicação em arquivo único.** Em geral, os assemblies gerenciados são carregados diretamente do pacote. É normal que `Assembly.Location` fique vazio. Para arquivos externos ao lado do aplicativo, use `AppContext.BaseDirectory`.

**Deploy de ASP.NET Core para IIS.** Se o publish envia o arquivo mas o IIS ainda lança a exceção, verifique se a `Identity` do application pool tem acesso de leitura à pasta de publish e se o `aspnetcorev2.dll` está na versão atual (`%programfiles%\IIS\Asp.Net Core Module\V2\aspnetcorev2.dll`). Um ANCM antigo pega um `deps.json` velho. É um problema de deploy, não de build.

**Plugins / load contexts dinâmicos.** Se você carrega plugins via `AssemblyLoadContext`, o contexto do plugin não herda os assemblies do contexto padrão. Um plugin que chama `Newtonsoft.Json` precisa do próprio `Newtonsoft.Json.dll` ao lado do plugin, ou de um `AssemblyDependencyResolver` construído a partir do caminho do plugin. Mesma forma da Correção 1, mas a superfície é a pasta do plugin, não a do app. O tutorial do MS Learn em [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) mostra o padrão do resolver de ponta a ponta.

**O build copiou, o publish não.** Para arquivos de conteúdo, confira o valor avaliado de `CopyToPublishDirectory`. Se necessário, defina o valor explicitamente com `<None Update="settings.json" CopyToPublishDirectory="PreserveNewest" />`.

## Relacionados

- [Correção: O tipo ou nome de namespace não pode ser encontrado após uma referência de projeto](/pt-br/2026/05/fix-the-type-or-namespace-name-could-not-be-found-after-project-reference/) é o primo em tempo de compilação desta exceção: os mesmos desencontros de `Private` e `TargetFramework` aparecem como `CS0246` no build, ou como `FileNotFoundException` em runtime.
- [Correção: MSBuild MSB3027 could not copy exceeded retry count](/pt-br/2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count/) cobre a falha de cópia irmã em tempo de publish que deixa você com metade da pasta publicada.
- [Correção: PlatformNotSupportedException em Native AOT](/pt-br/2026/05/fix-platformnotsupportedexception-in-native-aot/) é o caso parecido de trim-and-publish em que o assembly está presente mas um caminho de código não está.
- [Como reduzir o cold start de um AWS Lambda em .NET 11](/pt-br/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) discute os tradeoffs self-contained vs framework-dependent para o mesmo passo de publish.
- [Como usar Native AOT com minimal APIs do ASP.NET Core](/pt-br/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) é a visão mais profunda dos avisos do trimmer que capturam essa classe de bug em tempo de compilação.

## Fontes

- [Understand dependency loading in .NET](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/overview) (MS Learn)
- [Host tracing in the .NET runtime host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) (Microsoft Learn)
- [Controlling dependency assets with PackageReference](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) (MS Learn)
- [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming) (MS Learn)
- [`DynamicDependencyAttribute` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.codeanalysis.dynamicdependencyattribute) (MS Learn)
- [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) (MS Learn)
- [`AppContext.BaseDirectory` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.appcontext.basedirectory) (MS Learn)
