---
title: "Fix: Type 'ParseErrorLogger' not found in a retrofit .g.dart file"
description: "Import package:retrofit/retrofit.dart instead of http.dart or dio.dart. If the import is right, the app is resolving a retrofit version older than 4.2.0."
pubDate: 2026-12-23
template: error-page
tags:
  - "errors"
  - "dart"
  - "flutter"
  - "retrofit"
  - "dio"
  - "build-runner"
---

Open the file that declares your `@RestApi()` class (not the `.g.dart` file) and import `package:retrofit/retrofit.dart` instead of `package:retrofit/http.dart` or `package:retrofit/dio.dart`. You do not need to regenerate anything. If that import is already there, the app you are building resolves a `retrofit` version older than 4.2.0, where `ParseErrorLogger` does not exist: run `dart pub upgrade retrofit` in the app, not in the package that holds the API classes.

Everything below was run on macOS with Dart 3.12.2, dio 5.11.1, retrofit 4.1.0 to 4.10.0 and retrofit_generator 10.1.4 and 10.3.4. The repros are plain Dart packages run on the Dart VM, not a Flutter app on a device.

## What the error looks like from the compiler and the analyzer

The compiler, which is what `flutter run`, `flutter build` and `dart run` show you, prints two errors for the same line:

```text
lib/cart_api.g.dart:21:9: Error: Type 'ParseErrorLogger' not found.
  final ParseErrorLogger? errorLogger;
        ^^^^^^^^^^^^^^^^
lib/cart_api.g.dart:21:9: Error: 'ParseErrorLogger' isn't a type.
  final ParseErrorLogger? errorLogger;
        ^^^^^^^^^^^^^^^^
```

`dart analyze` and your editor word it differently:

```text
error - lib/cart_api.g.dart:21:9 - Undefined class 'ParseErrorLogger'. - undefined_class
```

If the editor shows nothing and only the build fails, look at `analysis_options.yaml`. Many projects exclude generated code:

```yaml
analyzer:
  exclude:
    - "**/*.g.dart"
```

With that exclusion in the repro, `dart analyze` printed `No issues found!` while `dart run` still failed with the error above. The build is the one telling the truth.

## Why the generated file cannot see ParseErrorLogger

Since version 8.2.0, `retrofit_generator` adds an `errorLogger` field of type `ParseErrorLogger?` to every client it generates, whether you use it or not. Two things have to be true for that line to compile.

**The type must be imported by your file.** A `.g.dart` file starts with `part of 'cart_api.dart';`. A part file like this one has no imports of its own. It uses the ones from the library it belongs to. `ParseErrorLogger` lives in `package:retrofit/error_logger.dart`, and only the `retrofit.dart` umbrella library re-exports it. `http.dart` gives you `@RestApi`, `@GET` and `@Path`, so your own code looks complete, but the generated code is not.

**The type must exist in the resolved package.** `ParseErrorLogger` was added in retrofit 4.2.0. In 4.1.0 there is no `error_logger.dart` at all, so no import can help.

## A minimal client that fails to compile

```yaml
# pubspec.yaml - Dart 3.12.2
name: lab_a
publish_to: none
environment:
  sdk: ^3.9.0
dependencies:
  dio: ^5.9.0
  retrofit: ^4.10.0
dev_dependencies:
  build_runner: ^2.10.0
  retrofit_generator: ^10.3.4
```

```dart
// lib/cart_api.dart - retrofit 4.10.0, retrofit_generator 10.3.4
import 'package:dio/dio.dart';
import 'package:retrofit/http.dart'; // the problem

part 'cart_api.g.dart';

@RestApi()
abstract class CartApi {
  factory CartApi(Dio dio, {String? baseUrl}) = _CartApi;

  @GET('/cart/{id}')
  Future<Map<String, int>> getCart(@Path('id') int id);
}
```

`dart run build_runner build` succeeds without a warning. The generator reads the annotations and writes its output, it does not check that the result compiles. The failure only appears when something compiles `cart_api.g.dart`.

## Fix 1: import the retrofit.dart umbrella library

```dart
// lib/cart_api.dart - retrofit 4.10.0
import 'package:dio/dio.dart';
import 'package:retrofit/retrofit.dart';

part 'cart_api.g.dart';
```

I swapped only the import and left the generated file untouched. These are the results:

| Imports in `cart_api.dart` | Result |
| --- | --- |
| `retrofit/http.dart` | `Type 'ParseErrorLogger' not found` |
| `retrofit/dio.dart` and `retrofit/http.dart` | `Type 'ParseErrorLogger' not found` |
| `retrofit/retrofit.dart show RestApi, GET, Path` | `Type 'ParseErrorLogger' not found` |
| `retrofit/retrofit.dart hide ParseErrorLogger` | `Type 'ParseErrorLogger' not found` |
| `retrofit/http.dart` and `retrofit/error_logger.dart` | compiles |
| `retrofit/retrofit.dart` | compiles |

The `show` row is easy to miss. The import path is correct, but the combinator filters out a name that only the generated code needs. If your team insists on `show`, add `ParseErrorLogger` to the list, and expect the generator to need more names later.

## Fix 2: the API classes live in a shared package

This is the situation in [the Stack Overflow question about this error](https://stackoverflow.com/questions/79510490): the retrofit files moved to a separate package, that package is clean in the editor, and the app that depends on it fails to build.

The cause is easy to reproduce. The shared package has a loose runtime constraint and an up-to-date generator:

```yaml
# shared/pubspec.yaml
name: shared_data
environment:
  sdk: ^3.9.0
dependencies:
  dio: ^5.0.0
  retrofit: ^4.0.0
dev_dependencies:
  build_runner: ^2.10.0
  retrofit_generator: ^10.3.4
```

Opened on its own, it resolves retrofit 4.10.0, because `retrofit_generator` 10.3.4 requires `retrofit: ^4.10.0`. The app is different. [Pub ignores the dev dependencies of packages you depend on](https://dart.dev/tools/pub/dependencies#dev-dependencies), so the generator's requirement never reaches it. All the app sees is `^4.0.0`, and its existing `pubspec.lock` already holds 4.1.0. That satisfies every constraint, so pub keeps it:

```text
$ dart pub deps --style=compact | grep '^- retrofit'
- retrofit 4.1.0 [dio meta]

$ dart run bin/main.dart
../shared/lib/cart_api.g.dart:21:9: Error: Type 'ParseErrorLogger' not found.
```

The path in the error points into the shared package, but the wrong version is in the app. There are two changes to make.

1. In the **app**, move the locked version forward:

   ```bash
   dart pub upgrade retrofit
   ```

   In the repro this printed `> retrofit 4.10.0 (was 4.1.0)` and the app ran. If the app pins an exact version such as `retrofit: 4.1.0`, the command reports `No dependencies changed.` and you have to edit the constraint first.

2. In the **shared package**, state the version that the checked-in generated code really needs:

   ```yaml
   # shared/pubspec.yaml
   dependencies:
     retrofit: ^4.10.0
   ```

   Now a stale app cannot get into this state. An app with `retrofit: ^4.1.0` and 4.1.0 in its lock file was moved to 4.10.0 by a plain `dart pub get`. An app pinned to `retrofit: 4.1.0` fails at resolution with a message that names the conflict, which is much easier to act on than a missing type.

The second change is the one that lasts. Generated code is part of your package's source, so the lower bound on `retrofit` should be at least the one your generator version requires.

### Removing retrofit from the app is not a reliable fix

The accepted answer to that question is to comment out `retrofit` in the main project's `pubspec.yaml` and build once. The author says they are not sure why it worked. In this repro it did not:

```text
retrofit 4.1.0 (from direct dependency to transitive dependency) (4.10.0 available)
```

The package is still needed through `shared_data`, and pub kept the locked 4.1.0, so the same error came back. That held for both `^4.1.0` and an exact `4.1.0`. Their project may have had another factor in play, but `dart pub upgrade retrofit` targets the version directly.

### Check for overrides too

Within a single package, pub normally prevents the mismatch. Asking for retrofit 4.1.0 next to retrofit_generator 10.3.4 fails with `version solving failed`. A `dependency_overrides` entry switches that check off: with `retrofit: 4.1.0` overridden, `dart pub get` succeeded and printed only `! retrofit 4.1.0 (overridden)`. Look for an override in `pubspec.yaml` and in any [`pubspec_overrides.yaml` in your monorepo](/2026/11/what-is-pubspec-overrides-yaml-and-when-should-i-use-it-in-a-flutter-monorepo/).

## The type is found, but the logError call does not compile

Once `ParseErrorLogger` resolves you may hit a second mismatch, because the signature of `logError` changed twice in patch releases:

- up to 4.9.0: `logError(error, stackTrace, options)`
- 4.9.1: a required fourth positional parameter, `Response response`
- 4.9.2 and later: an optional named parameter, `{Response? response}`

The generator changed its output in step. I compiled the three forms of the call against each runtime version. The first and third forms are actual output from 10.1.4 and 10.3.4. The middle one is the call from the 10.2.0 generator source put into the same file, because that generator did not build in this environment.

| Call in `.g.dart` | retrofit 4.9.0 | 4.9.1 | 4.9.2 and 4.10.0 |
| --- | --- | --- | --- |
| `logError(e, s, _options)`, generator 10.1.4 and older | compiles | too few arguments | compiles |
| `logError(e, s, _options, _result)`, generator 10.2.0 | too many arguments | compiles | too many arguments |
| `logError(e, s, _options, response: _result)`, generator 10.2.1 and newer | no parameter `response` | too few arguments | compiles |

Avoid retrofit 4.9.1 and retrofit_generator 10.2.0. They only work with each other. The breaking change was reported in [issue #862](https://github.com/trevorwang/retrofit.dart/issues/862) and 4.9.2 followed. The simplest target today is retrofit 4.10.0 with retrofit_generator 10.3.4, followed by a rebuild:

```bash
dart pub upgrade retrofit retrofit_generator
dart run build_runner build
```

### Your own ParseErrorLogger class needs the new parameter

The retrofit changelog says the optional parameter lets existing implementations without it continue to work. That is true for existing *calls*, but not for classes that implement the interface. A three-parameter `logError` compiled against 4.9.0 and failed against 4.9.2 and 4.10.0 with `invalid_override`, because a Dart override must accept every named parameter of the method it overrides. Add `{Response? response}` to your method.

## What errorLogger is for, and how to pass one

Since the field is generated anyway, it is worth knowing what it does. It is called when the HTTP request succeeded but turning the body into your model threw. To use it, declare the parameter on the factory and rebuild:

```dart
// lib/cart_api.dart - retrofit 4.10.0, retrofit_generator 10.3.4
import 'package:dio/dio.dart';
import 'package:retrofit/retrofit.dart';

part 'cart_api.g.dart';

class Cart {
  Cart(this.id, this.total);
  factory Cart.fromJson(Map<String, dynamic> json) =>
      Cart(json['id'] as int, json['total'] as double);
  final int id;
  final double total;
}

@RestApi()
abstract class CartApi {
  factory CartApi(
    Dio dio, {
    String? baseUrl,
    ParseErrorLogger? errorLogger,
  }) = _CartApi;

  @GET('/cart/{id}')
  Future<Cart> getCart(@Path('id') int id);
}
```

```dart
// retrofit 4.9.2 or later
class ConsoleParseLogger implements ParseErrorLogger {
  @override
  void logError(
    Object error,
    StackTrace stackTrace,
    RequestOptions options, {
    Response? response,
  }) {
    print('PARSE ${options.method} ${options.uri.path} '
        'status=${response?.statusCode} body=${response?.data} -> $error');
  }
}
```

I ran this against a local `HttpServer` that returns a valid cart for id 1, a cart whose `total` is a string for id 2, and a 500 for id 3:

```text
cart 1 total 9.99
PARSE GET /cart/2 status=200 body={id: 2, total: 9.99} -> type 'String' is not a subtype of type 'double' in type cast
cart 2 threw _TypeError
cart 3 threw DioException
```

The logger saw only the parse failure. The 500 never reached it, because the generated `try` block starts after the request completes, so keep a dio interceptor for transport and status errors. The original exception is still rethrown after logging. Log the body with care in production, since it can contain personal data.

If you never pass a logger, the field stays `null` and nothing changes at runtime. Do not delete it from the `.g.dart` file by hand: the next build puts it back.

## Which cause you have, in two checks

1. Run `dart pub deps --style=compact | grep '^- retrofit'` in the project that fails to **build**. Anything below 4.2.0 means Fix 2.
2. If the version is fine, look at the imports in the file named after `part of` in the generated file. Anything other than a plain `package:retrofit/retrofit.dart` import means Fix 1.

Running `build_runner clean` or `flutter clean` addresses neither cause. Both a correct and a broken setup produce the same generated line.

## Related

- [Fix: version solving failed in pubspec.yaml](/2026/05/fix-version-solving-failed-in-pubspec-yaml/), for when raising the retrofit constraint exposes a real conflict.
- [Fix: Missing concrete implementation of getter after upgrading to Freezed 3](/2026/12/fix-missing-concrete-implementation-of-getter-freezed-3/), another error that appears in generated code but starts in your own file.
- [What is the depend_on_referenced_packages lint in Dart?](/2026/10/what-is-the-depend-on-referenced-packages-lint-in-dart/), on why the app should not import packages it only gets transitively.
- [Fix: pubspec.lock modified after flutter upgrade](/2026/10/fix-pubspec-lock-modified-after-flutter-upgrade-or-switching-flutter-versions/), for how pub decides which locked versions to keep.
- [Fix: type 'Null' is not a subtype of type in Dart](/2026/07/fix-type-null-is-not-a-subtype-of-type-in-dart/), a typical parse failure for an `errorLogger` to catch.

## Sources

- [retrofit changelog](https://pub.dev/packages/retrofit/changelog) and [retrofit_generator changelog](https://pub.dev/packages/retrofit_generator/changelog) on pub.dev. The version where the type appears was checked in the published 4.1.0 and 4.2.0 archives, and the generator change in 8.1.2 and 8.2.0.
- [retrofit.dart issue #722](https://github.com/trevorwang/retrofit.dart/issues/722) and [issue #715](https://github.com/trevorwang/retrofit.dart/issues/715), where the import fix was first posted.
- [retrofit.dart issue #862](https://github.com/trevorwang/retrofit.dart/issues/862) on the 4.9.1 breaking change.
- [Dart documentation on dev dependencies](https://dart.dev/tools/pub/dependencies#dev-dependencies).
- [Stack Overflow question 79510490](https://stackoverflow.com/questions/79510490).
