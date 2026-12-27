import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

test("rebuilds stale previews losslessly and reuses the new cache", async (t) => {
  // Keep the isolated copy under site so it can resolve the same node_modules.
  const site = fileURLToPath(new URL("../", import.meta.url));
  const dir = await fs.mkdtemp(path.join(site, ".og-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const post = "src/content/blog/2026/01/example.md";
  const script = "scripts/generate-og-images.mjs";
  const images = ["public/og/default.png", "public/og/2026/01/example.png"];
  for (const file of [script, "fonts/Inter-Regular.otf", "fonts/Inter-Bold.otf", "public/favicon.svg"]) {
    await fs.mkdir(path.join(dir, path.dirname(file)), { recursive: true });
    await fs.copyFile(path.join(site, file), path.join(dir, file));
  }
  await fs.mkdir(path.join(dir, path.dirname(post)), { recursive: true });
  await fs.writeFile(path.join(dir, post), "---\ntitle: Example\n---\n");
  await fs.utimes(path.join(dir, post), 1, 1);
  const run = () => execFileSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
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
});
