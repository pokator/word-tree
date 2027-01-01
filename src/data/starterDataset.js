import starter from "./starter.json";
import { STARTER_ROOT, STARTER_WORDS_PER_KANJI } from "./buildStarter";
import { restoreMeaning } from "./datasetFormat";
import { buildIndexes } from "./deriveIndexes";
import { extractKanjiComponents } from "../graph/kanji";
import { parseOpArg, replayGraph } from "../graph/exploreState";

const words = starter.words.map((w) => restoreMeaning({ ...w }));

/**
 * A slice of the dictionary around the home page's word, bundled with the app
 * so there's a graph to explore while the dictionary downloads. Shaped like
 * useWordData's result, but only for drawing the graph: search, bookmarks and
 * Anki need every word, so they wait for the real thing.
 */
export const STARTER = {
  KANJI: starter.kanji,
  WORDS: words,
  ...buildIndexes(words),
  source: "starter",
  loading: true,
};

// The kanji whose most common words are in the slice. Any other kanji has only
// whichever of its words another kanji brought in.
const COVERED = new Set(extractKanjiComponents(STARTER_ROOT));

export const starterCoversKanji = (char) => COVERED.has(char);

/** Whether the slice can draw the graph of `root` (kanji mode's graph only). */
export const starterCovers = (root, start) => root === STARTER_ROOT && start !== "word";

/**
 * Whether expanding by `op` (graph/exploreState.js) shows exactly what the full
 * dictionary would. If not, the expansion has to wait for it.
 */
export function starterCanExpand(graph, op, { maxWords, filtered }) {
  if (op.startsWith("w:")) return true;
  if (op.startsWith("l:")) {
    const [char, word] = op.slice(2).split("/");
    return Boolean(STARTER.KANJI[char] && STARTER.WORDS_BY_TEXT[word]);
  }
  if (!op.startsWith("k:") || filtered) return false;
  const { target, commonness } = parseOpArg(op.slice(2));
  if (!COVERED.has(target) || commonness > 0) return false;
  const id = `kanji:${target}`;
  const linked = graph.links.filter((l) => l.source === id || l.target === id).length;
  // Strictly fewer, so "is there more to reveal?" comes out right as well.
  return linked + maxWords < STARTER_WORDS_PER_KANJI;
}

/** Splits `ops` into those the slice can show now and those that have to wait. */
export function starterOps(root, ops, { maxWords, isJlptAllowed, filtered }) {
  const ready = [];
  const waiting = [];
  for (const op of ops) {
    const graph = replayGraph(STARTER, root, ready, { maxWords, isJlptAllowed });
    const size = op.startsWith("k:") ? parseOpArg(op.slice(2)).size : undefined;
    const batch = size === undefined ? maxWords : size === "all" ? Infinity : Number(size);
    (starterCanExpand(graph, op, { maxWords: batch, filtered }) ? ready : waiting).push(op);
  }
  return { ready, waiting };
}
