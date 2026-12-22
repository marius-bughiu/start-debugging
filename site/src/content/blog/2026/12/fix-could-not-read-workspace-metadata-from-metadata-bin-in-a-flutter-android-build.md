---
title: "Fix: Could not read workspace metadata from metadata.bin in a Flutter Android build"
description: "Stop the Gradle daemon and delete the one transforms/<hash> folder named in the error. flutter clean cannot fix it. Gradle 9.4 and later repairs the entry itself."
pubDate: 2026-12-22
template: error-page
tags:
  - "errors"
  - "flutter"
  - "android"
  - "gradle"
---

One entry in Gradle's global cache is damaged: its folder exists, but the `metadata.bin` inside it is missing or truncated. Run `./gradlew --stop` in `android/`, delete the whole `<hash>` folder named in the message (not just `metadata.bin`), and build again. `flutter clean` cannot help, because it only touches your project. To stop it coming back, move the Gradle wrapper to 9.4 or later, which rebuilds damaged entries instead of failing.

I reproduced this on macOS with Flutter 3.44.8, AGP 9.0.1 and OpenJDK 17, using a disposable copy of `~/.gradle` and Gradle 9.1.0, 9.5.0 and 9.9.1. Statements about Gradle 8.x come from its source and issue tracker, not from a run.

## The error in context

This is `flutter build apk --debug` on Gradle 9.1.0, with paths shortened to `~`:

```text
FAILURE: Build failed with an exception.

* What went wrong:
Execution failed for task ':app:mergeDebugAssets'.
> Multiple build operations failed.
      Could not read workspace metadata from ~/.gradle/caches/9.1.0/transforms/cb424bdb6e44a5e49041687d4e524877/metadata.bin
      Could not read workspace metadata from ~/.gradle/caches/9.1.0/transforms/cb424bdb6e44a5e49041687d4e524877/metadata.bin

BUILD FAILED in 16s
Gradle task assembleDebug failed with exit code 1
```

A long list does not mean a lot of damage. I broke exactly one folder, and Gradle printed its path eight times. Count the distinct hashes.

The task name is not a clue either. It is just the first task that needed the entry. In this case the folder held the unpacked `androidx.core` AAR.

## Why Gradle cannot read metadata.bin

When a build unpacks an AAR or instruments a jar, Gradle saves the result under `~/.gradle/caches/<gradle version>/transforms/<hash>/`. Each entry looks like this:

```text
cb424bdb6e44a5e49041687d4e524877/
  metadata.bin     # about 110 bytes: origin info plus hashes of the output
  results.bin
  transformed/     # the actual files
```

Before reusing an entry, Gradle reads `metadata.bin` and compares its hashes with the files on disk. Up to Gradle 9.3, an entry whose folder exists but whose metadata cannot be read is a fatal error, not a cache miss. That is why the build fails the same way every time: nothing removes the bad folder.

Several things can leave an entry in that state:

- **A restored CI cache.** [gradle#38075](https://github.com/gradle/gradle/issues/38075) shows both a truncated and a missing `metadata.bin` after a cache restore. Gradle's own CI hit the [same problem](https://github.com/gradle/gradle/pull/38951).
- **Something deleting files inside the cache.** A Gradle maintainer [reproduced the error](https://github.com/gradle/gradle/issues/28974) by emptying an entry while leaving its folder in place. Cleanup tools that remove files but not directories have that effect.
- **File locking on Windows.** Many reports come from Windows, where an open file can block the final folder move. Gradle 9.1 [switched Windows to a lock-based approach](https://github.com/gradle/gradle/pull/34369) for this reason.

An interrupted build is a less likely suspect than its reputation suggests. Gradle writes each entry to a temporary `<hash>-<uuid>` folder and renames it when it is complete. I killed the daemon with `kill -9` at 5, 7, 9 and 12 seconds into a build that was filling an empty `transforms` folder. That left up to nine temporary folders, but no broken entry, and the next Flutter build succeeded. That does not rule out power loss or a full disk, which I did not test.

## Reproduce it safely

Do this in a copy, not in your real Gradle home. `GRADLE_USER_HOME` redirects everything:

```bash
# Flutter 3.44.8, Gradle 9.1.0, macOS
export GRADLE_USER_HOME="$PWD/gradle-home"
flutter create --platforms=android -e app && cd app
flutter build apk --debug

# find a hash that this app really uses
grep -rhoaE 'transforms/[0-9a-f]{32}/transformed/[A-Za-z0-9_.-]+' \
  build/app/intermediates | sort | uniq -c | sort -rn | head

(cd android && ./gradlew --stop)
: > "$GRADLE_USER_HOME/caches/9.1.0/transforms/<hash>/metadata.bin"
flutter clean && flutter build apk --debug
```

Both the `--stop` and the `clean` matter. A running daemon remembers entries it has already checked, so when I truncated the file under a live daemon the build still passed, then failed once the daemon was stopped. So the error can first appear after a reboot, with no code change. Without the `clean`, up-to-date tasks may never look at the damaged entry.

I damaged the same entry in five ways and ran `:app:mergeDebugAssets` against each:

| Damage | Gradle 9.1.0 | Gradle 9.5.0 and 9.9.1 |
| --- | --- | --- |
| `metadata.bin` empty | `Could not read workspace metadata` | rebuilt, passes |
| `metadata.bin` cut in half | `Could not read workspace metadata` | rebuilt, passes |
| `metadata.bin` missing | `exists, but it does not contain the metadata file` | rebuilt, passes |
| folder left empty | `exists, but it does not contain the metadata file` | rebuilt, passes |
| a file in `transformed/` edited | `have been modified` | logs a warning, rebuilt, passes |

A sixth case, removing the folder entirely, passed on all three versions. That is the basis for the fix.

## Fix 1: delete the damaged entry

Copy the path from the error, drop `/metadata.bin`, and delete that folder:

```bash
# macOS / Linux, any Gradle version
cd android
./gradlew --stop
rm -rf ~/.gradle/caches/9.1.0/transforms/cb424bdb6e44a5e49041687d4e524877
cd .. && flutter build apk --debug
```

```powershell
# Windows PowerShell
cd android
.\gradlew --stop
Remove-Item -Recurse -Force "$env:USERPROFILE\.gradle\caches\9.1.0\transforms\cb424bdb6e44a5e49041687d4e524877"
cd ..; flutter build apk --debug
```

I ran the bash version; the PowerShell one is the direct equivalent and was not run. Close Android Studio first on Windows, since its Gradle sync can hold files open.

If several entries are broken, Gradle may only report the ones it reached before failing. This script lists every entry whose metadata is missing or empty:

```bash
#!/bin/bash
# scan.sh <gradle version>, for example: bash scan.sh 9.1.0
root="${GRADLE_USER_HOME:-$HOME/.gradle}/caches/$1"
for kind in transforms groovy-dsl kotlin-dsl/accessors kotlin-dsl/scripts dependencies-accessors; do
  [ -d "$root/$kind" ] || continue
  find "$root/$kind" -mindepth 1 -maxdepth 1 -type d ! -name .internal |
  while read -r dir; do
    # Gradle 9.1 to 9.3 on Windows nests the entry in a "workspace" folder
    [ -s "$dir/metadata.bin" ] || [ -s "$dir/workspace/metadata.bin" ] || echo "$dir"
  done
done
```

On my damaged copy it printed only the folder I had broken, and it printed nothing for healthy 9.1.0, 9.5.0 and 9.9.1 caches. It only prints, so review the list before deleting anything, and run it with no build in progress: a `<hash>-<uuid>` folder is normal while Gradle is working. On Gradle 9.4 and later a listed entry is harmless, because Gradle rebuilds it on demand. The script has two limits. It cannot spot a file that is truncated but not empty, so also remove whatever the error names. And it does not apply to Gradle 8.5 and older, where some of these folders never had a `metadata.bin`.

## Fix 2: clear the cache for one Gradle version

If there are too many hashes to chase, go one level up. There is rarely a reason to delete all of `~/.gradle`, which is the usual advice. I timed one full `flutter build apk --debug` after each option, starting from the same damaged state:

| What was removed | Next build |
| --- | --- |
| the single `transforms/<hash>` folder | 19 s |
| `caches/9.1.0/transforms` | 30 s |
| `caches/9.1.0` | 82 s |
| all of `caches` | 82 s |

These are single runs of an empty app on an Apple M4. The last row has to download every dependency again, so expect it to be much worse with a real plugin list or slow network, and it affects every other Gradle project on the machine. Start with this:

```bash
# replace 9.1.0 with the version in your error message
(cd android && ./gradlew --stop)
rm -rf ~/.gradle/caches/9.1.0/transforms
```

## Fix 3: move to Gradle 9.4 or later

This is the permanent fix. [gradle#36227](https://github.com/gradle/gradle/pull/36227) reworked the code for Gradle 9.4.0, and unreadable metadata now means "no entry, do the work again". The change will not reach older versions: a maintainer called it [too invasive to backport to 8.14.x](https://github.com/gradle/gradle/issues/38075).

Which side you are on depends on the Flutter version that created your `android/` folder, because `flutter upgrade` does not necessarily move your wrapper:

| Flutter template | Gradle | Repairs itself |
| --- | --- | --- |
| 3.29.0 | 8.10.2 | no |
| 3.35.0 | 8.12 | no |
| 3.41.2 | 8.14 | no |
| 3.44.0 | 9.1.0 | no |
| 3.47.0 | 9.3.1 | no |
| 3.50.0 | 9.5.0 | yes |

To upgrade, change one line:

```properties
# android/gradle/wrapper/gradle-wrapper.properties
distributionUrl=https\://services.gradle.org/distributions/gradle-9.5.0-bin.zip
```

An unmodified Flutter 3.44.8 app with AGP 9.0.1 built on 9.5.0 and 9.9.1 with only that change. I then emptied a `metadata.bin` under 9.5.0, and `flutter build apk` passed and wrote a fresh one. If you are still on AGP 8, treat it as part of a [move to AGP 9 with built-in Kotlin](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/), since Gradle, AGP and Kotlin versions have to agree.

## What does not work

I tried each of these on Gradle 9.1.0 with one damaged entry, and every one failed again:

- Running the build again.
- `flutter clean`, then building.
- `./gradlew --refresh-dependencies`, which rechecks downloaded modules, not transform results.
- `./gradlew --rerun-tasks --no-build-cache`. It reruns tasks, but the cached transform is still read.
- `./gradlew --stop` alone. You need it, but it repairs nothing.
- Deleting only `metadata.bin`. On 9.1.0 this swaps the message for the "does not contain the metadata file" one.

## When it comes back

**On CI**, a bad archive is restored on every run, so deleting the folder on the runner fixes one build. Change the cache key so a clean archive is saved, or run the scan after the restore step and delete what it finds.

**On Windows**, repeated damage with "Could not move temporary workspace" alongside it points at file locking. Upgrade to at least 9.1, ideally 9.4 or later. One [detailed Windows report on Gradle 8.13](https://github.com/gradle/gradle/issues/36025) had already tried wiping the cache and adding antivirus exclusions without success, and the reply from Gradle was to move to 9.1.0.

**After switching Gradle versions**, check the version in the path. Each version has its own folder, so clearing `caches/8.14` does nothing for an error under `caches/9.1.0`.

## Similar messages with different causes

- `The immutable workspace '...' exists, but it does not contain the metadata file`: the same problem and the same fix. Gradle 9.1 to 9.3 on macOS and Linux use this text when the file is absent. Gradle 8.6 to 9.0 say "Could not read" for that case too.
- `The contents of the immutable workspace '...' have been modified`: something changed the cached files. Delete that folder too, then look for a script or tool that edits files under `~/.gradle`.
- `Timeout waiting to lock journal cache`: nothing is damaged, another process holds a lock. See [how to find the lock owner](/2026/10/fix-timeout-waiting-to-lock-journal-cache-in-a-flutter-android-build/).
- `Module was compiled with an incompatible version of Kotlin`: also mentions metadata, but it is a [Kotlin version mismatch](/2026/10/fix-module-was-compiled-with-an-incompatible-version-of-kotlin-in-a-flutter-android-build/), and clearing caches will not change it.
- `Gradle task assembleDebug failed with exit code 1`: Flutter's summary line for any Gradle failure. [Start from the real error above it](/2026/07/fix-gradle-task-assembledebug-failed-with-exit-code-1-in-flutter/).

## Related

- [Fix: Timeout waiting to lock journal cache](/2026/10/fix-timeout-waiting-to-lock-journal-cache-in-a-flutter-android-build/)
- [Fix: Daemon compilation failed: null](/2026/09/fix-daemon-compilation-failed-null-in-a-flutter-android-gradle-build/)
- [Fix: No suitable NDK found for target architecture](/2026/10/fix-no-suitable-ndk-found-for-target-architecture-in-flutter/)
- [Migrate a Flutter Android project to AGP 9](/2026/09/migrate-a-flutter-android-project-to-agp-9-with-built-in-kotlin/)

## Sources

- [gradle#28974](https://github.com/gradle/gradle/issues/28974), the main issue, closed by 9.4.0
- [gradle#38075](https://github.com/gradle/gradle/issues/38075), truncated and missing files after a CI cache restore
- [`DefaultImmutableWorkspaceMetadataStore` at v9.1.0](https://github.com/gradle/gradle/blob/v9.1.0/platforms/core-execution/execution/src/main/java/org/gradle/internal/execution/history/impl/DefaultImmutableWorkspaceMetadataStore.java) and [at v9.4.0](https://github.com/gradle/gradle/blob/v9.4.0/platforms/core-execution/execution/src/main/java/org/gradle/internal/execution/history/impl/DefaultImmutableWorkspaceMetadataStore.java)
- [Gradle-managed directories and caches](https://docs.gradle.org/current/userguide/directory_layout.html)
- [The Stack Overflow question](https://stackoverflow.com/questions/79526837)
