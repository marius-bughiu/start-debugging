import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const now = "2027-01-04T00:15:00Z"; // Monday UTC, still Sunday in California
const week = "2027-W01";
const subject = "Start Debugging weekly - " + week;
const previous = { id: "old", subject: "Start Debugging weekly - 2026-W53", status: "sent" };
const page = (...results) => ({ count: results.length, results, next: null });
const next = "https://api.buttondown.com/v1/emails?page=2";
const first = { results: [previous], count: 2, next };
const apply = ["--apply"];
const send = ["--apply", "--send"];

async function fixture(t) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "weekly-digest-"));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const file = (name) => path.join(cwd, name);
  const log = file("tasks/weekly-digest-log.json");
  const read = async () => JSON.parse(await fs.readFile(log, "utf8"));
  const calls = async () => (await fs.readFile(file("calls"), "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  const methods = async () => (await calls()).map(c => c.method);
  await fs.mkdir(file("tasks"));
  await fs.writeFile(file("calls"), "");
  await fs.mkdir(file("site/scripts"), { recursive: true });
  await fs.symlink(fileURLToPath(new URL("../node_modules", import.meta.url)), file("site/node_modules"), "dir");
  await fs.copyFile(new URL("./weekly-digest.mjs", import.meta.url), file("site/scripts/weekly-digest.mjs"));
  await fs.mkdir(file("site/src/content/blog"), { recursive: true });
  for (const slug of ["a", "b", "c"]) {
    await fs.writeFile(file("site/src/content/blog/" + slug + ".md"), "---\ntitle: Sample\npubDate: 2027-01-03\n---\n");
  }

  function run(scenario = {}, args = apply) {
    const env = { HOME: cwd, TMPDIR: cwd, TZ: "America/Los_Angeles", FIXTURE: JSON.stringify({ now, ...scenario }) };
    if (!scenario.noKey) env.BUTTONDOWN_API_KEY = "fixture-only";
    const preload = new URL("./fixtures/digest-transport.mjs", import.meta.url).href;
    return new Promise((resolve, reject) => {
      execFile(process.execPath, ["--import", preload, "site/scripts/weekly-digest.mjs", ...args],
        { cwd, env, timeout: 10_000 }, (err, stdout, stderr) => {
          if (err && ![1, 87].includes(err.code)) return reject(err);
          resolve({ code: err?.code ?? 0, stdout, stderr });
        });
    });
  }
  return { run, log, read, calls, methods, tasks: file("tasks"), contested: file("contested") };
}

function stopped({ code, stdout, stderr }) {
  assert.equal(code, 1);
  assert.match(stderr, /Do not retry.*weekly-digest.md/);
  assert.doesNotMatch(stdout, /saved as draft|accepted send/);
  assert.doesNotMatch(stdout + stderr, /fixture-private|fixture-only/);
}

test("preview, slow weeks and missing key never request or reserve", async (t) => {
  const f = await fixture(t);
  const preview = await f.run({ noKey: true }, ["--send"]);
  assert.equal(preview.code, 0);
  assert.ok(preview.stdout.includes(subject));
  assert.match(preview.stdout, /Dry run.*No history checked/);
  assert.match((await f.run({}, ["--apply", "--min-posts=4"])).stdout, /Skipping/);
  stopped(await f.run({ noKey: true }));
  assert.deepEqual(await f.methods(), []);
  assert.deepEqual(await fs.readdir(f.tasks), []);
});

test("only absence is fresh history, never an unreadable or malformed log", async (t) => {
  const f = await fixture(t);
  for (const raw of ["{", "null", "[]", "false", '{"bad":{}}', '{"2027-W01":false}', '{"2026-W53":{"id":"a"}}', "{}"]) {
    await fs.writeFile(f.log, raw);
    stopped(await f.run({ unreadable: raw === "{}" }));
    assert.equal(await fs.readFile(f.log, "utf8"), raw);
  }
  await fs.unlink(f.log);
  await fs.symlink("missing", f.log);
  stopped(await f.run());
  assert.deepEqual(await f.methods(), []);
});

test("one creation across modes, then a later ISO week can send the same posts", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.run({ pages: [page(previous)] })).code, 0);
  const original = (await f.read())[week];
  assert.deepEqual(original, { at: new Date(now).toISOString(), id: "email_" + week, sent: false, slugs: ["a", "b", "c"] });
  assert.equal((await f.run({}, send)).code, 0);
  const later = { now: "2027-01-11T09:00:00Z", pages: [page({ id: original.id, subject, status: "draft" })] };
  assert.equal((await f.run(later, [...send, "--days=14"])).code, 0);
  assert.equal((await f.run(later, [...apply, "--days=14"])).code, 0);
  const log = await f.read();
  assert.deepEqual(log[week], original);
  assert.equal(log["2027-W02"].sent, true);
  assert.deepEqual(await f.methods(), ["GET", "POST", "GET", "POST"]);
  const [, draft, , delivery] = await f.calls();
  assert.equal(draft.data.status, "draft");
  assert.equal(draft.data.metadata.start_debugging_week, week);
  assert.equal(delivery.data.status, "about_to_send");
});

test("after log loss, versioned reads find a draft on page two that a legacy key would hide", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.run()).code, 0);
  const draft = { id: (await f.read())[week].id, status: "draft", subject };
  await fs.unlink(f.log);

  const result = await f.run({ pages: [first, { ...page(draft), count: 2 }] }, send);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /already has/);
  assert.deepEqual(await f.methods(), ["GET", "POST", "GET", "GET"]);
  assert.deepEqual(await fs.readdir(f.tasks), []);
});

test("lost log: sent and renamed digests on page two suppress creation", async (t) => {
  const f = await fixture(t);
  for (const match of [
    { id: "b", status: "sent", subject },
    { id: "c", status: "scheduled", subject: "Edited", metadata: { start_debugging_week: week } },
  ]) {
    const result = await f.run({ pages: [first, { ...page(match), count: 2 }] }, send);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /already has/);
  }
  assert.deepEqual(await f.methods(), Array(4).fill("GET"));
  assert.deepEqual(await fs.readdir(f.tasks), []);
});

test("history errors, unsafe pagination and incomplete results fail closed", async (t) => {
  const f = await fixture(t);
  for (const pages of [
    [401], [302], ["timeout"], ["invalid"], [{}], [page({})], [{ ...first, next: null }],
    [page({ ...previous, metadata: { start_debugging_week: 1 } })],
    [{ ...first, next: "https://example.invalid/?page=2" }], [{ ...first, next: next + "&extra=1" }],
    [first, { ...page(previous), count: 2 }], [first, page()], [first, 500],
  ]) stopped(await f.run({ pages }));
  assert.ok((await f.methods()).every(m => m === "GET"));
  assert.deepEqual(await fs.readdir(f.tasks), []);
});

test("first-send confirmation rejection keeps the reservation and blocks both modes", async (t) => {
  const f = await fixture(t);
  const result = await f.run({ post: "sending_requires_confirmation" }, send);
  stopped(result);
  assert.match(result.stderr, /Buttondown POST HTTP 400/);
  assert.doesNotMatch(result.stdout + result.stderr, /sending_requires_confirmation|Authorization|Sample/);
  assert.equal((await f.calls())[1].data.status, "about_to_send");
  const reservation = await f.read();
  assert.deepEqual(reservation, {
    [week]: { pending: true, at: new Date(now).toISOString(), send: true, slugs: ["a", "b", "c"] },
  });
  for (const args of [send, apply]) {
    const retry = await f.run({}, args);
    stopped(retry);
    assert.match(retry.stderr, /Unresolved attempt/);
    assert.deepEqual(await f.read(), reservation);
  }
  assert.deepEqual(await f.methods(), ["GET", "POST"]);
});

test("ambiguous POST and abrupt exit leave a reservation, including for a different mode", async (t) => {
  const draft = { id: "a", subject, status: "draft", metadata: { start_debugging_week: week } };
  for (const post of ["timeout", "interrupt", "invalid", 500, 200, {}, { ...draft, id: " " },
    { ...draft, subject: "other" }, { ...draft, status: "sent" }, { ...draft, metadata: {} }]) {
    const f = await fixture(t);
    const result = await f.run({ post });
    if (post === "interrupt") assert.equal(result.code, 87);
    else stopped(result);
    assert.equal((await f.read())[week].pending, true);
    stopped(await f.run({}, send));
    assert.deepEqual(await f.methods(), ["GET", "POST"]);
  }
});

test("pending blocks its week only and a stale writer file is never stolen", async (t) => {
  const f = await fixture(t);
  const lock = f.log + ".tmp";
  await fs.writeFile(lock, "interrupted");
  stopped(await f.run());
  assert.equal(await fs.readFile(lock, "utf8"), "interrupted");
  assert.deepEqual(await f.methods(), ["GET"]);
  await fs.unlink(lock);
  stopped(await f.run({ post: "timeout" }));
  const before = await f.read();
  assert.match((await f.run({ noKey: true }, [])).stdout, /Dry run/);
  assert.deepEqual(await f.read(), before);
  assert.equal((await f.run({ now: "2027-01-11T09:00:00Z" }, [...apply, "--days=14"])).code, 0);
  const after = await f.read();
  assert.deepEqual(after[week], before[week]);
  assert.equal(after["2027-W02"].id, "email_2027-W02");
});

test("failed reservation prevents POST and failed final save retains pending history", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(f.log, "{}");
  stopped(await f.run({ failRename: 1 }));
  assert.equal(await fs.readFile(f.log, "utf8"), "{}");
  assert.deepEqual(await f.methods(), ["GET"]);
  stopped(await f.run({ failRename: 2 }, send));
  assert.equal((await f.read())[week].pending, true);
  stopped(await f.run());
  assert.deepEqual(await f.methods(), ["GET", "GET", "POST"]);
});

test("two processes racing after a clear history check cannot both POST", async (t) => {
  const f = await fixture(t);
  const attempts = await Promise.all([f.run({ racer: 1 }), f.run({ racer: 2 }, send)]);
  assert.deepEqual(attempts.map(r => r.code).sort(), [0, 1]);
  assert.deepEqual(await f.methods(), ["GET", "GET", "POST"]);
  assert.equal((await f.read())[week].id, "email_" + week);
});

test("a competing reservation cannot strand the winner's confirmed POST", async (t) => {
  const f = await fixture(t);
  const [winner, loser] = await Promise.all([
    f.run({ racer: 1, holdLock: 2 }),
    f.run({ racer: 2, holdLock: 2 }, send),
  ]);
  await fs.access(f.contested);
  stopped(loser);
  assert.match(loser.stderr, /Digest reservation changed/);
  assert.deepEqual(await f.methods(), ["GET", "GET", "POST"]);
  assert.equal(winner.code, 0, winner.stderr);
  assert.match(winner.stdout, /saved as draft/);
  assert.deepEqual(await f.read(), {
    [week]: { at: new Date(now).toISOString(), id: "email_" + week, sent: false, slugs: ["a", "b", "c"] },
  });
  assert.deepEqual(await fs.readdir(f.tasks), ["weekly-digest-log.json"]);
});

for (const holdLock of [1, 2]) {
  const writer = holdLock === 1 ? "completion" : "reservation";
  test(`different weeks both finish when the ${writer} holds the lock`, async (t) => {
    const f = await fixture(t);
    const attempts = await Promise.all([
      f.run({ racer: 1, holdLock }),
      f.run({ racer: 2, holdLock, now: "2027-01-11T09:00:00Z" }, [...send, "--days=14"]),
    ]);
    await fs.access(f.contested);
    assert.deepEqual(attempts.map(r => r.code), [0, 0]);
    assert.deepEqual(await f.methods(), ["GET", "GET", "POST", "POST"]);
    const log = await f.read();
    assert.equal(log[week].id, "email_" + week);
    assert.equal(log["2027-W02"].id, "email_2027-W02");
  });
}
