import { extractKanjiComponents } from "../graph/kanji.js";
import { DEFAULT_RANK } from "../graph/buildGraph.js";

export const STARTER_ROOT = "日本語";
// Words kept per kanji of the root, most common first: two default-sized
// expansions of each, with one to spare (see starterCanExpand).
export const STARTER_WORDS_PER_KANJI = 18;

/**
 * Picks the starter slice out of the full (shipped) dictionary: the root, the
 * first words each of its kanji expands into, and every kanji those words are
 * built from. Words keep the dictionary's order, which breaks ties in rank, so
 * an expansion picks the same words from the slice as from the whole.
 */
export function buildStarter(words, kanji) {
  const rootKanji = extractKanjiComponents(STARTER_ROOT);
  const keep = new Set([STARTER_ROOT]);
  for (const char of rootKanji) {
    words
      .filter((w) => w.word.includes(char))
      .sort((a, b) => (a.rank ?? DEFAULT_RANK) - (b.rank ?? DEFAULT_RANK))
      .slice(0, STARTER_WORDS_PER_KANJI)
      .forEach((w) => keep.add(w.word));
  }
  const kept = words.filter((w) => keep.has(w.word));
  const chars = new Set(kept.flatMap((w) => extractKanjiComponents(w.word)));
  return {
    words: kept,
    kanji: Object.fromEntries([...chars].filter((c) => kanji[c]).map((c) => [c, kanji[c]])),
  };
}
