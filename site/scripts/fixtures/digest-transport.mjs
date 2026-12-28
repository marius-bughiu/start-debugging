// Preloaded only in an isolated CLI fixture. No request can fall through to fetch.
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { Socket } from "node:net";
import { mock } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

const { now, pages, post, failRename, racer, unreadable } = JSON.parse(process.env.FIXTURE);
mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
const log = "tasks/weekly-digest-log.json";
const endpoint = "https://api.buttondown.com/v1/emails";
Socket.prototype.connect = () => process.exit(90);

if (unreadable) {
  const read = fs.readFile;
  fs.readFile = async (file, ...args) => {
    if (file.endsWith(log)) throw Object.assign(new Error("Cannot read log"), { code: "EACCES" });
    return read(file, ...args);
  };
}
if (failRename) {
  let n = 0;
  const rename = fs.rename;
  fs.rename = async (...args) => {
    if (++n === failRename) throw new Error("Simulated storage failure");
    return rename(...args);
  };
}

let page = 0;
globalThis.fetch = async (url, options) => {
  const { method, body, headers, redirect } = options;
  const data = body && JSON.parse(body);
  const requestHeaders = new Headers(headers);
  const expected = method === "GET" && page ? endpoint + "?page=" + (page + 1) : endpoint;
  if (url !== expected || !["GET", "POST"].includes(method) ||
      redirect !== "error" || requestHeaders.get("Authorization") !== "Token fixture-only" ||
      requestHeaders.has("X-Buttondown-Live-Dangerously") ||
      requestHeaders.get("X-API-Version") !== (method === "GET" ? "2026-11-10" : null)) process.exit(90);
  const call = { method, url, data: data && { status: data.status, metadata: data.metadata } };
  appendFileSync("calls", JSON.stringify(call) + "\n");

  if (method === "GET" && racer) {
    // Both processes must see an empty history before either can reserve.
    writeFileSync("ready-" + racer, "");
    while (!existsSync("ready-1") || !existsSync("ready-2")) await wait(10);
  }
  const reply = method === "GET" ? pages?.[page++] : post;
  if (reply === "interrupt") process.exit(87);
  if (reply === "timeout") throw new Error("fixture-private");
  if (reply === "invalid") return new Response("fixture-private", { status: method === "GET" ? 200 : 201 });
  if (typeof reply === "number") return new Response("fixture-private", { status: reply });
  if (method === "GET") return Response.json(reply ?? { count: 0, results: [], next: null });
  if (reply === "sending_requires_confirmation") {
    return Response.json({ code: reply, detail: "fixture-private" }, { status: 400 });
  }
  const { status, subject, metadata } = data;
  return Response.json(reply ?? { id: "email_" + metadata.start_debugging_week, status, subject, metadata }, { status: 201 });
};
