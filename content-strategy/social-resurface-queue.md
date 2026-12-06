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

### 2026-11-22 drafted - fix-msbuild-msb3027-could-not-copy-exceeded-retry-count

**Original:** 2026-05-11 - Fix: MSB3027 Could not copy X to Y. Exceeded retry count of 10. Failed

**Bluesky:** MSB3027 says the file is locked by 'System (4)'? taskkill can't help: that's a kernel-mode antivirus driver scanning the DLL you just built. Exclude bin/, obj/ and the NuGet cache. And treat repeated MSB3026 warnings as next week's MSB3027.

**Mastodon:** MSB3027 'Exceeded retry count of 10' is a ten-second budget: CopyRetryCount 10 times CopyRetryDelayMilliseconds 1000. Before raising it in Directory.Build.props, name the holder: handle64.exe on the destination DLL usually points at your own previous run, an IIS Express worker or dotnet watch. And if two projects copy the same shared DLL under /m, the cleaner fix is BuildInParallel=false or a PackageReference, not a bigger retry count.

**Notes:** Picked on search traction rather than depth: it is the only eligible evergreen matching gsc-candidates.json (queries 'error msb3027' and 'msb3027 could not copy', positions 19-19.5, so a nudge off page 2 is worth more than another deep-dive share). 2252 words, 5 internal links, pubDate 2026-05-11 is 195 days back, never resurfaced, and it rotates off back-to-back ASP.NET/EF Core picks. Last week's flagged runners up stay queued for later weeks: zstandard-vs-brotli-vs-gzip-response-compression-in-dotnet-11 (2961 words, 7 links) and how-to-implement-optimistic-concurrency-with-a-rowversion-token-in-ef-core-11. Fresh angle: the post leads with 'kill the locking process'; the hooks skip that and take the less obvious material. Bluesky: the 'System (4)' holder means a kernel-mode AV driver, plus MSB3026 as an early warning. Mastodon: the retry budget math and why the /m shared-DLL race wants BuildInParallel=false or a PackageReference instead of a bigger CopyRetryCount. Post refresh idea: it was written against SDK 11.0.100-preview.4; with .NET 11 GA out, re-run the repro on 11.0.100 and update the version line. Cull: removed the 2026-11-01 PublishContainer draft (21 days old).

### 2026-11-29 drafted - zstandard-vs-brotli-vs-gzip-response-compression-in-dotnet-11

**Original:** 2026-08-15 - Zstandard vs Brotli vs Gzip response compression in .NET 11

**Bluesky:** Upgraded to .NET 11 GA? Your API now answers zstd-capable browsers with Zstandard, no code change. But the provider defaults to quality 3, which on my JSON benchmark lost to quality 1 on both size (6.66x vs 7.37x) and speed. Pin Quality = 1.
**Mastodon:** Two .NET 11 response compression gotchas before you touch AddResponseCompression. Add a single provider by hand and all defaults switch off, so 'just adding Brotli' quietly drops Zstandard. And CompressionLevel.NoCompression means stored blocks for Gzip and Brotli, but for Zstandard it maps to the minimum (negative) quality, which still compresses. Same enum, different behaviour. Bonus trap: Brotli q11 wins on size and costs 3.2 s per 3 MB response.

**Notes:** Flagged as the next pick for two weeks running (2961 words, 7 internal links into the response compression, output caching and Zstandard API cluster). pubDate 2026-08-15 is 106 days back, never resurfaced, and it rotates off IIS/MSBuild/EF Core picks to performance. gsc-candidates.json only holds 'msb3027' (resurfaced last week), so depth and timing decided. Fresh angle: .NET 11 went GA this month, so the silent br-to-zstd switch on upgrade is now hitting real apps; Bluesky leads with that plus the quality 3 default being beaten on both axes. Mastodon skips the benchmark tables and takes the configuration traps: one hand-added provider disables the defaults, NoCompression meaning different things per codec, and Brotli q11 on a request path. Next pick: how-to-implement-optimistic-concurrency-with-a-rowversion-token-in-ef-core-11 (2778 words, 9 links). Post refresh idea: Zstandard rows were measured with ZstdSharp.Port on SDK 10 and the post says .NET 11 Preview 7; with GA on ~/.dotnet11, re-run with System.IO.Compression.ZstandardStream to replace the managed-port throughput floor with native numbers. Cull: removed the 2026-11-08 stored procedure draft (21 days old).

### 2026-12-06 drafted - how-to-implement-optimistic-concurrency-with-a-rowversion-token-in-ef-core-11

**Original:** 2026-08-03 - How to implement optimistic concurrency with a rowversion token in EF Core 11

**Bluesky:** EF Core concurrency tests green on SQLite? Read the SQL. [Timestamp] on byte[] there is a BLOB nothing ever writes, so the guard becomes WHERE RowVersion IS NULL. It matches every time: no protection, no warning, and a test suite passing for the wrong reason.
**Mastodon:** Three EF Core rowversion traps that never throw. [Timestamp] on a long maps to a plain bigint nothing ever updates: only byte[] becomes a real rowversion. ExecuteUpdate and ExecuteDelete skip the token entirely, so bulk paths need it in the Where plus an affected-row check. And == on two tokens compares array references, not bytes: use SequenceEqual. Bonus: on SQL Server a no-op UPDATE still bumps the version and invalidates every other reader's token.

**Notes:** Flagged as the next pick last week (2778 words, 9 internal links into the EF Core SQL logging, ExecuteUpdate, interceptors and execution strategy cluster). pubDate 2026-08-03 is 125 days back, never resurfaced. It does return to EF Core after a performance pick, but the last EF Core resurface (stored procedure, 2026-11-08) was four weeks ago. gsc-candidates.json holds 'jsonunmappedmemberhandling' (1 impression, maps to a 2023 news post, not evergreen) and 'msb3027' (resurfaced 2026-11-22), so depth decided. Fresh angle: the post leads with setup and the resolution strategies; the hooks skip both and take only the silent failures. Bluesky: SQLite test suites where the token degrades to WHERE RowVersion IS NULL and passes for the wrong reason. Mastodon: the three no-error traps (long instead of byte[], ExecuteUpdate/ExecuteDelete bypass, == on byte[]) plus the no-op UPDATE bump. Post refresh idea: the repro ran on EF Core 10.0.10 because no .NET 11 SDK was installed; the GA SDK is now at ~/.dotnet11, so re-run the SQLite and DDL experiments on EF Core 11.0.0 and drop the caveat paragraph. Cull: removed the 2026-11-15 IIS 500.30 draft (21 days old).

---

## Approved

<!-- Move drafts here after you review. Remove entries after posting. -->
