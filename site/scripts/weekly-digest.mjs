#!/usr/bin/env node
/**
 * weekly-digest.mjs
 *
 * Build a short weekly digest from the last N days of English blog posts and
 * (with --apply) send it via Buttondown as a draft or scheduled email.
 *
 * The digest is deliberately boring: 5 posts max, title + one sentence each
 * (drawn from the post's description front-matter, not a generated summary),
 * one link per post with UTM tags. If there are fewer than --min-posts new
 * posts in the window, the script aborts without sending - slow weeks don't
 * get a filler email.
 *
 * Usage:
 *   node scripts/weekly-digest.mjs                      # dry-run, print markdown
 *   node scripts/weekly-digest.mjs --apply              # create Buttondown draft
 *   node scripts/weekly-digest.mjs --apply --send       # create AND send
 *   node scripts/weekly-digest.mjs --days=14 --limit=8  # tune window/size
 *   node scripts/weekly-digest.mjs --min-posts=2        # skip-week threshold
 *
 * Env vars:
 *   BUTTONDOWN_API_KEY   required for --apply
 *
 * Flags:
 *   --apply      actually hit the Buttondown API (default: dry-run)
 *   --send       send immediately; omit to leave as a draft for review
 *   --days=N     lookback window (default 7)
 *   --limit=N    max posts in digest (default 5)
 *   --min-posts  abort if fewer than this many posts found (default 3)
 *   --verbose    extra logging
 */

import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import matter from "gray-matter";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(SITE_ROOT, "..");
const CONTENT_ROOT = path.join(SITE_ROOT, "src", "content", "blog");
const LOG_PATH = path.join(REPO_ROOT, "tasks", "weekly-digest-log.json");
const SITE_URL = "https://startdebugging.net";

// --- CLI ------------------------------------------------------------------

const args = process.argv.slice(2);
const has = (flag) => args.some((a) => a === flag);
const flagValue = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=").slice(1).join("=") : undefined;
};

const APPLY = has("--apply");
const SEND = has("--send");
const VERBOSE = has("--verbose");
const DAYS = Number(flagValue("days") ?? 7);
const LIMIT = Number(flagValue("limit") ?? 5);
const MIN_POSTS = Number(flagValue("min-posts") ?? 3);

// --- Helpers --------------------------------------------------------------

async function walk(dir) {
  const out = [];
  for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...(await walk(full)));
    else if (ent.isFile() && full.endsWith(".md")) out.push(full);
  }
  return out;
}

const nonempty = (s) => typeof s === "string" && s.trim().length > 0;
const validId = (id) => typeof id === "string" && /^[a-zA-Z0-9][\w-]*$/.test(id);
const validWeek = (wk) => typeof wk === "string" && /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(wk);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function validEntry([week, entry]) {
  return validWeek(week) && object(entry) &&
    nonempty(entry.at) && Number.isFinite(Date.parse(entry.at)) && new Date(entry.at).toISOString() === entry.at &&
    Array.isArray(entry.slugs) && entry.slugs.length > 0 && entry.slugs.every(nonempty) &&
    (entry.pending === true
      ? typeof entry.send === "boolean" && !("id" in entry) && !("sent" in entry)
      : !("pending" in entry) && validId(entry.id) && typeof entry.sent === "boolean");
}

async function loadLog() {
  const stat = await fs.lstat(LOG_PATH).catch((err) => {
    if (err.code !== "ENOENT") throw err;
  });
  if (!stat) return {};
  if (!stat.isFile()) throw new Error("Digest log is not a regular file.");
  const raw = await fs.readFile(LOG_PATH, "utf8");
  let log;
  try {
    log = JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON in digest log.");
  }
  if (!object(log) || !Object.entries(log).every(validEntry)) throw new Error("Invalid digest log.");
  return log;
}

// Another writer can be checking our reservation just as the POST succeeds.
// Wait briefly for the local lock only. Never remove another writer's file.
async function openLogWriter(temp) {
  for (let waits = 0; ; waits++) {
    try {
      return await fs.open(temp, "wx");
    } catch (err) {
      if (err.code !== "EEXIST" || waits >= 50) throw err;
      await wait(20);
    }
  }
}

async function updateLog(wk, expected, entry) {
  if (!validEntry([wk, entry])) throw new Error("Cannot record an invalid digest entry.");
  const temp = LOG_PATH + ".tmp";
  const file = await openLogWriter(temp);
  try {
    // Both reservation and completion must check the latest state under the lock.
    const log = await loadLog();
    if (!isDeepStrictEqual(log[wk], expected)) {
      throw new Error(`Digest reservation changed for ${wk}.`);
    }
    log[wk] = entry;
    await file.writeFile(JSON.stringify(log, null, 2) + "\n");
    await file.sync();
    await file.close();
    await fs.rename(temp, LOG_PATH);
  } catch (err) {
    await file.close();
    await fs.unlink(temp);
    throw err;
  }
}

function slugFromFile(file) {
  return path.relative(CONTENT_ROOT, file).replace(/\\/g, "/").replace(/\.md$/, "");
}

function utmUrl(slug) {
  const qs = new URLSearchParams({
    utm_source: "newsletter",
    utm_medium: "email",
    utm_campaign: "weekly-digest",
  });
  return `${SITE_URL}/${slug}/?${qs.toString()}`;
}

function weekId(d = new Date()) {
  // ISO week key YYYY-Www so we can key logs + Buttondown subjects.
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

// Escape characters that break markdown link rendering.
function mdEscape(s) {
  return String(s).replace(/[\[\]]/g, (c) => `\\${c}`);
}

async function collectRecent() {
  const files = await walk(CONTENT_ROOT);
  const now = Date.now();
  const cutoff = now - DAYS * 86_400_000;
  const rows = [];
  for (const file of files) {
    const raw = await fs.readFile(file, "utf8");
    const { data } = matter(raw);
    if (data.draft) continue;
    // English-only, like generate-llms-txt.mjs: a translation carries its
    // original's pubDate and would take a second slot for the same post.
    if (data.lang && data.lang !== "en") continue;
    if (!data.pubDate) continue;
    const t = new Date(data.pubDate).valueOf();
    if (t < cutoff || t > now) continue;
    rows.push({
      slug: slugFromFile(file),
      title: data.title,
      description: data.description ?? "",
      pubDate: data.pubDate,
      tags: data.tags ?? [],
    });
  }
  rows.sort((a, b) => new Date(b.pubDate).valueOf() - new Date(a.pubDate).valueOf());
  return rows;
}

function renderMarkdown(posts, { subject, intro }) {
  const lines = [];
  lines.push(`# ${subject}`);
  lines.push("");
  lines.push(intro);
  lines.push("");
  for (const p of posts) {
    lines.push(`### [${mdEscape(p.title)}](${utmUrl(p.slug)})`);
    if (p.description) lines.push(p.description);
    lines.push("");
  }
  lines.push("---");
  lines.push("");
  lines.push(
    `If a friend forwarded this to you, you can [subscribe on the site](${SITE_URL}/subscribe/?utm_source=newsletter&utm_medium=email&utm_campaign=weekly-digest).`,
  );
  lines.push("");
  lines.push(
    `Prefer RSS? Grab the [feed](${SITE_URL}/rss.xml). You can [unsubscribe](#) any time from the email footer.`,
  );
  return lines.join("\n") + "\n";
}

function renderPlainText(posts, { subject, intro }) {
  const lines = [];
  lines.push(subject);
  lines.push("=".repeat(subject.length));
  lines.push("");
  lines.push(intro);
  lines.push("");
  for (const p of posts) {
    lines.push(`* ${p.title}`);
    lines.push(`  ${utmUrl(p.slug)}`);
    if (p.description) lines.push(`  ${p.description}`);
    lines.push("");
  }
  lines.push("---");
  lines.push("");
  lines.push(
    `Subscribe on the site: ${SITE_URL}/subscribe/?utm_source=newsletter&utm_medium=email&utm_campaign=weekly-digest`,
  );
  return lines.join("\n") + "\n";
}

// --- Buttondown ----------------------------------------------------------

const EMAILS = "https://api.buttondown.com/v1/emails";

async function request(url, method, data) {
  // Never follow redirects or print response bodies, headers or transport errors.
  const res = await fetch(url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Token ${process.env.BUTTONDOWN_API_KEY}`,
      "Content-Type": "application/json",
      // Older key defaults can hide drafts. Pin every history page, leaving POST on the key's version.
      ...(method === "GET" ? { "X-API-Version": "2026-11-10" } : {}),
    },
    body: JSON.stringify(data),
  }).catch(() => { throw new Error(`Buttondown ${method} failed.`); });
  if (res.status !== (method === "GET" ? 200 : 201)) {
    throw new Error(`Buttondown ${method} HTTP ${res.status}.`);
  }
  return res.json().catch(() => { throw new Error(`Invalid Buttondown ${method} response.`); });
}

async function alreadyCreated(wk, subject) {
  // Include all statuses. Build page URLs ourselves, never forward the token
  // to a URL supplied by a response.
  const seen = new Set();
  let total;
  for (let page = 1; page <= 100; page++) {
    const url = page === 1 ? EMAILS : `${EMAILS}?page=${page}`;
    const { results, next, count } = await request(url, "GET") ?? {};
    total ??= count;
    if (!Array.isArray(results) || !Number.isSafeInteger(count) || count < 0 || count !== total) {
      throw new Error("Invalid Buttondown email history.");
    }
    for (const email of results) {
      const marker = email?.metadata?.start_debugging_week;
      if (!validId(email?.id) || seen.has(email.id) || !nonempty(email.subject) ||
          !nonempty(email.status) || ("metadata" in email && !object(email.metadata)) ||
          (marker !== undefined && !validWeek(marker))) {
        throw new Error("Invalid or repeated Buttondown email.");
      }
      if (email.subject.trim() === subject || marker === wk) return true;
      seen.add(email.id);
    }
    if (next === null && seen.size === total) return false;
    if (!results.length || seen.size >= total || next !== `${EMAILS}?page=${page + 1}`) break;
  }
  throw new Error("Incomplete Buttondown email history.");
}

// --- Main ----------------------------------------------------------------

async function main() {
  const wk = weekId();
  const posts = (await collectRecent()).slice(0, LIMIT);

  console.log(`[weekly-digest] week=${wk} window=${DAYS}d candidates=${posts.length} limit=${LIMIT}`);

  if (posts.length < MIN_POSTS) {
    console.log(
      `[weekly-digest] only ${posts.length} posts in the last ${DAYS} days (< min-posts=${MIN_POSTS}). ` +
        "Skipping this week - no filler sends.",
    );
    return;
  }

  const subject = `Start Debugging weekly - ${wk}`;
  const intro =
    "The best new posts on Start Debugging this week. Pick the one that solves something you're stuck on; skip the rest.";

  const body = renderMarkdown(posts, { subject, intro });
  const plaintext = renderPlainText(posts, { subject, intro });

  if (VERBOSE || !APPLY) {
    console.log("\n--- Digest preview ---\n");
    console.log(body);
  }

  if (!APPLY) {
    console.log("\nDry run - preview only. No history checked or email created.");
    return;
  }

  const existing = (await loadLog())[wk];
  if (existing?.pending) throw new Error(`Unresolved attempt for ${wk}.`);
  if (existing) {
    console.log(`[weekly-digest] Already recorded for ${wk}. Skipping.`);
    return;
  }
  if (!nonempty(process.env.BUTTONDOWN_API_KEY)) throw new Error("BUTTONDOWN_API_KEY is not set");
  if (await alreadyCreated(wk, subject)) {
    console.log(`[weekly-digest] Buttondown already has ${wk}. Skipping.`);
    return;
  }

  const slugs = posts.map((p) => p.slug);
  const reservation = { pending: true, at: new Date().toISOString(), send: SEND, slugs };
  await updateLog(wk, undefined, reservation);
  const res = await request(EMAILS, "POST", {
    subject, body, email_type: "public", status: SEND ? "about_to_send" : "draft",
    metadata: { start_debugging_week: wk },
  });
  const statuses = SEND ? ["about_to_send", "in_flight", "sent"] : ["draft"];
  if (!validId(res?.id) || res.subject !== subject || !statuses.includes(res.status) ||
      res.metadata?.start_debugging_week !== wk) {
    throw new Error("Unconfirmed Buttondown POST response.");
  }
  await updateLog(wk, reservation, { at: new Date().toISOString(), id: res.id, sent: SEND, slugs });
  console.log(`[weekly-digest] Buttondown ${SEND ? "accepted send request" : "saved as draft"} for ${wk}.`);
}

main().catch((err) => {
  console.error("[weekly-digest] failed:", err.message);
  console.error("Do not retry. Reconcile history and local state first (site/scripts/weekly-digest.md).");
  process.exitCode = 1;
});
