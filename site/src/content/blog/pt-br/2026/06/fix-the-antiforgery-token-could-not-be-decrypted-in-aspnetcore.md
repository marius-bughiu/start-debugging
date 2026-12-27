---
title: "Solução: The antiforgery token could not be decrypted no ASP.NET Core"
description: "Se o ASP.NET Core rejeitar um token antiforgery, verifique o conjunto de chaves do Data Protection e o nome da aplicação. Mantenha a validação do formulário ativa."
pubDate: 2026-06-12
template: error-page
tags:
  - "errors"
  - "aspnetcore"
  - "dotnet"
  - "dotnet-11"
lang: "pt-br"
translationOf: "2026/06/fix-the-antiforgery-token-could-not-be-decrypted-in-aspnetcore"
translatedBy: "claude"
translationDate: 2026-06-12
---

O ASP.NET Core informa `The antiforgery token could not be decrypted` quando o Data Protection não consegue ler o token. Se o erro aparecer após um deploy, verifique se a instância que recebe o POST ainda consegue usar a chave e o nome da aplicação usados para proteger o token.

O exemplo se aplica ao ASP.NET Core 10 e 11.

## O erro em contexto

Após um deploy, um escalonamento horizontal ou a substituição de um contêiner, um POST pode gerar uma exceção como esta no log do servidor.

```
Microsoft.AspNetCore.Antiforgery.AntiforgeryValidationException: The antiforgery token could not be decrypted.
 ---> System.Security.Cryptography.CryptographicException: The key {0cf0e637-...} was not found in the key ring.
   at Microsoft.AspNetCore.DataProtection.KeyManagement.KeyRingBasedDataProtector.UnprotectCore(...)
   at Microsoft.AspNetCore.Antiforgery.DefaultAntiforgeryTokenSerializer.Deserialize(String serializedToken)
```

`The key {guid} was not found in the key ring` significa que a chave está indisponível para esta instância. `The payload was invalid` pode indicar um nome de aplicação diferente ou dados corrompidos. Não inclua essas mensagens na resposta.

## Por que isso acontece

O Data Protection criptografa os tokens antiforgery e verifica sua integridade. Algumas mudanças podem impedir a leitura de um token anterior.

- **O armazenamento mudou.** Os padrões dependem do ambiente de hospedagem. Chaves persistidas podem sobreviver a uma reinicialização. As chaves em memória se perdem quando o processo termina e as da camada de gravação do contêiner podem se perder quando ele é substituído.
- **Você escalou horizontalmente.** Um token emitido pela instância A chega à instância B, cujo conjunto não contém a chave de A.
- **A identidade mudou.** Uma nova conta de serviço pode não ter acesso ao armazenamento ou ao certificado que protege as chaves.
- **O nome da aplicação mudou.** Por padrão, o caminho da raiz de conteúdo pode determinar o identificador da aplicação. Mover a aplicação pode alterar esse valor.

O [tempo de vida padrão de uma chave](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-management?view=aspnetcore-11.0) é de 90 dias. Esse prazo rege a rotação. O formulário não expira automaticamente após 90 dias. Uma chave expirada ainda pode descriptografar tokens anteriores se continuar disponível, legível e não tiver sido revogada.

## Reprodução mínima

Substitua o `Program.cs` em um projeto criado com `dotnet new web`. Esta demonstração local mantém as chaves em memória de propósito para testar uma reinicialização. Use apenas dados fictícios.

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

Execute `dotnet run --no-launch-profile -- --urls http://127.0.0.1:5000` e abra `/`. `GetAndStoreTokens` define o cookie quando necessário. O formulário contém o token de solicitação codificado para HTML. Envie uma mensagem para receber `200 OK`. Sem o campo oculto, o mesmo POST retorna um `400` genérico. O manipulador valida o par de tokens antes de processar a mensagem.

Deixe um formulário novo aberto, reinicie a demonstração no mesmo endereço e envie o formulário. O par anterior falha na validação. Recarregue a página para obter um novo formulário.

## A solução, em detalhe

Para o deploy, substitua o registro efêmero da demonstração antes de `builder.Build()` por uma das opções abaixo. Apenas réplicas confiáveis da mesma aplicação no mesmo ambiente devem compartilhar um conjunto persistente de chaves. Chame `SetApplicationName` explicitamente com o mesmo nome estável em cada réplica.

Restrinja o acesso de leitura e gravação à aplicação. Escolher um armazenamento explícito substitui a política padrão. Configure também a criptografia em repouso de forma explícita. Nestes trechos, `certificate` é um certificado RSA do tipo `X509Certificate2` provisionado de forma segura para a aplicação. Cada réplica precisa de acesso à chave privada dele para ler o conjunto.

### 1. Compartilhamento de arquivos (UNC ou volume montado): o mais simples para VMs e bare metal

```csharp
// .NET 11, ASP.NET Core 11
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(@"\\fileserver\dpkeys\myapp"))
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

No Kubernetes, monte um `PersistentVolume` compartilhado (ReadWriteMany) e aponte `PersistKeysToFileSystem` para o caminho de montagem. As chaves então sobrevivem a qualquer pod individual. Esta é a solução de menor atrito quando você já tem armazenamento compartilhado.

### 2. Banco de dados via EF Core: sem infraestrutura extra se você já tem um banco

Adicione o pacote [`Microsoft.AspNetCore.DataProtection.EntityFrameworkCore`](https://www.nuget.org/packages/Microsoft.AspNetCore.DataProtection.EntityFrameworkCore/) e um contexto que implemente `IDataProtectionKeyContext`:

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

A aplicação precisa de acesso à tabela `DataProtectionKeys`. O exemplo usa o provedor do SQL Server para EF Core.

### 3. Azure Blob Storage: a escolha limpa para App Service e Azure Container Apps

Adicione [`Azure.Extensions.AspNetCore.DataProtection.Blobs`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Blobs). Use uma identidade gerenciada em vez de uma string de conexão:

```csharp
// .NET 11, ASP.NET Core 11
var credential = new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned);
builder.Services.AddDataProtection()
    .PersistKeysToAzureBlobStorage(blobUri, credential)
    .ProtectKeysWithAzureKeyVault(keyUri, credential)
    .SetApplicationName("MyApp");
```

Adicione [`Azure.Extensions.AspNetCore.DataProtection.Keys`](https://www.nuget.org/packages/Azure.Extensions.AspNetCore.DataProtection.Keys) e `Azure.Identity`. Informe o URI do blob (`blobUri`) e o URI da chave do Key Vault sem versão (`keyUri`). Mantenha as versões necessárias para ler as chaves existentes.

### 4. Redis com persistência

Use `Microsoft.AspNetCore.DataProtection.StackExchangeRedis` com armazenamento persistente. Proteja o conjunto de chaves contra remoção por pressão de memória e expiração. Um cache temporário pode perder o conjunto.

```csharp
// .NET 11, ASP.NET Core 11
var redis = ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("Redis")!);
builder.Services.AddDataProtection()
    .PersistKeysToStackExchangeRedis(redis, "DataProtection-Keys")
    .ProtectKeysWithCertificate(certificate)
    .SetApplicationName("MyApp");
```

## Detalhes e variantes

**Slots de implantação.** Mantenha separados os nomes de aplicação, as chaves e as credenciais de produção e de homologação (staging). Nunca compartilhe segredos entre domínios de confiança. Nomes de aplicação diferentes, por si só, não protegem um armazenamento compartilhado.

**Após o deploy.** Preserve o armazenamento, o acesso ao mecanismo de proteção original e o nome da aplicação que estava em uso. Um conjunto novo com o mesmo nome não consegue descriptografar tokens antigos.

**Mantenha a validação antiforgery ativa.** Rejeite envios inválidos com um `400` genérico e peça ao usuário que recarregue o formulário. Nunca retorne detalhes da exceção nem registre tokens em logs.

## Leitura relacionada

- [.NET 10.0.7 sai fora de banda para corrigir CVE-2026-40372 no ASP.NET Core Data Protection](/pt-br/2026/04/dotnet-10-0-7-oob-cve-2026-40372-dataprotection/) cobre uma falha de validação HMAC no mesmo stack, e por que você quer seu conjunto de chaves corrigido.
- [Como implementar refresh tokens no ASP.NET Core Identity](/pt-br/2026/04/how-to-implement-refresh-tokens-in-aspnetcore-identity/) se apoia no Data Protection para o mesmo pipeline de criptografia.
- [Formulários Blazor com SSR estático ganham validação do lado do cliente no .NET 11 Preview 5](/pt-br/2026/06/blazor-static-ssr-client-side-validation-dotnet-11-preview-5/) é onde os tokens de antiforgery aparecem em formulários Blazor renderizados estaticamente.
- [Como persistir estado através do limite de renderização estático-para-interativo do Blazor no .NET 11](/pt-br/2026/06/how-to-persist-state-across-the-blazor-static-to-interactive-render-boundary-in-dotnet-11/) trata da classe relacionada de bugs de "estado perdido através de um limite".

## Fontes

- [Proteção antiforgery no ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery?view=aspnetcore-11.0)
- [Configure ASP.NET Core Data Protection](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/overview?view=aspnetcore-11.0) - as APIs exatas `PersistKeysTo*`, `ProtectKeysWith*` e `SetApplicationName` e os nomes de pacotes.
- [Key storage providers in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/implementation/key-storage-providers?view=aspnetcore-11.0) - provedores de sistema de arquivos, Azure Blob, Redis e EF Core.
- [Data Protection key management and lifetime](https://learn.microsoft.com/en-us/aspnet/core/security/data-protection/configuration/default-settings?view=aspnetcore-11.0) - tempo de vida padrão de 90 dias e locais de armazenamento padrão.
- [dotnet/aspnetcore #47185: The antiforgery token could not be decrypted](https://github.com/dotnet/aspnetcore/issues/47185) - relatos do mundo real e orientação dos mantenedores.
