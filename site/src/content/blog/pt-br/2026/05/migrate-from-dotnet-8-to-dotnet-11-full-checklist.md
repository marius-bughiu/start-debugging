---
title: "Migrar do .NET 8 para o .NET 11: o checklist completo"
description: "Migre do .NET 8 para o .NET 11 com um SDK estável, revise alterações incompatíveis, teste o endpoint publicado do ASP.NET Core e planeje a reversão."
pubDate: 2026-05-28
updatedDate: 2026-11-02
template: migration
tags:
  - "migration"
  - "dotnet-8"
  - "dotnet-11"
  - "csharp-14"
  - "ef-core-11"
lang: "pt-br"
translationOf: "2026/05/migrate-from-dotnet-8-to-dotnet-11-full-checklist"
translatedBy: "claude"
translationDate: 2026-05-28
---

**Correção — 2 de novembro de 2026:** .NET 11 foi descrito incorretamente como uma versão LTS já lançada. Também foram corrigidos SDK, pacotes, hospedagem, serialização, consultas EF, locks e rollback. Afirmações anteriores sobre resultados de migração não tinham testes registrados.

O suporte ao .NET 8 terminou em **10 de novembro de 2026**. Segundo a [política da Microsoft](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), o suporte ao .NET 10 LTS e ao .NET 11 STS termina em **14 de novembro de 2028**. Mantenha o runtime atualizado e implante o aplicativo novamente. Instalar o SDK por si só não altera os aplicativos já implantados.

## 1. Registre a referência e escolha o SDK

Registre runtime implantado, SDK, sistema operacional, dependências, resultados dos testes e comportamento representativo. Uma referência verde ajuda a encontrar regressões, mas não prova que toda falha posterior foi causada pela migração.

```bash
dotnet --info
dotnet --list-sdks
dotnet --version
dotnet restore
dotnet list package --include-transitive
dotnet test -c Release
```

Execute os comandos no diretório da solução antes de trocar de SDK. Instale um [SDK estável do .NET 11](https://dotnet.microsoft.com/en-us/download/dotnet/11.0) localmente e no ambiente de CI. Salve este `global.json` na raiz da solução para [selecionar o SDK](https://learn.microsoft.com/en-us/dotnet/core/tools/global-json). O arquivo do projeto define o framework de destino.

```json
{
  "sdk": {
    "version": "11.0.100",
    "rollForward": "latestFeature",
    "allowPrerelease": false
  }
}
```

Confira a seleção com `dotnet --version` nesse diretório. `latestFeature` escolhe a versão estável mais recente do SDK 11.0 instalada a partir da 11.0.100. Para fixar o SDK junto com as dependências, informe em `version` a versão completa instalada nos dois ambientes e defina `rollForward` como `disable`. Se o arquivo ainda exigir uma versão RC e você só tiver o SDK estável, verá a mensagem “A compatible .NET SDK was not found”.

## 2. Altere o alvo e revise cada dependência

Para testar o exemplo separadamente, copie `global.json` para um diretório vazio e salve o conteúdo a seguir como `Smoke.csproj` nesse diretório.

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
```

Mantenha a versão da linguagem padrão do SDK e do TFM, a menos que precise fixá-la. O C# 14 foi lançado com o .NET 10.

**Não atualize todos os pacotes `Microsoft.*` para versão 11.** Produtos possuem linhas independentes. Confira frameworks, dependências, compatibilidade de providers e estado de lançamento. Alinhe EF Core, provider, pacote Design e ferramentas conforme a documentação. Revise `Directory.Packages.props` se houver gerenciamento central. Um pacote `net8.0` pode continuar compatível; NuGet não prefere automaticamente um asset .NET Standard antigo porque o alvo é mais novo.

## 3. Revise todas as versões intermediárias

Leia as listas de compatibilidade do [.NET 9](https://learn.microsoft.com/en-us/dotnet/core/compatibility/9.0), [.NET 10](https://learn.microsoft.com/en-us/dotnet/core/compatibility/10.0) e [.NET 11](https://learn.microsoft.com/en-us/dotnet/core/compatibility/11), além das notas dos frameworks/providers. A lista do .NET 11 ainda está explicitamente em elaboração.

- **BinaryFormatter:** Desde .NET 9, a implementação incorporada lança exceção; os tipos da API permanecem. Prefira outro formato. O [guia de migração](https://learn.microsoft.com/en-us/dotnet/standard/serialization/binaryformatter-migration-guide/) explica como ler NRBF sem construir tipos serializados arbitrários. Converter não exige necessariamente executar a aplicação antiga no .NET 8.
- **Hosting:** `WebHostBuilder`, `IWebHost` e `WebHost` foram [marcados obsoletos no .NET 10](https://learn.microsoft.com/en-us/aspnet/core/breaking-changes/10/webhostbuilder-deprecated?view=aspnetcore-10.0). Isso não prova a remoção de todo código com `IWebHostBuilder` ou `ConfigureWebHostDefaults`. Prefira `WebApplication.CreateBuilder` em código novo e trate diagnósticos reais.
- **Consultas EF:** No SQL Server, EF8 introduziu parâmetros JSON para coleções; [EF10 usa parâmetros escalares por padrão](https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-10.0/whatsnew#improved-translation-for-parameterized-collection). Inspecione SQL e planos no provider real. Adicionar `ToList()` indiscriminadamente pode levar trabalho para memória; não é correção universal.
- **Serialização e compilação:** Teste contratos JSON reais, datas, números, enums e polimorfismo. Investigue diagnósticos específicos, inclusive conversões span, sem presumir que toda sobrecarga span vence uma de array.
- **Locks:** `System.Threading.Lock` e Monitor são reentrantes. Um `Lock` tipado estaticamente usa mecanismo diferente de uma referência convertida para `object`; não misture os dois para proteger o mesmo estado. Trocar locks é opcional.
- O [**Azure Functions 4.x**](https://learn.microsoft.com/en-us/azure/azure-functions/dotnet-isolated-process-guide#supported-versions) oferece suporte ao .NET 11 no modelo de trabalho isolado. Ele exige `Azure.Functions.Sdk` 1.0.1 ou posterior e uma referência explícita a `Microsoft.Azure.Functions.Worker`. Verifique a compatibilidade da linguagem e do plano de hospedagem antes da migração.

## 4. Verifique o artefato implantado

Este `Program.cs` completo fornece um endpoint de smoke test. Não configura autenticação, controllers ou banco de produção:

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

Em outro terminal, verifique o aplicativo publicado. O exemplo não inclui um projeto de testes, por isso o sucesso de `dotnet test` por si só não valida o endpoint.

```bash
curl -i http://127.0.0.1:5080/health
```

No macOS arm64 com o SDK 11.0.101 e o ASP.NET Core 11.0.1, a resposta foi HTTP 200 com `{"status":"ok"}`. Pare o servidor com Ctrl+C. A implantação dependente do framework requer um runtime compatível no host. Para uma implantação autossuficiente, especifique o RID de destino e `--self-contained true` e teste no sistema operacional de destino.

Teste também autenticação, autorização, contratos de leitura/escrita, transações, tarefas em segundo plano e rollback em staging. Meça uma carga acordada. Com trimming/AOT, resolva avisos reais e execute o resultado publicado; anotações não tornam qualquer geração dinâmica de código compatível com Native AOT.

## 5. Preserve a compatibilidade do rollback

Guarde o artefato antigo e sua configuração. Schema, dados persistidos, mensagens e estado de autenticação determinam a coexistência. A primeira escrita não impede automaticamente rollback, e uma troca de SDK não cria migração de banco. Use alterações compatíveis e ensaie reverter o tráfego antes da troca.

A verificação local cobriu apenas este aplicativo web mínimo. Não houve migração em produção, atualização do EF ou do banco de dados, implantação no Azure nem teste de desempenho.

## Outras fontes primárias

- [System.Threading.Lock](https://learn.microsoft.com/en-us/dotnet/api/system.threading.lock?view=net-10.0)
- [C# 14 span overload resolution](https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/10.0/csharp-overload-resolution)
- [.NET application publishing](https://learn.microsoft.com/en-us/dotnet/core/deploying/)
