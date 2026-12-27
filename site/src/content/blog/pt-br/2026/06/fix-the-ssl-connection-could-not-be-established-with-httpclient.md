---
title: "Correção: The SSL connection could not be established com HttpClient"
description: "Investigue falhas de TLS no HttpClient. Confira a URL, o certificado e a configuração do servidor sem desativar a validação de HTTPS da plataforma."
pubDate: 2026-06-13
updatedDate: 2026-12-27
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "httpclient"
lang: "pt-br"
translationOf: "2026/06/fix-the-ssl-connection-could-not-be-established-with-httpclient"
translatedBy: "claude"
translationDate: 2026-06-13
---

**Mantenha a validação de HTTPS da plataforma ativada.** É assim que o cliente verifica a identidade do servidor. Primeiro, compare a URL com o endereço HTTPS informado na documentação do serviço. Se o endereço estiver correto, use os detalhes do erro para identificar se o responsável pelo serviço deve corrigir o certificado, a cadeia ou a configuração do servidor.

## O erro em contexto

`HttpRequestException: The SSL connection could not be established, see inner exception.`

A partir do .NET 8, `HttpRequestException.HttpRequestError` pode indicar em que etapa ocorreu a falha. `SecureConnectionError` significa que o handshake de TLS falhou. A causa ainda precisa ser investigada.

Examine `InnerException` no depurador local. Talvez haja uma `AuthenticationException` com mais detalhes. O texto da mensagem varia de uma plataforma para outra e nem sempre lista os erros de certificado. Evite usar esse texto para tomar decisões no código.

## Por que isso acontece

Se o diagnóstico incluir `SslPolicyErrors`, considere **todos os sinalizadores ativos**. Por exemplo, o certificado pode ter sido emitido para outro host e, ao mesmo tempo, um certificado intermediário da cadeia pode estar vencido.

- `RemoteCertificateNameMismatch` indica que o certificado não corresponde ao host solicitado. A cadeia também pode apresentar erros.
- `RemoteCertificateChainErrors` indica que a validação da cadeia detectou um ou mais problemas. Entre as causas possíveis estão um certificado vencido, a falta de um certificado intermediário ou uma raiz em que o sistema não confia.
- `RemoteCertificateNotAvailable` indica que não havia um certificado remoto disponível para validação. Isso, por si só, não prova que a porta esteja errada.

## Reprodução mínima

Este exemplo de console para .NET 8 ou posterior simula a exceção em memória. Ele exibe `True` mesmo sem uma exceção interna. Se você trocar `SecureConnectionError` por `NameResolutionError` no construtor, o resultado será `False`. Assim, você testa a classificação do erro sem abrir uma conexão.

```csharp
using System;
using System.Net.Http;

var error = new HttpRequestException(
    HttpRequestError.SecureConnectionError);

Console.WriteLine(IsTlsFailure(error));

static bool IsTlsFailure(
    HttpRequestException ex) =>
    ex.HttpRequestError ==
    HttpRequestError.SecureConnectionError;
```

## A correção, em detalhe

### Confira o endereço do serviço e o certificado

Compare o esquema, o host e a porta com os dados da documentação do serviço. Corrija erros de digitação ou um alias usado por engano na URL. Não redirecione a solicitação para outro host só porque o nome dele aparece no certificado.

Se o endereço estiver correto, peça ao responsável pelo serviço que verifique qual certificado o servidor ou o proxy reverso seleciona para esse host. Se necessário, solicite a reemissão do certificado com o nome DNS previsto entre os nomes alternativos da entidade (SAN). Se o serviço for acessado por IP, inclua esse endereço em uma entrada SAN do tipo IP.

### Verifique a cadeia e a configuração de HTTPS

Se houver erros na cadeia, confira o relógio do sistema. Peça ao responsável pelo servidor que confira os períodos de validade, renove o certificado do servidor se estiver vencido e configure o envio dos certificados intermediários que faltam. No caso de uma autoridade certificadora privada ou de um contêiner gerenciado, consulte o administrador responsável sobre a política de confiança aprovada para o ambiente.

Se não havia certificado disponível, peça ao responsável que confirme se a porta prevista atende a conexões HTTPS e se há um certificado configurado para ela. Se não houver informações sobre os sinalizadores, informe o horário da falha para que ele consulte os logs do servidor. Uma incompatibilidade de versões do TLS ou de conjuntos de criptografia é apenas uma possibilidade. Deixe a negociação a cargo da plataforma.

### Verifique o ambiente local do ASP.NET Core

Para o desenvolvimento local, `dotnet dev-certs https --check` verifica se o usuário atual tem um certificado de desenvolvimento válido. O comando não cria certificados nem altera as configurações de confiança. Mesmo se a verificação passar, ainda é preciso confirmar se o cliente confia nesse certificado e se a aplicação o apresenta. Confira a configuração de HTTPS da aplicação. Se o certificado estiver ausente ou inválido, siga as instruções de configuração da sua equipe.

### Proteja os dados das solicitações

Reutilize `IsTlsFailure` com o `HttpClient` que você já usa. Este método usa as importações padrão de um projeto de console, registra apenas uma categoria fixa e relança a exceção original. Cabe ao código que chama o método liberar os recursos da resposta.

```csharp
static async Task<HttpResponseMessage> SendAsync(
    HttpClient client,
    HttpRequestMessage request,
    CancellationToken token)
{
    try
    {
        return await client.SendAsync(
            request, token);
    }
    catch (HttpRequestException ex)
        when (IsTlsFailure(ex))
    {
        Console.Error.WriteLine(
            "SecureConnectionError");
        throw;
    }
}
```

Verifique também o que o código que chama o método registra. Não inclua exceções completas, URLs, parâmetros de consulta, cabeçalhos, credenciais ou corpos de solicitações em logs ou chamados de suporte. Para começar, informe ao administrador o horário da falha, a versão do runtime, o sistema operacional e a categoria do erro.

## Armadilhas e variantes

- **Funciona no navegador e falha no contêiner?** A configuração e os certificados intermediários disponíveis podem variar. O sucesso em um ambiente não garante que o outro confie no certificado.
- **Recebeu uma `OperationCanceledException`?** Verifique separadamente se o código que fez a solicitação a cancelou ou se o tempo limite foi atingido. Nenhuma dessas situações comprova um problema no certificado.

## Leituras relacionadas

- [Tempos limite e cancelamentos no HttpClient](/pt-br/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/)
- [Comparação entre HttpClient, HttpClientFactory e Refit](/pt-br/2026/05/httpclient-vs-httpclientfactory-vs-refit/)
- [Testes de unidade do HttpClient com um manipulador simulado](/pt-br/2026/04/how-to-unit-test-code-that-uses-httpclient/)
- [Tratamento global de exceções no ASP.NET Core 11](/pt-br/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/)

## Fontes

Microsoft Learn

- [`SslPolicyErrors`](https://learn.microsoft.com/en-us/dotnet/api/system.net.security.sslpolicyerrors) · [`X509ChainStatusFlags`](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.x509certificates.x509chainstatusflags)
- [CA5359 sobre a validação de certificados](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca5359) · [Práticas recomendadas para TLS](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-best-practices)
- [`HttpRequestError`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequesterror) · [Construtores de `HttpRequestException`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequestexception.-ctor) · [`HttpClient.SendAsync`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpclient.sendasync)
- [Problemas de autenticação no `SslStream`](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-troubleshooting) · [Nomes de certificado para endereços IP](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography)
- [Opções de `dotnet dev-certs`](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-dev-certs) · [Dados confidenciais em logs](https://learn.microsoft.com/en-us/dotnet/core/extensions/data-redaction)
