---
title: "dio 5.12: Interceptors Can Finally Throw Your Own Exception Type"
description: "dio 5.12.0 adds handler.rejectCustom and DioException.custom, so callers can catch SessionExpired directly. Existing on DioException blocks will not catch it. Plus a connection pool leak fix."
pubDate: 2026-12-28
tags:
  - "flutter"
  - "dart"
  - "dio"
  - "http"
---

[dio 5.12.0](https://github.com/cfug/dio/releases/tag/dio_v5.12.0) landed on pub.dev on December 28, 2026. It closes a [request open since September 2023](https://github.com/cfug/dio/issues/1950): an interceptor can now make `dio.get()` throw your exception instead of a `DioException` with yours buried in `.error`. It also fixes a connection leak that could lock an app out of a host.

## From e.error to a typed catch

Until now, whatever an interceptor rejected with reached the caller as a `DioException`, so every call site had to unwrap it:

```dart
try {
  await dio.get('/orders');
} on DioException catch (e) {
  if (e.error is SessionExpired) redirectToLogin();
}
```

In 5.12.0, reject with `rejectCustom`. Both arguments are positional:

```dart
class SessionExpired implements Exception {}

dio.interceptors.add(InterceptorsWrapper(
  onError: (err, handler) {
    if (err.response?.statusCode == 401) {
      handler.rejectCustom(SessionExpired(), err.requestOptions);
      return;
    }
    handler.next(err);
  },
));

try {
  await dio.get('/orders');
} on SessionExpired {
  redirectToLogin();
}
```

The method exists on the request, response and error handlers. To attach the response, a message or a stack trace, use the longer form: `handler.reject(DioException.custom(error, requestOptions: ..., response: ...))`.

## What to check before you switch

The feature is opt-in, and a plain `handler.reject(DioException(...))` behaves as before. Once you do opt in:

- **`on DioException` no longer catches that failure.** I ran the 401 case against a local server, and `SessionExpired` went straight past an `on DioException` block. Search your call sites before converting an interceptor.
- **Later `onError` interceptors are skipped by default**, as with `reject`. If a logging interceptor sits further down the list, pass `true` as the third argument. It will see a `DioException` whose `isCustom` is `true`.
- **Nested requests throw it too.** If an interceptor sends a token refresh through the same `Dio`, that inner call also throws your type. The [API docs](https://pub.dev/documentation/dio/latest/dio/DioException/DioException.custom.html) say to catch it there and pass it on with `rejectCustom`.

## The connection leak that looked like a slow server

With `HttpClient.maxConnectionsPerHost` set, a request whose `connectTimeout` fired while it was still queuing for a connection leaked that connection. Enough of those and every slot for the host was gone.

I reproduced it with a limit of 1, a 200 ms `connectTimeout`, and one slow request blocking a second. The second timed out on both versions, as it should. Once the slow request had finished, the results split:

| Next requests to the same host | Result |
| --- | --- |
| dio 5.11.1 | `connectionTimeout`, both times |
| dio 5.12.0 | OK, both times |

That check used Dart 3.12.2 on macOS, with each dio version in its own project. If your app stops reaching one host until it restarts, and you cap connections, this is a likely suspect.

## Two more fixes that change behavior

- `receiveTimeout` no longer fires while your own code is the slow part. With a 400 ms timeout and an `await for` body that took 600 ms per chunk, 5.11.1 threw `receiveTimeout` and 5.12.0 read the whole stream. The release notes date this bug to 5.11.1.
- Query parameters now go before a `#fragment` in the path. `/docs#intro` with `page: 2` used to become `/docs#intro?page=2`, which never reached the server as a query. It is now `/docs?page=2#intro`.

```bash
dart pub add dio:^5.12.0
```

If you use `native_dio_adapter`, take [1.8.1](https://github.com/cfug/dio/releases/tag/native_dio_adapter_v1.8.1) as well. It releases native resources when you stop reading a response early, and needs dio 5.12.0 to do so.
