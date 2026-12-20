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

### 2026-12-06 drafted - how-to-implement-optimistic-concurrency-with-a-rowversion-token-in-ef-core-11

**Original:** 2026-08-03 - How to implement optimistic concurrency with a rowversion token in EF Core 11

**Bluesky:** EF Core concurrency tests green on SQLite? Read the SQL. [Timestamp] on byte[] there is a BLOB nothing ever writes, so the guard becomes WHERE RowVersion IS NULL. It matches every time: no protection, no warning, and a test suite passing for the wrong reason.
**Mastodon:** Three EF Core rowversion traps that never throw. [Timestamp] on a long maps to a plain bigint nothing ever updates: only byte[] becomes a real rowversion. ExecuteUpdate and ExecuteDelete skip the token entirely, so bulk paths need it in the Where plus an affected-row check. And == on two tokens compares array references, not bytes: use SequenceEqual. Bonus: on SQL Server a no-op UPDATE still bumps the version and invalidates every other reader's token.

**Notes:** Flagged as the next pick last week (2778 words, 9 internal links into the EF Core SQL logging, ExecuteUpdate, interceptors and execution strategy cluster). pubDate 2026-08-03 is 125 days back, never resurfaced. It does return to EF Core after a performance pick, but the last EF Core resurface (stored procedure, 2026-11-08) was four weeks ago. gsc-candidates.json holds 'jsonunmappedmemberhandling' (1 impression, maps to a 2023 news post, not evergreen) and 'msb3027' (resurfaced 2026-11-22), so depth decided. Fresh angle: the post leads with setup and the resolution strategies; the hooks skip both and take only the silent failures. Bluesky: SQLite test suites where the token degrades to WHERE RowVersion IS NULL and passes for the wrong reason. Mastodon: the three no-error traps (long instead of byte[], ExecuteUpdate/ExecuteDelete bypass, == on byte[]) plus the no-op UPDATE bump. Post refresh idea: the repro ran on EF Core 10.0.10 because no .NET 11 SDK was installed; the GA SDK is now at ~/.dotnet11, so re-run the SQLite and DDL experiments on EF Core 11.0.0 and drop the caveat paragraph. Cull: removed the 2026-11-15 IIS 500.30 draft (21 days old).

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

---

## Approved

<!-- Move drafts here after you review. Remove entries after posting. -->
