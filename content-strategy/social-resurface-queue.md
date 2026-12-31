# Evergreen resurface queue

Human-approval queue for re-sharing older evergreen posts to Bluesky and Mastodon. The `start-debugging-evergreen-resurface` scheduled task drafts entries here weekly (Sunday 20:00). You approve, copy to the appropriate channel, and remove from this file.

## Why this exists

Evergreen posts keep earning search impressions for months or years, but the initial social push is one-shot. A selective re-share of high-performing older evergreen posts (90+ days since publish, 90+ days since last resurface) captures continued value without looking spammy.

## Rules

- Never re-share a post less than 90 days old.
- Never re-share the same slug within 90 days of a prior resurface (check Drafts and Approved sections).
- Target: 1 resurface per week, not 3. A quiet cadence builds trust.
- Write FRESH hooks - do not reuse the original social copy. A year later, you have learned something new about the topic, so lead with that angle.
- Bluesky ≤ 260 chars, Mastodon ≤ 460 chars (before URL append). X was dropped on 2026-08-29: the API is too expensive to post to.
- Same style rules as articles: no em dashes, simple quotes.

## Queue entry format

```
### <YYYY-MM-DD drafted> - <slug>

**Original:** <pubDate> - <post title>

**Bluesky:** <hook>
**Mastodon:** <hook>

**Notes:** <why this one, what fresh angle>
```

Move approved entries under `## Approved`, remove after posting.

---

## Drafts

<!-- The scheduled task appends new entries here. Stale drafts (>14 days) are culled on the next run. -->

### 2026-12-13 drafted - how-to-find-the-async-void-handlers-causing-anrs-in-a-dotnet-maui-android-app

**Original:** 2026-09-07 - How to find the async void handlers causing ANRs in a .NET MAUI Android app

**Bluesky:** MAUI ANR trace from Play Console is a wall of libcoreclr.so frames? Read the top frame before blaming async void: futex_wait means a blocked main thread, churning managed frames mean CPU work, nativePollOnce means it was idle and your handlers are innocent.
**Mastodon:** On .NET 11 GA, CoreCLR is the only MAUI mobile runtime, and Android ANR stacks still will not name your C# handler. Two Release-only hooks do: a Looper IPrinter times the synchronous prefix before the first await, and a SynchronizationContext wrapper reads the boxed state machine to log MainPage+<OnSyncClicked>d__7. Run both: MainThread.BeginInvokeOnMainThread posts straight to the Handler and skips the wrapper. StrictMode sees none of it.

**Notes:** Highest word count among eligible evergreens (2958 words, 12 internal links into the async void, .Result deadlock, ConfigureAwait, Mono-to-CoreCLR and API 36 cluster). pubDate 2026-09-07 is 97 days back, never resurfaced, and it rotates to mobile after three .NET backend picks in a row (MSBuild, response compression, EF Core). gsc-candidates.json now holds only 'mebibyte'/'mib sec'-style unit queries (no evergreen match) and 'msb3027' (resurfaced 2026-11-22), so depth decided. Fresh angle: the post was written against 11.0.100-preview.7 with GA 'scheduled'; GA shipped 2026-11-10, so Mastodon leads with CoreCLR now being the only MAUI mobile runtime and the two hooks that name the state machine, plus the BeginInvokeOnMainThread bypass. Bluesky skips the instrumentation and takes the triage step most readers skip: reading the top frame to rule out idle (nativePollOnce) dumps before hunting handlers. Runners up for later weeks: how-to-detect-a-backspace-press-on-an-empty-flutter-textfield-in-an-otp-input (2937 words, 8 links), flutter-vs-react-native-vs-maui-for-a-new-mobile-project-in-2026 (2926 words, 9 links), how-to-use-pessimistic-locking-with-updlock-and-select-for-update-in-ef-core-11 (2823 words, 11 links). Post refresh idea: update the version line from preview.7 / 'GA scheduled' to 11.0.100 GA and re-check whether dotnet/android#10588 (CoreCLR startup ANR) was fixed for GA. Cull: removed the 2026-11-22 MSB3027 draft (21 days old).

### 2026-12-20 drafted - how-to-keep-a-database-write-and-an-azure-blob-upload-consistent-in-one-request

**Original:** 2026-09-20 - How to keep a database write and an Azure Blob Storage upload consistent in a single ASP.NET Core request

**Bluesky:** Azure.Storage.Blobs trap: UploadAsync(stream) is create-only and throws 409 on an existing name. Pass a BlobUploadOptions just to set MaximumConcurrency and the guard is gone: the same call now overwrites. Put IfNoneMatch = ETag.All back by hand.
**Mastodon:** No transaction spans SQL Server and Blob Storage: roll back the EF Core transaction and the uploaded blob stays. The ordering that never lies to readers: commit a Pending row holding the blob name, upload to that exact name with a conditional create, then flip it to Ready. A crash leaves an orphan you can query by index instead of diffing the container. And guard the sweeper's delete with x-ms-if-tags, so a cutoff bug becomes a 412, not a lost file.

**Notes:** Highest word count among eligible evergreens not resurfaced in the past 90 days (2929 words, 8 internal links into the streaming upload, inbox table, rowversion and 413 cluster). pubDate 2026-09-20 is 91 days back, just past the floor, never resurfaced; the two longer eligible posts (stored procedure, IIS 500.30) were resurfaced 2026-11-08 and 2026-11-15. Rotates from mobile (last week) to Azure storage/consistency. gsc-candidates.json is empty this week, so depth decided. Fresh angle: Bluesky takes only the SDK footgun (the options overload silently dropping the conditional create), which is the most shareable single fact; Mastodon gives the full protocol in one paragraph plus the tag-guarded delete. Runners up: how-to-guarantee-idempotent-message-processing-in-ef-core-11-with-an-inbox-table (2920 words, 6 links), how-to-serialize-a-polymorphic-type-hierarchy-with-jsonderivedtype-in-system-text-json (2840 words, 11 links), how-to-publish-a-dotnet-11-app-as-a-container-image-with-publishcontainer (2816 words, 8 links). Post refresh idea: the repro ran on 11.0.100-rc.1 with EF Core 11 RC 1; GA SDK is at ~/.dotnet11, so re-run against 11.0.0 packages and check whether a newer Azure.Storage.Blobs changed the options-overload default. Cull: removed the 2026-11-29 Zstandard draft (21 days old); kept the 2026-12-06 rowversion draft (14 days, not older).

### 2026-12-27 drafted - how-to-detect-a-backspace-press-on-an-empty-flutter-textfield-in-an-otp-input

**Original:** 2026-09-06 - How to detect a backspace press on an empty Flutter TextField in an OTP input

**Bluesky:** Your Flutter OTP backspace test can be green while the iPhone app does nothing. sendKeyEvent simulates a physical keyboard. On iOS, soft-keyboard backspace in an empty field sends Dart no event at all. Drive the IME path with tester.enterText instead.
**Mastodon:** Six TextFields for a six-digit Flutter OTP is the bug, not the missing backspace event. Zero-width-space sentinels do work, but they break iOS capitalization, get eaten by digitsOnly, and can leak U+200B into your API request. Put one invisible TextField over six painted cells instead: backspace is an ordinary edit, paste needs no distribution logic, SMS autofill has a single field to fill, and there is one controller to dispose. pinput does the same.

**Notes:** Longest eligible evergreen not drafted in the past 90 days (3022 words by wc, 8 internal links); pubDate is 112 days back, never resurfaced, and gsc-candidates.json is empty this week, so depth decided. Fresh angle: Bluesky takes the false-green widget test, Mastodon argues for the single-field design by listing what the sentinel workaround costs. Not re-tested: the post was verified on Flutter 3.47.2. Cull: removed the 2026-12-06 rowversion draft (21 days old); kept 2026-12-13 (14 days, not older).

---

## Approved

<!-- Move drafts here after you review. Remove entries after posting. -->
