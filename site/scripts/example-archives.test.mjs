import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync, strFromU8 } from "fflate";
import { readExampleManifest, buildExampleArchive } from "../src/lib/example-archives.mjs";

const directory = fileURLToPath(new URL("../../examples/", import.meta.url));
test("all article downloads contain their complete declared source and license, without build outputs", async () => {
  const manifest = await readExampleManifest(directory);
  assert(manifest.length > 0);
  for (const example of manifest) {
    const bytes = await buildExampleArchive(directory, example, path.join(directory, "../LICENSE"));
    const zip = unzipSync(bytes);
    for (const name of example.files) {
      assert.deepEqual(Buffer.from(zip[`${example.slug}/${name}`]), await fs.readFile(path.join(directory, example.slug, name)));
    }
    assert.match(strFromU8(zip[`${example.slug}/LICENSE`]), /MIT License/);
    assert.deepEqual(
      Buffer.from(zip[`${example.slug}/VERIFICATION.md`]),
      await fs.readFile(path.join(directory, example.files.includes("VERIFICATION.md") ? example.slug : "", "VERIFICATION.md")),
      "each download must preserve its own verification record, with the shared record as a fallback",
    );
    assert(!Object.keys(zip).some((name) => /\/(?:bin|obj|node_modules|\.expo|dist)\//.test(name)));
    assert.deepEqual(bytes, await buildExampleArchive(directory, example, path.join(directory, "../LICENSE")), "archive should be deterministic");
  }
});
test("the .NET 10 and 11 downloads retain their original targets and permit major runtime fallback", async () => {
  const targets = {
    "unsafe-accessor": "<TargetFramework>net8.0</TargetFramework>",
    "unsafe-accessor-benchmarks": "<TargetFramework>net8.0</TargetFramework>",
    "generic-type-definition-benchmarks": "<TargetFrameworks>net7.0;net8.0</TargetFrameworks>",
    "process-wait": "<TargetFrameworks>net8.0;net10.0</TargetFrameworks>",
    "system-text-json-options": "<TargetFramework>$(ExampleTargetFramework)</TargetFramework>",
    "windows-screenshot": "<TargetFramework>net8.0-windows</TargetFramework>",
  };
  const manifest = await readExampleManifest(directory);
  for (const [slug, target] of Object.entries(targets)) {
    const example = manifest.find((entry) => entry.slug === slug);
    assert.ok(example, `missing example: ${slug}`);
    const zip = unzipSync(await buildExampleArchive(directory, example, path.join(directory, "../LICENSE")));
    const project = example.files.find((file) => file.endsWith(".csproj"));
    assert.ok(project, `missing project: ${slug}`);
    const xml = strFromU8(zip[`${slug}/${project}`]).replace(/<!--[\s\S]*?-->/g, "");
    assert.ok(xml.includes(target), `${slug} should retain ${target}`);
    assert.match(xml, /<RollForward>\s*Major\s*<\/RollForward>/, `${slug} should allow major runtime fallback`);
  }
});

test("manifest and archive paths cannot include arbitrary files outside an example", async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "example-archive-"));
  try {
    await fs.writeFile(path.join(temporary, "manifest.json"), JSON.stringify([{ slug: "sample", files: ["../secret"] }]));
    await assert.rejects(readExampleManifest(temporary));
    await fs.mkdir(path.join(temporary, "sample"));
    await fs.writeFile(path.join(temporary, "outside"), "not an example");
    await fs.symlink(path.join(temporary, "outside"), path.join(temporary, "sample", "link"));
    await assert.rejects(buildExampleArchive(temporary, { slug: "sample", files: ["link"] }, path.join(directory, "../LICENSE")));
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
});
