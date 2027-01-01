// Regenerates the slices of the dictionary that let a graph be drawn, and
// expanded, before the ~7MB dictionary arrives (see src/data/useStarter.js):
// src/data/starter.json for the home page, bundled with the app, and
// public/data/starter/ for every other word, fetched as needed. Reads the shipped
// public/data files, so run it after compress-offline-dataset.mjs; `npm run
// generate:offline-gz` runs both, and starterDataset.test.js fails if this is
// out of date.
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runnerImport } from "vite";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => JSON.parse(gunzipSync(readFileSync(path.join(ROOT, "public/data", name))));
const { buildStarters, starterShardFile } = (await runnerImport("./src/data/buildStarter.js", { root: ROOT, configFile: false })).module;

const { home, shards } = buildStarters(read("words.gzjson"), read("kanji.gzjson"));
const json = JSON.stringify(home);
writeFileSync(path.join(ROOT, "src/data/starter.json"), `${json}\n`);
console.log(`starter.json: ${(json.length / 1024).toFixed(1)}KB (${(gzipSync(json).length / 1024).toFixed(1)}KB gzipped)`);

mkdirSync(path.join(ROOT, "public/data/starter"), { recursive: true });
const sizes = shards.map((shard, n) => {
  const gz = gzipSync(JSON.stringify(shard), { level: 9 });
  writeFileSync(path.join(ROOT, "public", starterShardFile(n)), gz);
  return gz.length;
});
const kb = (bytes) => (bytes / 1024).toFixed(1);
console.log(
  `data/starter: ${shards.length} files, ${kb(sizes.reduce((a, b) => a + b))}KB in all, largest ${kb(Math.max(...sizes))}KB`
);
