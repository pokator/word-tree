// @vitest-environment node
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { expandOp, replayGraph } from "../graph/exploreState";
import { buildStarter, STARTER_ROOT } from "./buildStarter";
import { restoreMeaning } from "./datasetFormat";
import { buildIndexes } from "./deriveIndexes";
import starter from "./starter.json";
import { STARTER, starterCanExpand, starterOps } from "./starterDataset";

const read = (name) => JSON.parse(gunzipSync(readFileSync(`public/data/${name}`)));
const words = read("words.gzjson");
const KANJI = read("kanji.gzjson");
const fresh = structuredClone(buildStarter(words, KANJI)); // before restoreMeaning edits the words
words.forEach(restoreMeaning);
const FULL = { KANJI, WORDS: words, ...buildIndexes(words) };

const opts = { maxWords: 8, isJlptAllowed: () => true, filtered: false };
const shown = (g) => ({ nodes: [...g.nodes], links: g.links });

describe("starter dataset", () => {
  it("is up to date with the shipped dictionary (npm run generate:offline-gz)", () => {
    expect(starter).toEqual(fresh);
  });

  it("draws exactly what the full dictionary would, for every expansion it allows", () => {
    for (const first of ["k:日", "k:本", "k:語"]) {
      const ops = [first];
      // Then every node on screen, twice over, wherever the slice allows it.
      for (let pass = 0; pass < 2; pass++) {
        for (const id of [...replayGraph(STARTER, STARTER_ROOT, ops, opts).nodes.keys()]) {
          const graph = replayGraph(STARTER, STARTER_ROOT, ops, opts);
          const op = expandOp(id);
          if (!graph.nodes.get(id).expanded && starterCanExpand(graph, op, opts)) ops.push(op);
        }
      }
      expect(ops.length).toBeGreaterThan(5);
      expect(shown(replayGraph(STARTER, STARTER_ROOT, ops, opts))).toEqual(
        shown(replayGraph(FULL, STARTER_ROOT, ops, opts))
      );
    }
  });

  it("holds back what it can't answer in full", () => {
    const split = (ops, over) => starterOps(STARTER_ROOT, ops, { ...opts, ...over });
    // 英 has only 英語 here, a third batch of 日 runs out, and meaning
    // neighbours and off-default Commonness need data it doesn't have.
    expect(split(["k:語", "w:英語", "k:英"])).toEqual({ ready: ["k:語", "w:英語"], waiting: ["k:英"] });
    expect(split(["k:日", "k:日", "k:日"]).waiting).toEqual(["k:日"]);
    expect(split(["s:日本語", "k:日@60", "k:日~all", "l:学/学校"]).ready).toEqual([]);
    expect(split(["k:日"], { filtered: true }).waiting).toEqual(["k:日"]);
  });
});
