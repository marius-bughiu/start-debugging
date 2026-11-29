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

### 2026-11-15 drafted - fix-http-error-500-30-aspnet-core-app-failed-to-start-on-iis

**Original:** 2026-08-05 - Fix: HTTP Error 500.30 - ASP.NET Core app failed to start after deploying to IIS

**Bluesky:** Retargeted to net11.0 after the GA and IIS now says HTTP 500.30? ASP.NET Core does not roll forward across major versions. Install the .NET 11 Hosting Bundle on each server, then net stop was /y and net start w3svc. Skip the restart and it still fails.

**Mastodon:** Chasing an ASP.NET Core 500.30 on IIS? Before touching web.config, check the Application event log: the 'IIS AspNetCore Module V2' entry often already holds the full startup stack trace. Only 0xe0434352? Turn on stdout logging. An empty stdout file means the process died before managed code, so check app pool bitness. And if you add the ANCM debugFile, create the logs folder first: unlike stdoutLogFile, the module will not, and you get silence.

**Notes:** Flagged as the natural next pick last week (2973 words, 10 internal links into the DI errors, options validation, connection string and migration cluster). pubDate 2026-08-05 is 102 days back. No IIS/deployment-error post has been resurfaced in the past 90 days, and it rotates off back-to-back EF Core. Longer eligible runners up were already resurfaced (stored procedure, Flutter vs RN vs MAUI) or are too close in topic; next picks: zstandard-vs-brotli-vs-gzip-response-compression-in-dotnet-11 (2961 words, pubDate 2026-08-15, eligible from today) and how-to-implement-optimistic-concurrency-with-a-rowversion-token-in-ef-core-11 (2778 words, 9 links). gsc-candidates.json has one hit (defaultjsontypeinforesolver), unrelated, so depth and timing decided. Fresh angle: .NET 11 GA this month means teams retargeting to net11.0 hit 500.30 on IIS servers that still only have the 10.0 Hosting Bundle, so Bluesky leads with that upgrade trap. Mastodon skips the post's four-fix ranking and the 500.3x table and takes the diagnostic order: event log first, empty stdout file means bitness, and the debugFile folder gotcha. Post refresh idea: the post says verified on .NET 11 Preview 6; with GA out, re-check and drop the preview SDK string.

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

---

## Approved

<!-- Move drafts here after you review. Remove entries after posting. -->
