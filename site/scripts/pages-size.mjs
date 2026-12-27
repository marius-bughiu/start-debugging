// Measure unpacked files after Pagefind, before upload-pages-artifact archives dist.
import { appendFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const [dist, output] = process.argv.slice(2);
const warningBytes = Number(process.env.PAGES_SIZE_WARNING_BYTES ?? 850_000_000);
if (!Number.isSafeInteger(warningBytes) || warningBytes < 1) {
  throw new Error("PAGES_SIZE_WARNING_BYTES must be a positive integer");
}

function groupFor(file) {
  if (file.startsWith("og/")) return "Social previews";
  if (file.startsWith("wp-content/")) return "Article media";
  if (file.startsWith("pagefind/")) return "Search index";
  if (/^\d{4}\/\d{2}\/[^/]+\/index\.html$/.test(file)) return "English articles";
  if (/^[a-z]{2}(?:-[a-z]{2})?\/\d{4}\/\d{2}\/[^/]+\/index\.html$/.test(file)) return "Translated articles";
  if (/^(?:[^/]+\/)?tag\//.test(file)) return "Tag pages";
  if (/^(?:[^/]+\/)?page\//.test(file)) return "Paginated indexes";
  return file.endsWith(".html") ? "Other HTML" : "Other files";
}

const groups = new Map();
let bytes = 0;
let files = 0;

function measure(dir, prefix = "") {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    // Match the default hidden-file exclusion of upload-pages-artifact.
    if (entry.name.startsWith(".")) continue;
    const file = path.join(dir, entry.name);
    const relative = prefix + entry.name;
    if (entry.isDirectory()) {
      measure(file, relative + "/");
      continue;
    }
    // Don't silently undercount a link that the archive would dereference.
    if (!entry.isFile()) throw new Error(`Unexpected Pages entry: ${relative}`);
    const size = statSync(file).size;
    const name = groupFor(relative);
    const group = groups.get(name) ?? { name, bytes: 0, files: 0 };
    group.bytes += size;
    group.files++;
    groups.set(name, group);
    bytes += size;
    files++;
  }
}

measure(dist);
if (!files) throw new Error("No published files found");
const largest = [...groups.values()]
  .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
  .slice(0, 5);
const report = { bytes, files, warningBytes, largest };
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");

const mb = (size) => (size / 1_000_000).toFixed(2) + " MB";
const summary = [
  "### GitHub Pages size",
  "",
  `**${mb(bytes)}** unpacked (${bytes} bytes in ${files} files)`,
  "",
  "| Largest groups | Size | Files |",
  "| --- | ---: | ---: |",
  ...largest.map((g) => `| ${g.name} | ${mb(g.bytes)} | ${g.files} |`),
  "",
];
if (bytes >= warningBytes) {
  const warning = `Published files reached ${mb(bytes)} (warning at ${mb(warningBytes)}).`;
  console.log(`::warning::${warning}`);
  summary.push(`**Warning** — ${warning}`, "");
}
console.log(summary.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join("\n"));
}
