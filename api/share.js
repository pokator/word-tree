// Link previews for shared graphs. Two things, routed here by vercel.json:
//   kind=page   /explore/<root>?... as a preview crawler sees it (people get
//               the app): index.html's head, naming the shared word
//   kind=image  /og/<root>.png?...: the card with that word and its graph
// Both are cached at Vercel's edge until the next deploy. Anything that isn't
// a graph of something Moto knows gets the home page's preview instead.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import { restoreMeaning } from "../src/data/datasetFormat.js";
import dataPins from "../src/data/dataPins.json" with { type: "json" };
import { buildIndexes } from "../src/data/deriveIndexes.js";
import { createSemanticStore } from "../src/data/semantic.js";
import { opsNeedFrequency, semanticOpWords } from "../src/graph/exploreState.js";
import { SITE } from "../src/seo/render.js";
import { renderShareCard } from "../src/seo/shareCard.js";
import { describeRoot, parseShare, renderSharePage, shareSteps, shareTags } from "../src/seo/shareLink.js";
import { decodeKey, loadSeoData } from "./seo.js";

const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const readGzJson = (path) => JSON.parse(gunzipSync(readFileSync(path)).toString("utf8"));

const INDEX_HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const LOGO = readFileSync(new URL("../public/moto_logo_light.svg", import.meta.url), "utf8");
const FONTS = [
  file("./_lib/fonts/ShipporiMincho-Medium.ttf"),
  file("./_lib/fonts/NotoSansJP-SemiBold.ttf"),
  file("./_lib/fonts/InstrumentSans-Regular.ttf"),
  file("./_lib/fonts/InstrumentSans-SemiBold.ttf"),
];

const CACHE = "public, max-age=3600, s-maxage=31536000, stale-while-revalidate=604800";
const CACHE_SHORT = "public, max-age=300, s-maxage=3600";

// The explorer's whole dictionary: over a second to load, so only for graphs
// and for words the page data doesn't have.
let dataset;
function loadDataset() {
  if (!dataset) {
    const KANJI = readGzJson(file("../public/data/kanji.gzjson"));
    const words = readGzJson(file("../public/data/words.gzjson"));
    words.forEach(restoreMeaning);
    dataset = { KANJI, ...buildIndexes(words) };
  }
  return dataset;
}

// Meaning mode's data is another 7MB, of which a graph needs a few KB, so it's
// fetched from where the app gets it rather than deployed with the function.
const semantic = createSemanticStore({
  bases: [`https://cdn.jsdelivr.net/gh/pokator/word-tree@${dataPins.meaning}/public/`, `${SITE}/`],
});

const glossOf = (senses) => (senses ?? []).flatMap((s) => s.g ?? s.gloss).slice(0, 3).join("; ");
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

function about(root) {
  const seo = loadSeoData();
  const known = describeRoot(root, {
    wordOf: (w) => {
      const entry = own(seo.words, w);
      return entry && { reading: entry.r, gloss: glossOf(entry.s) };
    },
    kanjiOf: (c) => (own(seo.kanji, c) ?? own(seo.extraKanji, c))?.m,
  });
  if (known?.gloss) return known;
  const { KANJI, WORDS_BY_TEXT } = loadDataset();
  return describeRoot(root, {
    wordOf: (w) => {
      const entry = own(WORDS_BY_TEXT, w);
      return entry && { reading: entry.reading ?? "", gloss: glossOf(entry.senses) || (entry.meaning ?? "") };
    },
    kanjiOf: (c) => own(KANJI, c)?.meaning,
  });
}

function send(res, status, headers, body) {
  res.statusCode = status;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(body);
}
const sendPage = (res, tags, cache) =>
  send(res, 200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cache }, renderSharePage(INDEX_HTML, tags));
const sendHomeImage = (res, cache) => send(res, 302, { Location: "/og-image.png?v=2", "Cache-Control": cache });

async function sendImage(res, state, root) {
  let cache = CACHE;
  if (opsNeedFrequency(state.ops)) {
    // Without it those branches are left out, which is worth retrying soon.
    await semantic.load(semanticOpWords(state.ops)).catch(() => (cache = CACHE_SHORT));
  }
  const svg = renderShareCard({ about: root, steps: shareSteps(loadDataset(), state, semantic), mode: state.mode, logo: LOGO });
  const png = new Resvg(svg, {
    font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "Noto Sans JP" },
  })
    .render()
    .asPng();
  send(res, 200, { "Content-Type": "image/png", "Cache-Control": cache }, png);
}

export default async function handler(req, res) {
  const url = new URL(req.url, "http://localhost");
  const image = url.searchParams.get("kind") === "image";
  try {
    const state = parseShare(decodeKey(url.searchParams.get("key")), url.search);
    const root = state && about(state.root);
    if (!root) return image ? sendHomeImage(res, CACHE_SHORT) : sendPage(res, null, CACHE_SHORT);
    if (image) await sendImage(res, state, root);
    else sendPage(res, shareTags(state, root), CACHE);
  } catch (err) {
    console.error("share preview failed", err);
    if (image) sendHomeImage(res, "no-store");
    else sendPage(res, null, "no-store");
  }
}
