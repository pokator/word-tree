// Regenerates src/data/starter.json, the slice of the dictionary bundled with
// the app so the home page's graph can be drawn, and expanded, before the
// ~7MB dictionary arrives (see src/data/starterDataset.js). Reads the shipped
// public/data files, so run it after compress-offline-dataset.mjs; `npm run
// generate:offline-gz` runs both, and starterDataset.test.js fails if this is
// out of date.
import { gunzipSync, gzipSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runnerImport } from "vite";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => JSON.parse(gunzipSync(readFileSync(path.join(ROOT, "public/data", name))));
const { buildStarter } = (await runnerImport("./src/data/buildStarter.js", { root: ROOT, configFile: false })).module;

const json = JSON.stringify(buildStarter(read("words.gzjson"), read("kanji.gzjson")));
writeFileSync(path.join(ROOT, "src/data/starter.json"), `${json}\n`);
console.log(`starter.json: ${(json.length / 1024).toFixed(1)}KB (${(gzipSync(json).length / 1024).toFixed(1)}KB gzipped)`);
