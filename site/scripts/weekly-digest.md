# Weekly digest duplicate prevention

One UTC ISO week (`YYYY-Www`) identifies one digest across draft and send modes, post selections and lookback windows. A later week can reuse posts. The preview renders without checking history, making requests or changing state. A slow week stops before the history check.

To exercise the CLI offline, run `node --test scripts/weekly-digest.test.mjs` from `site/` with dependencies installed. The test copies the script into temporary fixtures with synthetic posts, a fixed clock, an isolated environment and fake transport.

## What blocks creation

- Only a missing `tasks/weekly-digest-log.json` starts with empty local history. Unreadable or invalid logs stop the command. An existing completed entry skips the week. A pending attempt stops it, including a change from draft to send.
- With no local entry, apply checks the unfiltered email list for the exact subject `Start Debugging weekly - YYYY-Www` or the new `metadata.start_debugging_week` marker, regardless of status. A match skips creation without fabricating a local receipt. An error, redirect, invalid result, duplicate ID or incomplete scan stops creation. To proceed requires a stable total, distinct IDs, consecutive canonical `?page=N` links and a final null `next` within 100 pages. The [public schema](https://github.com/buttondown/openapi/blob/main/openapi.json) informed the fixtures. Live account permissions, list visibility and metadata round trips are unverified.
- The script exclusively creates `tasks/weekly-digest-log.json.tmp`, rereads the log, checks the expected entry, flushes the replacement file and renames it over the log. This reserves the week **before** the single POST. Only HTTP 201 with an ID, matching subject and week marker, and a compatible status can complete the reservation. An interruption after reservation, ambiguous result or failed final write leaves the week pending. The completed entry's `sent` flag records whether immediate sending was requested. It cannot confirm delivery.

## Local recovery

1. **Stop. Do not retry or dispatch another run.** Check that no process or runner is still working. Preserve a private copy of the log and any sibling `.tmp`. Record the UTC week from the attempted run. Never paste responses or private state into public logs.
2. Recover unreadable or damaged history from a trusted copy, preserving other weeks. Compare any leftover `.tmp` with that copy. It can be partial. Move it aside only after confirming the writer has stopped and accounting for its attempt. A stale `.tmp` prevents all new writes.
3. Reconcile against independently confirmed email history for that week, including drafts, queued and sent emails. Use the week marker, original subject and attempt time. If the outcome is uncertain, keep the pending entry and leave creation stopped. If the runner lost its files, keep runs stopped until reconciled. A single empty listing cannot prove the POST failed.
4. For a confirmed creation, restore its completed entry under that week's key, replacing the pending object if present. Use the actual UTC timestamp, verified email ID, original request mode and slugs. The example below shows the format. Only if the owner has confirmed that creation never occurred can they remove the affected pending entry. Preserve all other records, validate the JSON and review the local diff. This procedure never sends or retries anything.

```json
{
  "2027-W01": {
    "at": "2027-01-04T09:00:00.000Z",
    "id": "email_example",
    "sent": false,
    "slugs": ["example"]
  }
}
```

## Limits

The lock coordinates cooperating processes sharing one local filesystem with exclusive creation and atomic rename. It does not coordinate independent runners. The workflow can lose the entire log after a failed push. History catches a visible matching email on a fresh checkout, but the list and POST are separate operations. Concurrent runners can both see an empty list. Delayed visibility, deleted or hidden emails, a different account, a changed legacy subject or loss of both identifiers can defeat the check. A reused marker or identical subject can also suppress an unrelated email. Local file flushing does not guarantee directory durability through power loss. There is no provider-side exactly-once guarantee, automatic retry or change to scheduling or service activation.
