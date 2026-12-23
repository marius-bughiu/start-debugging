---
title: "Fix: Missing concrete implementation of 'getter _$State.field' after upgrading to Freezed 3"
description: "Freezed 3 needs a modifier on classes with factory constructors. Write abstract class for one constructor and sealed class for a union, then rebuild."
pubDate: 2026-12-23
template: error-page
tags:
  - "errors"
  - "dart"
  - "flutter"
  - "freezed"
  - "bloc"
  - "build-runner"
---

If the analyzer reports `Missing concrete implementation of 'getter _$CounterState.count'` on a `@freezed` class, you are on Freezed 3.0.0 or later and the class has no modifier. Change `class CounterState with _$CounterState` to `abstract class CounterState with _$CounterState`. If the class is a union with several `factory` constructors, use `sealed class` instead. Then run `dart run build_runner build`. Do not implement the getter yourself, and do not go looking for a broken build: the generated file is correct.

There is one trap. A union whose cases share no field gives **no error at all** after the upgrade, so fixing only what the analyzer lists leaves those classes unmigrated.

Everything below was run on macOS 27.0.1 with Dart 3.12.2, comparing freezed 2.5.8, 3.0.6 and 3.2.5. Freezed 4 needs Dart 3.13, which was not available on this machine, so statements about 4.0.3 come from its published source and README, not from a run.

## The error in context

This is what `dart analyze` prints on freezed 3.2.5, and what VS Code and Android Studio underline:

```text
error - lib/counter_state.dart:6:7 - Missing concrete implementation of 'getter _$CounterState.count'. Try implementing the missing method, or make the class abstract. - non_abstract_class_inherits_abstract_member
```

The wording changes with the number of fields, which matters if you are searching for the exact text:

```text
Missing concrete implementations of 'getter _$Two.a' and 'getter _$Two.b'.
Missing concrete implementations of 'getter _$Three.a', 'getter _$Three.b', and 'getter _$Three.c'.
Missing concrete implementations of 'getter _$Draft.title' and 'setter _$Draft.title'.
```

The last one is an `@unfreezed` class, where the setter is missing too. If you skip the analyzer and run the program, the compiler says the same thing differently:

```text
lib/counter_state.dart:6:7: Error: The non-abstract class 'CounterState' is missing implementations for these members:
 - _$CounterState.count
```

## Why Freezed 3 needs abstract or sealed

Freezed generates a mixin named `_$CounterState`, and your class mixes it in. What changed is the body of the getters in that mixin.

Freezed 2.5.8 generated a getter with a body that throws:

```dart
// freezed 2.5.8, counter_state.freezed.dart
mixin _$CounterState {
  int get count => throw _privateConstructorUsedError;
```

Freezed 3.2.5 generates a getter with no body:

```dart
// freezed 3.2.5, counter_state.freezed.dart
mixin _$CounterState {

 int get count;
```

A getter without a body is abstract. In Dart, a class that inherits an abstract member and does not implement it must itself be `abstract` or `sealed` (a sealed class is implicitly abstract). The old throwing body satisfied that rule, so a plain `class` compiled.

The real `count` field lives in `_CounterState`, the class your `factory` redirects to. You never create a `CounterState` directly, so making it abstract costs nothing: `const CounterState(count: 0)` still works, because it calls a factory constructor that returns a `_CounterState`.

This is a deliberate breaking change. The [v3 migration guide](https://github.com/rrousselGit/freezed/blob/master/packages/freezed/migration_guide.md) states that classes using the factory constructor now require `sealed` or `abstract`. The abstract getters are also what allow Freezed 3 to support ordinary classes, where you declare the field and it implements the getter. The mixin template in 4.0.3 emits them too, so upgrading further does not remove the requirement.

## Minimal repro with a bloc state class

This is the shape from the [Stack Overflow question](https://stackoverflow.com/questions/79631531) about this error. It is clean on freezed 2.5.8 and fails on 3.0.6 and 3.2.5:

```yaml
# pubspec.yaml, Dart 3.12.2
name: counter
environment:
  sdk: ^3.8.0
dependencies:
  bloc: ^9.0.0
  freezed_annotation: ^3.1.0
dev_dependencies:
  build_runner: any
  freezed: 3.2.5
```

```dart
// lib/counter_state.dart, freezed 3.2.5 - does not compile
import 'package:freezed_annotation/freezed_annotation.dart';

part 'counter_state.freezed.dart';

@freezed
class CounterState with _$CounterState {
  const factory CounterState({required int count}) = _CounterState;

  factory CounterState.initial() => const CounterState(count: 0);
}
```

`dart run build_runner build` succeeds here and writes its output. That is why the error is confusing: the generator is happy, and only the analyzer and the compiler complain. Rerunning the build does not help, and neither does deleting the generated files, because they are regenerated with the same abstract getter.

`bloc` plays no part in it. The state class just tends to be the first Freezed class people open.

## The fix, step by step

**1. Add the modifier.** One redirecting factory gets `abstract`:

```dart
// freezed 3.2.5, Dart 3.12.2
@freezed
abstract class CounterState with _$CounterState {
  const factory CounterState({required int count}) = _CounterState;

  factory CounterState.initial() => const CounterState(count: 0);
}
```

`CounterState.initial()` does not count as a second case. It has a body (`=>`) instead of redirecting to a generated class with `=`.

Two or more redirecting factories get `sealed`:

```dart
// freezed 3.2.5, Dart 3.12.2
@freezed
sealed class LoadState with _$LoadState {
  const factory LoadState.loading() = Loading;
  const factory LoadState.data(int value) = Data;
  const factory LoadState.failed(String message) = Failed;
}
```

**2. Rebuild.**

```bash
dart run build_runner build
```

For `CounterState` the generated file was byte-identical before and after the change, so the red squiggle goes away as soon as you save. For unions the output does differ slightly (the generated `map` and `when` helpers drop a fallback case once the class is sealed), so rebuild anyway.

Most answers add `--delete-conflicting-outputs`. On build_runner 2.15.1 that flag does nothing except print `These options have been removed and were ignored: --delete-conflicting-outputs`.

**3. Check.** `dart analyze` should be clean. The repro above, driven by a `Cubit` that calls `emit(state.copyWith(count: state.count + 1))`, then prints `CounterState(count: 1)`.

## abstract or sealed: what each one changes

Both remove the error. They differ in what other files may do with the class, which I checked by compiling each variant:

| Declaration | Compiles on freezed 3.2.5 | Exhaustive `switch` over cases | Can be implemented in another file |
|---|---|---|---|
| `class`, one factory | No | n/a | n/a |
| `class`, union with a shared field | No | n/a | n/a |
| `class`, union with no shared field | **Yes** | **No** | Yes |
| `abstract class` | Yes | No | Yes |
| `sealed class` | Yes | Yes | No |

With an `abstract` union, a `switch` expression that covers every case still fails:

```text
The type 'AbstractUnion' isn't exhaustively matched by the switch cases since it doesn't match the pattern 'AbstractUnion()'.
```

So `sealed` is the right default for unions. For a single-constructor class `sealed` gains you nothing and takes something away: a hand-written fake in a test file (`class FakeState implements CounterState`) stops compiling, with `The class 'CounterS' can't be extended, implemented, or mixed in outside of its library because it's a sealed class`. Use `abstract` there.

## The union that never reports the error

Freezed only puts a getter in the mixin when **every** case has that field. `LoadState` above has no field common to all three cases, so its mixin has no abstract getters, and a plain `class LoadState` compiles on Freezed 3 without a word.

In my test file with six unmigrated classes, the analyzer flagged five. The sixth was `LoadState`. You find out later, when you replace `when` with a `switch` and it is not exhaustive. Search for these yourself instead of relying on the error list.

## Fixing a whole codebase with a script

`dart fix --dry-run` answers `Nothing to fix!` for this error, so there is no built-in bulk fix. This script adds the modifier based on the number of redirecting factories, including the silent unions:

```dart
// Dart 3.12.2, for sources written for freezed 2.x
import 'dart:io';

void main(List<String> args) {
  final write = args.contains('--write');
  // @freezed / @unfreezed / @Freezed(...), then any other annotations or
  // comments, then a class with no modifier, up to a "}" in column 0.
  final decl = RegExp(
    r'^(@(?:un)?freezed\b|@Freezed\()((?:(?!^\}|^(?:\w+ )*class ).*\n)*?)class (\w+)([\s\S]*?^\})',
    multiLine: true,
  );
  for (final file in Directory('lib').listSync(recursive: true).whereType<File>()) {
    if (!file.path.endsWith('.dart') ||
        file.path.endsWith('.freezed.dart') ||
        file.path.endsWith('.g.dart')) {
      continue;
    }
    final before = file.readAsStringSync();
    final after = before.replaceAllMapped(decl, (m) {
      final name = m[3]!;
      // Redirecting factories: factory Name(...) = Target;
      final cases = RegExp(
        'factory $name\\b[^;]*?\\)\\s*=(?!>)\\s*[^;(]+;',
      ).allMatches(m[4]!).length;
      if (cases == 0) return m[0]!; // plain class syntax, leave it alone
      final modifier = cases == 1 ? 'abstract' : 'sealed';
      print('${file.path}: $modifier class $name ($cases)');
      return '${m[1]}${m[2]}$modifier class $name${m[4]}';
    });
    if (write && after != before) file.writeAsStringSync(after);
  }
}
```

Save it as `tool/freezed3_modifiers.dart`, commit your work, and run it. The first command only lists the changes:

```bash
dart run tool/freezed3_modifiers.dart
```

```bash
dart run tool/freezed3_modifiers.dart --write
```

```text
lib/many.dart: abstract class Two (1)
lib/many.dart: sealed class LoadState (3)
lib/many.dart: sealed class Shared (2)
lib/tricky.dart: abstract class Box (1)
lib/tricky.dart: abstract class Draft (1)
lib/tricky.dart: sealed class Page (2)
lib/counter_state.dart: abstract class CounterState (1)
```

That is an excerpt: it changed 10 classes in the test project, after which `dart analyze` reported no issues, and a second run found nothing left to do. The test files include generics, multi-line parameter lists, `@Freezed(...)` with arguments, an already migrated class and a plain class that must be left alone. It is a regular expression, not a parser. It expects `dart format` style, with the closing `}` of the class in the first column, and it only reads `lib/`. Review the diff.

## Variants and lookalikes

**The class has normal fields and no `factory`.** Freezed 3 also supports ordinary classes, and those need no modifier. The field implements the getter:

```dart
// freezed 3.2.5
@freezed
class Mixed with _$Mixed {
  const Mixed({required this.count});
  @override
  final int count;
}
```

**The error points at the `.freezed.dart` file.** `Missing concrete implementation of 'NoCtor.hello'` in `nm.freezed.dart` is a different problem. Your class is already `abstract`, but it has a method or getter of its own and no private constructor. Add `const NoCtor._();` so that the generated class extends yours instead of implementing it.

**`The method 'when' isn't defined`.** This is the other half of the v3 change. Freezed 3.0 removed `when` and `map`, and the [changelog](https://pub.dev/packages/freezed/changelog) lists them as added back in 3.1.0. The same source failed on 3.0.6 and compiled on 3.2.5. Upgrade past 3.0.x or use `switch`.

**It works on one machine and fails on another.** Old generated files keep compiling. I put freezed 2.5.8 output next to freezed 3.2.5 and freezed_annotation 3.1.0 without rebuilding, and `dart analyze` found no issues. If you commit `*.freezed.dart`, the error appears only for whoever runs the build first, not for whoever changed `pubspec.yaml`.

**A shared package is still on Freezed 2.** You cannot mix majors across packages in one app. The `freezed` generator is a dev dependency and does not conflict, but `freezed_annotation` is a regular one:

```text
Because every version of v2 from path depends on freezed_annotation ^2.4.4 and app depends on freezed_annotation ^3.1.0, v2 from path is forbidden.
```

You can prepare the shared package first, though. Freezed 2.5.8 built `abstract class` and `sealed class` sources without complaint, so add the modifiers everywhere while still on v2, merge that, and change the version constraints afterwards. More on reading that message in [how to fix "version solving failed" in pubspec.yaml](/2026/05/fix-version-solving-failed-in-pubspec-yaml/).

**You asked for Freezed 4.** On Dart 3.12.2, `freezed: ^4.0.3` does not resolve, because it `requires SDK version >=3.13.0 <4.0.0`. Use `^3.2.5` until you upgrade the SDK. Freezed 4 also drops support for `final` on constructor parameters, which is covered in [the Dart 3.13 "can't have modifier final" error](/2026/09/fix-dart-3-13-cant-have-modifier-final-here-on-parameters/).

## Related

- [Dart records vs Freezed classes](/2026/05/dart-records-vs-freezed-classes/), if you are wondering whether a small class needs Freezed at all.
- [How to serialize a Dart sealed class hierarchy to and from JSON](/2026/10/how-to-serialize-and-deserialize-a-dart-sealed-class-hierarchy-to-and-from-json/), for unions that cross the network.
- [How to run dart fix across a whole repo](/2026/09/how-to-run-dart-fix-across-a-whole-repo-to-apply-flutter-migrations/), for the migrations it does cover.
- [Provider vs Riverpod vs Bloc in 2026](/2026/06/provider-vs-riverpod-vs-bloc-for-flutter-state-management-in-2026/), for where these state classes end up.

## Sources

- [Freezed migration guide, v2 to v3](https://github.com/rrousselGit/freezed/blob/master/packages/freezed/migration_guide.md)
- [Freezed changelog](https://pub.dev/packages/freezed/changelog)
- [Freezed issue 1351](https://github.com/rrousselGit/freezed/issues/1351), where the maintainer confirms the requirement is intentional
- [Dart class modifiers](https://dart.dev/language/class-modifiers)
- [Dart diagnostic: non_abstract_class_inherits_abstract_member](https://dart.dev/tools/diagnostics/non_abstract_class_inherits_abstract_member)
- [Stack Overflow question 79631531](https://stackoverflow.com/questions/79631531)
