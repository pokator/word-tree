import homeSlice from "./starter.json";
import { STARTER_WORDS_PER_KANJI } from "./buildStarter";
import { restoreMeaning } from "./datasetFormat";
import { buildIndexes } from "./deriveIndexes";
import { extractKanjiComponents } from "../graph/kanji";
import { parseOpArg, replayGraph } from "../graph/exploreState";

/**
 * Merges slices of the dictionary (see buildStarter.js) into something shaped
 * like useWordData's result, so there's a graph to explore while the dictionary
 * downloads. Only for drawing the graph: search, bookmarks and Anki need every
 * word, so they wait for the real thing.
 */
export function mergeStarter(slices) {
  const entries = new Map();
  for (const { words } of slices) {
    for (const [i, w] of Object.entries(words)) if (!entries.has(i)) entries.set(i, restoreMeaning({ ...w }));
  }
  const WORDS = [...entries].sort(([a], [b]) => a - b).map(([, w]) => w);
  return {
    KANJI: Object.assign({}, ...slices.map((s) => s.kanji)),
    WORDS,
    ...buildIndexes(WORDS),
    // Kanji whose most common words are here. Any other kanji has only
    // whichever of its words another one brought in.
    tops: Object.assign({}, ...slices.map((s) => s.tops)),
    source: "starter",
    version: slices.length,
    loading: true,
  };
}

/** The home page's, bundled with the app. */
export const HOME_STARTER = mergeStarter([homeSlice]);
export const HOME_SLICE = homeSlice;

/** Whether `starter` can draw the graph of `root` (kanji mode's graph only).
 * A word with no kanji has nothing to draw but its entry. */
export function starterCovers(starter, root, start) {
  const chars = extractKanjiComponents(root);
  return start !== "word" && chars.length > 0 && chars.every((c) => starter.tops[c]);
}

/** The kanji whose slices it takes to draw `root` and replay `ops`. */
export function starterKanji(root, ops) {
  const chars = new Set(extractKanjiComponents(root));
  for (const op of ops) if (/^[kl]:/.test(op)) chars.add(Array.from(op.slice(2))[0]);
  return [...chars];
}

/**
 * Whether expanding by `op` (graph/exploreState.js) shows exactly what the full
 * dictionary would. If not, the expansion has to wait for it.
 */
export function starterCanExpand(starter, graph, op, { maxWords, filtered }) {
  if (op.startsWith("w:")) return true;
  if (op.startsWith("l:")) {
    const [char, word] = op.slice(2).split("/");
    return Boolean(starter.KANJI[char] && starter.WORDS_BY_TEXT[word]);
  }
  if (!op.startsWith("k:") || filtered) return false;
  const { target, commonness } = parseOpArg(op.slice(2));
  const top = starter.tops[target];
  if (!top || commonness > 0) return false;
  if (top.length < STARTER_WORDS_PER_KANJI) return true; // that's all its words
  const id = `kanji:${target}`;
  const linked = graph.links.filter((l) => l.source === id || l.target === id).length;
  // Strictly fewer, so "is there more to reveal?" comes out right as well.
  return linked + maxWords < STARTER_WORDS_PER_KANJI;
}

/** Splits `ops` into those that can be shown now and those that have to wait. */
export function starterOps(starter, root, ops, { maxWords, isJlptAllowed, filtered }) {
  const ready = [];
  const waiting = [];
  for (const op of ops) {
    const graph = replayGraph(starter, root, ready, { maxWords, isJlptAllowed });
    const size = op.startsWith("k:") ? parseOpArg(op.slice(2)).size : undefined;
    const batch = size === undefined ? maxWords : size === "all" ? Infinity : Number(size);
    (starterCanExpand(starter, graph, op, { maxWords: batch, filtered }) ? ready : waiting).push(op);
  }
  return { ready, waiting };
}
