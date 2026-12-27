---
title: "Исправление: The SSL connection could not be established с HttpClient"
description: "Как выяснить причину сбоя TLS в HttpClient и проверить URL, сертификат и настройки сервера, не отключая штатные проверки HTTPS."
pubDate: 2026-06-13
updatedDate: 2026-12-27
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "httpclient"
lang: "ru"
translationOf: "2026/06/fix-the-ssl-connection-could-not-be-established-with-httpclient"
translatedBy: "claude"
translationDate: 2026-06-13
---

**Оставьте включёнными штатные проверки HTTPS.** Они помогают убедиться, что клиент подключается к нужному серверу. Сначала сравните URL с адресом HTTPS из документации сервиса. Если адрес верный, сведения об ошибке помогут администратору определить, где искать проблему.

## Ошибка в контексте

`HttpRequestException: The SSL connection could not be established, see inner exception.`

Начиная с .NET 8 свойство `HttpRequestException.HttpRequestError` помогает определить, на каком этапе произошёл сбой. Значение `SecureConnectionError` указывает на сбой во время рукопожатия TLS. Причину ещё предстоит выяснить.

Посмотрите значение `InnerException` в локальном отладчике. Вложенное исключение `AuthenticationException` может содержать дополнительные сведения. Текст сообщения зависит от платформы, а список ошибок сертификата может отсутствовать. Не стройте логику приложения на разборе этого текста.

## Почему это происходит

Если в диагностических данных есть `SslPolicyErrors`, учитывайте **все установленные флаги**. Например, сертификат может быть выдан для другого узла, а у промежуточного сертификата в той же цепочке может истечь срок действия.

- `RemoteCertificateNameMismatch` означает, что сертификат не соответствует имени запрошенного узла. В цепочке при этом тоже могут быть ошибки.
- `RemoteCertificateChainErrors` означает, что при проверке цепочки обнаружена хотя бы одна проблема. Например, истёк срок действия сертификата, отсутствует промежуточный сертификат или система не доверяет корневому сертификату.
- `RemoteCertificateNotAvailable` означает, что сертификат удалённой стороны был недоступен для проверки. Из этого ещё не следует, что выбран неверный порт.

## Минимальное воспроизведение

Этот консольный пример для .NET 8 и более поздних версий создаёт исключение в памяти. Даже без вложенного исключения программа выводит `True`. Если в конструкторе заменить `SecureConnectionError` на `NameResolutionError`, результатом будет `False`. Так можно проверить классификацию ошибок без подключения к сети.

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

## Исправление в деталях

### Проверьте адрес сервиса и сертификат

Сверьте схему, имя узла и порт с документацией сервиса. Исправьте опечатку в URL или ошибочно указанный псевдоним узла. Не перенаправляйте запрос на другой узел лишь потому, что его имя есть в сертификате.

Если адрес верный, попросите администратора сервиса проверить, какой сертификат сервер или обратный прокси выбирает для этого узла. При необходимости перевыпустите сертификат, указав нужное DNS-имя в расширении Subject Alternative Name (SAN). Если к сервису обращаются по IP-адресу, добавьте его в SAN как запись типа IP.

### Проверьте цепочку и настройки HTTPS

При ошибках цепочки проверьте системное время. Попросите администратора сверить сроки действия сертификатов, заменить просроченный сертификат сервера и настроить отправку недостающих промежуточных сертификатов. Если используется внутренний удостоверяющий центр или управляемый контейнер, уточните у администратора этой среды, какая политика доверия в ней принята.

Если сертификат был недоступен, попросите администратора убедиться, что сервер принимает HTTPS-соединения на нужном порту и для этой точки подключения настроен сертификат. Если данных о флагах нет, сообщите время сбоя, чтобы администратор мог свериться с журналами сервера. Несовместимость версий TLS или наборов шифров — лишь одна из возможных причин. Пусть платформа сама согласует параметры TLS.

### Проверьте локальную среду разработки ASP.NET Core

Команда `dotnet dev-certs https --check` проверяет, есть ли у текущего пользователя действительный сертификат для локальной разработки. Она не создаёт сертификаты и не меняет настройки доверия. Даже после успешной проверки нужно уточнить, доверяет ли клиент этому сертификату и предъявляет ли его приложение. Проверьте настройки HTTPS приложения. Если сертификат отсутствует или недействителен, следуйте инструкциям вашей команды по настройке среды.

### Защитите данные запросов при диагностике

Используйте `IsTlsFailure` с имеющимся экземпляром `HttpClient`. Метод рассчитан на стандартные директивы `using` консольного проекта. Он записывает в журнал только фиксированную категорию ошибки и повторно выбрасывает исходное исключение. Освободить ресурсы полученного ответа должен вызывающий код.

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

Проверьте также, что записывает в журнал вызывающий код. Не включайте в журналы и обращения в поддержку полные тексты исключений, URL, параметры строки запроса, заголовки, учётные данные и тела запросов. Для начала сообщите администратору время сбоя, версию среды выполнения, операционную систему и категорию ошибки.

## Подводные камни и варианты

- **В браузере запрос проходит, а в контейнере нет?** Настройки и доступные промежуточные сертификаты могут различаться. Успех в одной среде не гарантирует, что в другой среде система доверяет сертификату.
- **Возникло исключение `OperationCanceledException`?** Отдельно проверьте, не отменил ли запрос вызывающий код и не истекло ли время ожидания. Ни то ни другое само по себе не указывает на ошибку сертификата.

## Связанные материалы

- [Тайм-ауты и отмена запросов в HttpClient](/ru/2026/05/fix-taskcanceledexception-a-task-was-canceled-httpclient/)
- [Сравнение HttpClient, HttpClientFactory и Refit](/ru/2026/05/httpclient-vs-httpclientfactory-vs-refit/)
- [Модульное тестирование HttpClient с подменой обработчика](/ru/2026/04/how-to-unit-test-code-that-uses-httpclient/)
- [Глобальная обработка исключений в ASP.NET Core 11](/ru/2026/04/how-to-add-a-global-exception-filter-in-aspnetcore-11/)

## Источники

Microsoft Learn

- [`SslPolicyErrors`](https://learn.microsoft.com/en-us/dotnet/api/system.net.security.sslpolicyerrors) · [`X509ChainStatusFlags`](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.x509certificates.x509chainstatusflags)
- [Правило CA5359 о проверке сертификатов](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca5359) · [Рекомендации по работе с TLS](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-best-practices)
- [`HttpRequestError`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequesterror) · [Конструкторы `HttpRequestException`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httprequestexception.-ctor) · [`HttpClient.SendAsync`](https://learn.microsoft.com/en-us/dotnet/api/system.net.http.httpclient.sendasync)
- [Ошибки проверки подлинности в `SslStream`](https://learn.microsoft.com/en-us/dotnet/core/extensions/sslstream-troubleshooting) · [Имена в сертификатах для IP-адресов](https://learn.microsoft.com/en-us/dotnet/standard/security/cross-platform-cryptography)
- [Параметры `dotnet dev-certs`](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-dev-certs) · [Конфиденциальные данные в журналах](https://learn.microsoft.com/en-us/dotnet/core/extensions/data-redaction)
