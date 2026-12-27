import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

async function fixture(t) {
  // Keep the isolated copy under site so it can resolve the same node_modules.
  const site = fileURLToPath(new URL("../", import.meta.url));
  const dir = await fs.mkdtemp(path.join(site, ".og-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const script = "scripts/generate-og-images.mjs";
  for (const file of [script, "fonts/Inter-Regular.otf", "fonts/Inter-Bold.otf", "public/favicon.svg"]) {
    await fs.mkdir(path.join(dir, path.dirname(file)), { recursive: true });
    await fs.copyFile(path.join(site, file), path.join(dir, file));
  }
  const posts = path.join(dir, "src/content/blog/2026/01");
  await fs.mkdir(posts, { recursive: true });
  const run = () => execFileSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
  return { dir, posts, run };
}

test("rebuilds stale previews losslessly and reuses the new cache", async (t) => {
  const { dir, posts, run } = await fixture(t);
  const post = path.join(posts, "example.md");
  const images = ["public/og/default.png", "public/og/2026/01/example.png"];
  await fs.writeFile(post, "---\ntitle: Example\n---\n");
  await fs.utimes(post, 1, 1);
  run();
  const original = [];
  for (const name of images) {
    const file = path.join(dir, name);
    const png = await fs.readFile(file);
    const { format, width, height, isPalette } = await sharp(png).metadata();
    assert.deepEqual([format, width, height, isPalette], ["png", 1200, 630, false]);
    original.push(png);
    // Older generator output, newer than the article, with the same pixels.
    const old = await sharp(png).png({ compressionLevel: 0 }).toBuffer();
    assert.ok(old.length > png.length);
    await fs.writeFile(file, old);
    await fs.utimes(file, 2, 2);
  }
  const averageBytes = original.reduce((sum, png) => sum + png.length, 0) / original.length;
  assert.ok(averageBytes <= 45_000, `Fixture previews average ${averageBytes} bytes`);
  assert.match(run(), /generated=1 skipped=0/);
  for (const [i, name] of images.entries()) {
    assert.ok(original[i].equals(await fs.readFile(path.join(dir, name))));
  }
  const cached = run();
  assert.match(cached, /generated=0 skipped=1/);
  assert.doesNotMatch(cached, /wrote default/);

  // With only "constructor" as the title, a blank heading leaves no
  // white pixels. The blue brand and green footer are both below 220 red.
  await fs.writeFile(path.resolve(dir, post), "---\ntitle: constructor\n---\n");
  assert.match(run(), /generated=1 skipped=0/);
  const { channels } = await sharp(path.join(dir, images[1])).stats();
  assert.ok(channels[0].max >= 220, "draw the word constructor in the preview");
});

test("wraps only overflowing identifiers and keeps the full title above the footer", async (t) => {
  const { dir, posts, run } = await fixture(t);
  const prefix = "Sample data generation for the test case. ".repeat(5);
  const titles = {
    wide: "Microsoft.Extensions.DependencyInjection",
    unbroken: "M".repeat(36),
    close: "Migrate from System.Web.HttpContext to Microsoft.AspNetCore.Http.HttpContext",
    fits: "ServicePointManager.SecurityProtocol",
    first: prefix + "First",
    second: prefix + "Second",
  };
  for (const [slug, title] of Object.entries(titles)) {
    await fs.writeFile(path.join(posts, slug + ".md"), `---\ntitle: ${title}\n---\n`);
  }
  assert.match(run(), /generated=6 skipped=0/);
  const preview = (slug) => fs.readFile(path.join(dir, "public/og/2026/01", slug + ".png"));
  // Only the white title has this much red. Check rendered ink, since the
  // layout box alone reported a fit even when text ran off the canvas.
  for (const slug of Object.keys(titles)) {
    const { data, info } = await sharp(await preview(slug)).raw().toBuffer({ resolveWithObject: true });
    let right = 0;
    let top = info.height;
    let bottom = 0;
    for (let i = 0; i < info.width * info.height; i++) {
      if (data[i * info.channels] < 220) continue;
      const y = Math.floor(i / info.width);
      right = Math.max(right, i % info.width);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    assert.ok(right > 0 && right <= 1180, `${slug}: title ends at ${right}px`);
    assert.ok(top >= 125 && bottom <= 510, `${slug}: title spans ${top}–${bottom}px`);
    if (slug === "fits") assert.ok(bottom - top < 67, "the fitting name should stay on one line");
    // HttpContext fits at its camel-case boundary. Splitting it mid-word
    // would fill the line (about 1100px) and strand the last three letters.
    if (slug === "close") assert.ok(right < 1040, "prefer breaking at the start of Context");
  }
  // Identical up to character 140, so truncating these would give the same PNG.
  assert.ok(!(await preview("first")).equals(await preview("second")));
});
