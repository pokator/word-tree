import { extractKanjiComponents } from "../graph/kanji.js";
import { DEFAULT_RANK } from "../graph/buildGraph.js";
import { SHARDS, shardOf } from "./semantic.js";

export const STARTER_ROOT = "日本語";
// Words kept per kanji, most common first: two default-sized expansions, with
// one to spare (see starterCanExpand).
export const STARTER_WORDS_PER_KANJI = 18;

// Slices of the dictionary small enough to fetch ahead of it, one file per
// shard of kanji: public/data/starter/NNNN.gzjson.
// Sharded the same way as the meaning data.
export const starterShardOf = (char) => shardOf(char);
export const starterShardFile = (n) => `data/starter/${String(n).padStart(4, "0")}.gzjson`;

/**
 * Returns slice(chars, withCommon), which picks out of the full (shipped) dictionary what
 * it takes to draw and expand those kanji:
 *   tops   kanji -> positions in the dictionary of its first words
 *   words  position -> entry, for those words; withCommon adds every other common word
 *          whose first kanji is one of these, so a link to it has its entry
 *   kanji  entries for these kanji and every kanji in those words
 * Positions let slices be merged back into dictionary order, which breaks ties
 * in rank, so an expansion picks the same words as it would from the whole.
 */
function starterSlicer(words, kanji) {
  const containing = new Map();
  const starting = new Map();
  const push = (map, key, i) => (map.has(key) ? map.get(key).push(i) : map.set(key, [i]));
  const components = words.map((w) => extractKanjiComponents(w.word));
  components.forEach((chars, i) => {
    for (const c of chars) push(containing, c, i);
    if (chars.length && words[i].rank != null) push(starting, chars[0], i);
  });
  const rank = (i) => words[i].rank ?? DEFAULT_RANK;

  function slice(chars, withCommon) {
    const out = { tops: {}, words: {}, kanji: {} };
    const add = (i) => {
      out.words[i] = words[i];
      for (const c of components[i]) if (kanji[c]) out.kanji[c] = kanji[c];
    };
    for (const c of chars) {
      if (kanji[c]) out.kanji[c] = kanji[c];
      out.tops[c] = [...(containing.get(c) ?? [])].sort((a, b) => rank(a) - rank(b)).slice(0, STARTER_WORDS_PER_KANJI);
      out.tops[c].forEach(add);
      if (withCommon) (starting.get(c) ?? []).forEach(add);
    }
    return out;
  }
  return { slice, chars: [...new Set([...Object.keys(kanji), ...containing.keys()])] };
}

/** Every slice the app ships: the home page's, and one per shard. */
export function buildStarters(words, kanji) {
  const { slice, chars } = starterSlicer(words, kanji);
  const shards = Array.from({ length: SHARDS }, () => []);
  for (const c of chars) shards[starterShardOf(c)].push(c);
  return { home: slice(extractKanjiComponents(STARTER_ROOT), false), shards: shards.map((cs) => slice(cs, true)) };
}
