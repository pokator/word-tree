// @vitest-environment node
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { expandOp, replayGraph } from "../graph/exploreState";
import { extractKanjiComponents } from "../graph/kanji";
import { buildStarters, STARTER_ROOT, starterShardFile, starterShardOf } from "./buildStarter";
import { restoreMeaning } from "./datasetFormat";
import { buildIndexes } from "./deriveIndexes";
import { SHARDS } from "./semantic";
import homeSlice from "./starter.json";
import { HOME_STARTER, mergeStarter, starterCanExpand, starterCovers, starterOps } from "./starterDataset";

const read = (file) => JSON.parse(gunzipSync(readFileSync(`public/${file}`)));
const words = read("data/words.gzjson");
const KANJI = read("data/kanji.gzjson");
const fresh = JSON.stringify(buildStarters(words, KANJI)); // before restoreMeaning edits the words
const shipped = read("data/words.gzjson").map(restoreMeaning);
const FULL = { KANJI, WORDS: shipped, ...buildIndexes(shipped) };

const opts = { maxWords: 8, isJlptAllowed: () => true, filtered: false };
const shown = (g) => ({ nodes: [...g.nodes], links: g.links });
const shards = Array.from({ length: SHARDS }, (_, n) => read(starterShardFile(n)));
const starterFor = (...chars) =>
  mergeStarter([homeSlice, ...[...new Set(chars.map(starterShardOf))].map((n) => shards[n])]);

// Expands every node on screen, twice over, wherever the starter allows it.
function explore(starter, root) {
  const ops = [];
  for (let pass = 0; pass < 2; pass++) {
    for (const id of [...replayGraph(starter, root, ops, opts).nodes.keys()]) {
      const graph = replayGraph(starter, root, ops, opts);
      const op = expandOp(id);
      if (!graph.nodes.get(id).expanded && starterCanExpand(starter, graph, op, opts)) ops.push(op);
    }
  }
  return ops;
}

describe("starter dataset", () => {
  it("is up to date with the shipped dictionary (npm run generate:offline-gz)", () => {
    expect(JSON.stringify({ home: homeSlice, shards }) === fresh).toBe(true);
  });

  // A common word, single kanji, one with kana, a repeated kanji, a kanji with
  // few words, and one outside the BMP.
  it.each([STARTER_ROOT, "学校", "学", "食べる", "日曜日", "憂鬱", "𠮟る"])("draws %s just as the full dictionary would", (root) => {
    const starter = root === STARTER_ROOT ? HOME_STARTER : starterFor(...extractKanjiComponents(root));
    expect(starterCovers(starter, root)).toBe(true);
    const ops = explore(starter, root);
    expect(ops.length).toBeGreaterThan(0);
    expect(shown(replayGraph(starter, root, ops, opts))).toEqual(shown(replayGraph(FULL, root, ops, opts)));
  });

  it("has the entry of every common word with a kanji, in its first kanji's slice", () => {
    const missing = words.filter((w, i) => {
      const [first] = extractKanjiComponents(w.word);
      return w.rank != null && first && !shards[starterShardOf(first)].words[i];
    });
    expect(missing).toEqual([]);
  });

  it("holds back what it can't answer in full", () => {
    const split = (ops, over, starter = HOME_STARTER) => starterOps(starter, STARTER_ROOT, ops, { ...opts, ...over });
    // 英 has only 英語 here until its own slice loads, a third batch of 日 runs
    // out, and meaning neighbours and off-default Commonness need other data.
    const ops = ["k:語", "w:英語", "k:英"];
    expect(split(ops)).toEqual({ ready: ["k:語", "w:英語"], waiting: ["k:英"] });
    expect(split(ops, {}, starterFor("英")).waiting).toEqual([]);
    expect(split(["k:日", "k:日", "k:日"]).waiting).toEqual(["k:日"]);
    expect(split(["s:日本語", "k:日@60", "k:日~all", "l:学/学校"]).ready).toEqual([]);
    expect(split(["k:日"], { filtered: true }).waiting).toEqual(["k:日"]);
    expect(starterCovers(HOME_STARTER, "学校")).toBe(false);
    expect(starterCovers(HOME_STARTER, "ああ")).toBe(false);
    expect(starterCovers(HOME_STARTER, STARTER_ROOT, "word")).toBe(false);
  });
});
