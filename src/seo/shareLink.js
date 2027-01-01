// What a shared /explore/ link says about itself before anyone opens it: the
// title, description and image in its link preview. Served only to the
// crawlers that draw previews (vercel.json picks them out by user agent);
// people get the app from index.html as always. api/share.js does the I/O.

import { expandOp, exploreUrl, parseExploreUrl, parseOpArg, replayGraph } from "../graph/exploreState.js";
import { containsJapanese, extractKanjiComponents } from "../graph/kanji.js";
import { SITE, clip, esc } from "./render.js";

// Bump when the card's design changes: platforms keep an image by its URL.
const CARD_VERSION = 1;

// Anything longer isn't a word; it would be someone's sentence on our card.
const MAX_ROOT = 24;

/** The graph a link describes, or null if it isn't one. `key` is the decoded
 * path segment after /explore/. */
export function parseShare(key, search) {
  // encodeURIComponent throws on half a surrogate pair.
  if (!key || !key.isWellFormed() || Array.from(key).length > MAX_ROOT) return null;
  return parseExploreUrl(`/explore/${encodeURIComponent(key)}`, search);
}

/**
 * What to call the link's root, or null when Moto knows nothing about it.
 * `wordOf(word)` gives { reading, gloss } and `kanjiOf(char)` its meaning,
 * each undefined if unknown.
 */
export function describeRoot(root, { wordOf, kanjiOf }) {
  const kanji = extractKanjiComponents(root)
    .map((char) => ({ char, meaning: kanjiOf(char) }))
    .filter((k) => k.meaning);
  // A lone kanji is shared as a kanji, even where it's also a word.
  if (Array.from(root).length === 1 && kanji.length) {
    return { root, type: "kanji", reading: "", gloss: kanji[0].meaning.toLowerCase().replace(/;\s*/g, ", "), kanji };
  }
  const word = wordOf(root);
  if (word) return { root, type: "word", reading: word.reading === root ? "" : word.reading, gloss: word.gloss, kanji };
  // The explorer opens words that aren't in the dictionary from their kanji
  // alone. Anything with other characters in it is treated as a bad link.
  const japanese = Array.from(root).every(containsJapanese);
  return japanese && kanji.length ? { root, type: "word", reading: "", gloss: "", kanji } : null;
}

/** The link without what the preview doesn't show, so that every way of
 * sharing one graph shares one cached page and image. */
function canonicalUrl(state) {
  return exploreUrl({ ...state, sel: null, maxWords: state.maxWords ?? undefined });
}

export function shareTags(state, about) {
  const { root, type, reading, gloss, kanji } = about;
  const path = canonicalUrl(state);
  const query = path.split("?")[1];
  const name = type === "kanji" ? `${root} kanji` : reading ? `${root} (${reading})` : root;
  const built = kanji.map((k) => `${k.char} (${k.meaning.split(";")[0].trim().toLowerCase()})`).join(" + ");

  let description;
  if (state.mode === "meaning") description = `Explore ${root} and the words closest to it in meaning, as a graph.`;
  else if (type === "kanji") description = `Explore ${root} as a graph: the words built from it, and the kanji they lead to.`;
  else if (kanji.length > 3) description = `Explore ${root} as a graph: its ${kanji.length} kanji, and the words that share them.`;
  else if (built) description = `Explore ${root} as a graph: ${built}, and the words that share ${kanji.length > 1 ? "them" : "it"}.`;
  else description = `Explore ${root} on Moto, the Japanese dictionary you browse as a graph.`;

  return {
    title: `${name}${gloss ? `: ${clip(gloss, 50)}` : ""} | Moto`,
    description: clip(description, 125),
    url: SITE + path,
    image: `${SITE}/og/${encodeURIComponent(root)}.png?${query ? `${query}&` : ""}v=${CARD_VERSION}`,
    imageAlt: `Moto's word graph around ${root}${gloss ? ` (${clip(gloss, 50)})` : ""}.`,
  };
}

/** index.html for a preview crawler: its own head, with `tags` in place of the
 * home page's (null keeps those), and no scripts. */
export function renderSharePage(indexHtml, tags) {
  const set = (html, pattern, value) => html.replace(pattern, (_, before, after) => before + esc(value) + after);
  let html = indexHtml.replace(/<script\b[\s\S]*?<\/script>\s*/g, "");
  if (tags) {
    const metas = {
      description: tags.description,
      "og:url": tags.url,
      "og:title": tags.title,
      "og:description": tags.description,
      "og:image": tags.image,
      "og:image:alt": tags.imageAlt,
      "twitter:title": tags.title,
      "twitter:description": tags.description,
      "twitter:image": tags.image,
      "twitter:image:alt": tags.imageAlt,
    };
    html = set(html, /(<title>)[^<]*(<\/title>)/, tags.title);
    html = set(html, /(<link rel="canonical" href=")[^"]*(")/, tags.url);
    for (const [key, value] of Object.entries(metas)) {
      html = set(html, new RegExp(`(<meta\\s+(?:name|property)="${key}"\\s+content=")[^"]*(")`), value);
    }
  }
  const heading = tags ? `<h1>${esc(tags.title)}</h1><p>${esc(tags.description)}</p>` : "<h1>Moto (元)</h1>";
  return html.replace(/<body>[\s\S]*<\/body>/, () => `<body>${heading}<p><a href="/">Open Moto</a></p></body>`);
}

// Past this many nodes the labels are too small to read on a card, and the
// layout takes longer than a crawler waits.
const MAX_NODES = 40;
const MAX_BATCH = 12;

/** The graph's successive states for the card's layout, stopping at the last
 * one that fits. */
export function shareSteps(dataset, state, semantic) {
  const maxWords = Math.min(state.maxWords ?? Infinity, MAX_BATCH);
  const at = (ops) =>
    replayGraph(dataset, state.root, ops, {
      maxWords: state.maxWords ? maxWords : undefined,
      semantic,
      start: state.start,
    });
  const steps = [at([])];
  const ops = [];
  for (const op of state.ops) {
    ops.push(capBatch(op));
    const next = at(ops);
    if (next.nodes.size > MAX_NODES) break;
    steps.push(next);
  }
  return steps;
}

function capBatch(op) {
  const kind = op.slice(0, 2);
  if (kind !== "k:" && kind !== "s:") return op;
  const { target, size, commonness } = parseOpArg(op.slice(2));
  if (size === undefined || Number(size) <= MAX_BATCH) return op;
  const id = kind === "k:" ? `kanji:${target}` : `word:${target}`;
  return expandOp(id, MAX_BATCH, { mode: kind === "s:" ? "meaning" : "kanji", commonness });
}
