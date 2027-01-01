// Server-rendered, crawlable pages for search: /kanji/<k>, /word/<w>,
// /kanji (index), /kanji/n5 to /kanji/n1 (JLPT levels) and /sitemap.xml. Pure functions of the data built by
// scripts/generate-seo-data.mjs, so they're unit-testable and api/seo.js
// is a thin wrapper. Plain HTML + one inline stylesheet; the only JavaScript
// is analytics. Every page links into the interactive graph at /explore/.
//
// Colors and type follow DESIGN.md (ink & paper light, ink-at-night dark).

import { extractKanjiComponents } from "../graph/kanji.js";
import { graphPreviewCss, renderGraphPreview } from "./graphPreview.js";

export const SITE = "https://moto.souravbanerjee.com";
export const AUTHOR_URL = "https://www.souravbanerjee.com";

// The same Person entity souravbanerjee.com and Gakuji publish, so search
// engines tie the three sites to one creator.
const AUTHOR = { "@type": "Person", "@id": `${AUTHOR_URL}/#person`, name: "Sourav Banerjee", url: AUTHOR_URL };
const WEBSITE = {
  "@type": "WebSite",
  "@id": `${SITE}/#website`,
  url: `${SITE}/`,
  name: "Moto",
  alternateName: ["元", "Moto (元)"],
  publisher: AUTHOR,
  inLanguage: ["en", "ja"],
};

const ON = "o";
const KUN = "k";

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const kanjiPath = (c) => `/kanji/${encodeURIComponent(c)}`;
const wordPath = (w) => `/word/${encodeURIComponent(w)}`;
const levelPath = (n) => `/kanji/n${n}`;
const explorePath = (root, expand = []) =>
  `/explore/${encodeURIComponent(root)}${expand.length ? `?expand=${expand.map(encodeURIComponent).join(",")}` : ""}`;

/** On'yomi are written in katakana by convention; the dataset stores hiragana. */
export function toKatakana(s) {
  return s.replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}
/** Kun'yomi carry a "." between stem and okurigana: い.きる -> い(きる). */
const kunDisplay = (r) => (r.includes(".") ? r.replace(".", "(") + ")" : r);

const gradeLabel = (g) => (g <= 6 ? `grade ${g}` : "secondary school");
const count = (n) => n.toLocaleString("en-US");

export function clip(s, max) {
  return s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\s,;]+\S*$/, "")}…`;
}

// ---------------------------------------------------------------- layout

const STYLE = `
:root{--bg:#e7e2d1;--surface:#ded8c4;--border:#c9c2ac;--text:#4a4438;--text-h:#1c1a14;--accent:#c33a2e;--node-kanji:#8a8371;--node-word:#56697c;--kanji-path-1:#3a7ca5;--kanji-path-2:#a8681f;--kanji-path-3:#7a5cc9;--kanji-path-4:#2b7a52;--select-glow-opacity:.3;--select-glow-blur:15px;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0b0c10;--surface:#16181f;--border:#2a2d38;--text:#a9afc0;--text-h:#f5f6fa;--accent:#ff6a4d;--node-kanji:#a89a7e;--node-word:#6b7182;--kanji-path-1:#5fa3d1;--kanji-path-2:#e0a563;--kanji-path-3:#a68af0;--kanji-path-4:#5fc08a;--select-glow-opacity:.22;--select-glow-blur:8px;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 "Instrument Sans",system-ui,sans-serif}
a{color:inherit}
h1,h2{font-family:"Shippori Mincho",serif;font-weight:500;color:var(--text-h);margin:0}
h2{font-size:24px;letter-spacing:-.24px;margin:40px 0 16px}
[lang=ja]{font-family:"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic",system-ui,sans-serif}
.top{display:flex;align-items:center;gap:16px;padding:16px;border-bottom:1px solid var(--border)}
.top__brand{display:flex;align-items:center;gap:10px;text-decoration:none;font-family:"Shippori Mincho",serif;font-size:22px;color:var(--text-h)}
.top__brand img{width:32px;height:32px}
.top nav{margin-left:auto;display:flex;gap:16px;align-items:center;font-size:15px}
.top nav a{text-decoration:none}
.btn{display:inline-block;background:var(--accent);color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:6px}
.btn--small{padding:8px 14px;font-size:14px}
main{max-width:960px;margin:0 auto;padding:24px 16px 64px}
.crumbs{font-size:14px;margin-bottom:16px}
.crumbs a{text-decoration:none;border-bottom:1px solid var(--border)}
.hero{display:grid;grid-template-columns:auto 1fr;gap:24px 32px;align-items:center}
.hero__glyph{font-family:"Shippori Mincho",serif;font-size:128px;line-height:1;color:var(--text-h)}
.hero h1{font-size:36px;line-height:1.2;letter-spacing:-.6px}
.hero h1 small{display:block;font-family:"Instrument Sans",sans-serif;font-size:16px;letter-spacing:0;color:var(--text);margin-top:6px}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:16px 0 20px}
.facts dt{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;padding-top:3px}
.facts dd{margin:0;color:var(--text-h)}
.badge{display:inline-block;text-decoration:none;border:1px solid var(--border);border-radius:9999px;padding:1px 10px;font-size:13px;margin-right:6px}
.preview{margin:32px 0 0;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:repeating-linear-gradient(0deg,transparent,transparent 39px,var(--border) 40px) var(--bg)}
.preview figcaption{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 16px;border-top:1px solid var(--border);font-size:14px;flex-wrap:wrap;background:var(--surface)}
.words{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px}
.words li{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:10px 14px}
.words .w{font-size:20px;color:var(--text-h);text-decoration:none}
.words a.w{border-bottom:1px solid var(--border)}
.words .r{margin-left:8px;font-size:14px}
.words .g{display:block;font-size:14px;margin-top:2px}
.note{font-size:14px;margin:12px 0 0}
.chips{display:flex;flex-wrap:wrap;gap:8px;list-style:none;padding:0;margin:0}
.chips a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:44px;padding:0 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface);text-decoration:none;font-size:22px;color:var(--text-h)}
.chips a[aria-current]{border-color:var(--accent);color:var(--accent)}
.chips--levels a{font-size:16px;padding:0 14px}
.kcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;list-style:none;padding:0;margin:0}
.kcards a,.kcards div{display:block;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:12px 14px;text-decoration:none}
.kcards .c{font-family:"Shippori Mincho",serif;font-size:40px;line-height:1.1;color:var(--text-h)}
.kcards .m{display:block;font-size:14px}
.senses{margin:16px 0 0;padding-left:22px}
.senses li{margin-bottom:8px;color:var(--text-h)}
.senses .p{display:block;font-size:13px;color:var(--text)}
.cta{margin-top:40px;padding:24px;border:1px solid var(--border);border-radius:8px;background:var(--surface);display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.cta p{margin:0;color:var(--text-h)}
footer{max-width:960px;margin:0 auto;padding:24px 16px 48px;font-size:13px;border-top:1px solid var(--border)}
@media (max-width:640px){.hero{grid-template-columns:1fr}.hero__glyph{font-size:96px}.hero h1{font-size:28px}.top nav a.hide-sm{display:none}}
`.trim();

// Umami's "explore-click": which page and which link sent someone into the
// explorer. Mark such a link with data-explore="<which link>". Not Umami's own
// data-umami-event attributes, which hold the click until the event request
// finishes; its requests are keepalive, so they outlive the page anyway. As in
// src/lib/events.js, a missing or failing tracker must never matter.
const EXPLORE_CLICKS = `
document.addEventListener("click",function(e){
var a=e.target.closest("a[data-explore]");
if(a)try{window.umami.track("explore-click",{page:document.body.dataset.page,link:a.dataset.explore})}catch(_){}
});
`.trim();

/** [name, path] pairs -> a schema.org BreadcrumbList. */
const breadcrumbList = (crumbs) => ({
  "@type": "BreadcrumbList",
  itemListElement: crumbs.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + path })),
});

/** `kind` names the page type in analytics: kanji, word, index, jlpt or not-found. */
function page({ kind, title, description, path, body, jsonLd, crumbs, noindex = false }) {
  const url = SITE + path;
  const graph =
    !noindex && jsonLd
      ? { "@context": "https://schema.org", "@graph": [WEBSITE, jsonLd, ...(crumbs ? [breadcrumbList(crumbs)] : [])] }
      : null;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(url)}">`}
<meta name="theme-color" content="#e7e2d1" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0b0c10" media="(prefers-color-scheme: dark)">
<link rel="icon" type="image/svg+xml" href="/moto_logo_light.svg">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Moto (元)">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${SITE}/og-image.png?v=2">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;600&family=Shippori+Mincho:wght@500&display=swap" rel="stylesheet">
${graph ? `<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, "\\u003c")}</script>` : ""}
<script defer src="/m/s.js" data-website-id="60fcf70a-8ca9-4bbf-80c4-7c25e47668b5" data-host-url="/m" data-domains="moto.souravbanerjee.com"></script>
<style>${STYLE}
${graphPreviewCss()}</style>
<script>${EXPLORE_CLICKS}</script>
</head>
<body data-page="${kind}">
<header class="top">
<a class="top__brand" href="/" data-explore="logo"><img src="/moto_logo_light.svg" alt="" width="32" height="32">Moto <span lang="ja">元</span></a>
<nav><a href="/kanji" class="hide-sm">Kanji</a><a class="btn btn--small" href="/" data-explore="header">Open the explorer</a></nav>
</header>
<main>
${body}
</main>
<footer>
<p>Moto is a free Japanese dictionary you explore as a graph: every word opens into its kanji, and every kanji into the words that share it.</p>
<p>Dictionary data from <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project">JMdict</a> and <a href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project">KANJIDIC2</a> by the <a href="https://www.edrdg.org/">Electronic Dictionary Research and Development Group</a>, used under <a href="https://www.edrdg.org/edrdg/licence.html">CC BY-SA 4.0</a>.</p>
<p>Made by <a href="${AUTHOR_URL}">Sourav Banerjee</a>.</p>
</footer>
</body>
</html>`;
}

// ----------------------------------------------------------- graph preview

/** The explorer's own graph for `root` with `kanji` expanded (graphPreview.js),
 * each node linking to its page. */
function preview(data, root, kanji) {
  return renderGraphPreview(data, {
    root,
    kanji,
    hrefFor: (node) => {
      if (node.type === "kanji") return data.kanji[node.char] ? kanjiPath(node.char) : null;
      return node.word !== root && data.words[node.word] ? wordPath(node.word) : null;
    },
  });
}

// -------------------------------------------------------------- kanji page

function wordItem([word, reading, gloss, , hasPage]) {
  const w = hasPage
    ? `<a class="w" href="${wordPath(word)}" lang="ja">${esc(word)}</a>`
    : `<span class="w" lang="ja">${esc(word)}</span>`;
  return `<li>${w}<span class="r" lang="ja">${esc(reading)}</span><span class="g">${esc(gloss)}</span></li>`;
}

export function renderKanjiPage(data, char) {
  const k = data.kanji[char];
  if (!k) return null;
  const on = k.on.map((r) => toKatakana(r.replace(/^-|-$/g, "")));
  const kun = k.kun.map(kunDisplay);
  const byType = { [ON]: [], [KUN]: [], u: [] };
  for (const w of k.words) (byType[w[3]] ?? byType.u).push(w);
  const explore = explorePath(char, [`k:${char}`]);

  const title = `${char} kanji: meaning, readings & ${count(k.total)} words | Moto`;
  const readingsText = [
    on.length ? `On'yomi: ${on.slice(0, 3).join(", ")}.` : "",
    kun.length ? `Kun'yomi: ${kun.slice(0, 3).join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const description = clip(
    `${char} means ${k.m.toLowerCase().replace(/;/g, ",")}. ${readingsText} ${k.jlpt ? `JLPT N${k.jlpt}, ` : ""}jōyō ${gradeLabel(k.grade)}. See the words built from ${char}, grouped by reading.`,
    160
  );

  const graph = preview(data, char, [char]);

  const section = (heading, list) =>
    list.length ? `<h2>${heading}</h2><ul class="words">${list.map(wordItem).join("")}</ul>` : "";

  const related = k.related
    .filter((c) => data.kanji[c])
    .map((c) => `<li><a href="${kanjiPath(c)}" lang="ja" title="${esc(data.kanji[c].m)}">${esc(c)}</a></li>`)
    .join("");

  const body = `
<nav class="crumbs"><a href="/kanji">Kanji</a> › ${k.grade <= 6 ? `Grade ${k.grade}` : "Secondary school"}</nav>
<section class="hero">
<div class="hero__glyph" lang="ja" aria-hidden="true">${esc(char)}</div>
<div>
<h1><span lang="ja">${esc(char)}</span>: ${esc(k.m)}<small>Kanji meaning, readings, and the words that use it</small></h1>
<dl class="facts">
${on.length ? `<dt>On'yomi</dt><dd lang="ja">${esc(on.join("、"))}</dd>` : ""}
${kun.length ? `<dt>Kun'yomi</dt><dd lang="ja">${esc(kun.join("、"))}</dd>` : ""}
<dt>Level</dt><dd>${k.jlpt ? `<a class="badge" href="${levelPath(k.jlpt)}">JLPT N${k.jlpt}</a>` : ""}<span class="badge">Jōyō, ${gradeLabel(k.grade)}</span></dd>
<dt>Words</dt><dd>${count(k.total)} in the dictionary</dd>
</dl>
<a class="btn" href="${explore}" data-explore="hero">Explore ${esc(char)} in the word graph →</a>
</div>
</section>
<figure class="preview">
${graph}
<figcaption><span>The most common words built from <span lang="ja">${esc(char)}</span>. In Moto, tap any of them to keep branching out.</span><a href="${explore}" data-explore="preview">Open this graph</a></figcaption>
</figure>
${section(`Words that use the on'yomi${on.length ? ` <span lang="ja">(${esc(on.join("・"))})</span>` : ""}`, byType[ON])}
${section("Words that use a kun'yomi", byType[KUN])}
${section("Other readings", byType.u)}
${k.total > k.words.length ? `<p class="note">Showing the ${k.words.length} most common of ${count(k.total)} words. <a href="${explore}" data-explore="all-words">See them all in the graph.</a></p>` : ""}
${related ? `<h2>Kanji that often appear with <span lang="ja">${esc(char)}</span></h2><ul class="chips">${related}</ul>` : ""}
<section class="cta"><p>Every word here opens into its own kanji. Follow the branches in Moto.</p><a class="btn" href="${explore}" data-explore="footer">Explore ${esc(char)} →</a></section>`;

  return page({
    kind: "kanji",
    title,
    description,
    path: kanjiPath(char),
    body,
    crumbs: [["Kanji", "/kanji"], [char, kanjiPath(char)]],
    jsonLd: {
      "@type": "DefinedTerm",
      name: char,
      description: k.m,
      inDefinedTermSet: { "@type": "DefinedTermSet", name: "Jōyō kanji", url: `${SITE}/kanji` },
      url: SITE + kanjiPath(char),
    },
  });
}

// --------------------------------------------------------------- word page

const TYPE_LABEL = { o: "on'yomi", k: "kun'yomi", u: "reading" };

export function renderWordPage(data, word) {
  const w = data.words[word];
  if (!w) return null;
  const known = (c) => data.kanji[c] ?? data.extraKanji[c];
  // w.t has one reading-type letter per *unique* kanji, in first-appearance
  // order -- the generator's extractKanjiComponents, used again here.
  const comps = extractKanjiComponents(word);
  const typeOf = Object.fromEntries(comps.map((c, i) => [c, w.t[i] ?? "u"]));
  const chars = [...new Set(comps)].filter(known);
  const gloss = w.s.flatMap((s) => s.g).slice(0, 3).join("; ");

  // Other common words sharing each kanji, for the preview and the list.
  const siblings = Object.fromEntries(
    chars.map((c) => [c, (data.kanji[c]?.words ?? []).filter((x) => x[0] !== word).slice(0, 8)])
  );
  const related = [];
  const seen = new Set([word]);
  for (const c of chars) {
    for (const x of siblings[c]) {
      if (seen.has(x[0])) continue;
      seen.add(x[0]);
      related.push(x);
    }
  }

  const expand = chars.filter((c) => data.kanji[c]).map((c) => `k:${c}`);
  const explore = explorePath(word, expand);
  const built = chars.map((c) => `${c} (${(known(c).m.split(";")[0] || "").trim().toLowerCase()})`).join(" + ");
  const title = `${word} (${w.r}) meaning: ${clip(gloss, 50)} | Moto`;
  const description = clip(
    `${word} (${w.r}): ${gloss}.${built ? ` Built from ${built}.` : ""}${related.length ? ` Related words: ${related.slice(0, 3).map((x) => x[0]).join(", ")}.` : ""}`,
    160
  );

  const graph = chars.length ? preview(data, word, chars.filter((c) => data.kanji[c])) : "";

  const kcards = chars
    .map((c) => {
      const k = known(c);
      const inner = `<span class="c" lang="ja">${esc(c)}</span><span class="m">${esc(k.m)}</span><span class="m">Read with its ${TYPE_LABEL[typeOf[c]] ?? "reading"} here${k.jlpt ? ` · JLPT N${k.jlpt}` : ""}</span>`;
      return `<li>${data.kanji[c] ? `<a href="${kanjiPath(c)}">${inner}</a>` : `<div>${inner}</div>`}</li>`;
    })
    .join("");

  const senses = w.s
    .map((s) => `<li>${esc(s.g.join("; "))}${s.p.length ? `<span class="p">${esc(s.p.join(", "))}</span>` : ""}</li>`)
    .join("");

  const first = chars.find((c) => data.kanji[c]);
  const body = `
<nav class="crumbs"><a href="/kanji">Kanji</a>${first ? ` › <a href="${kanjiPath(first)}" lang="ja">${esc(first)}</a>` : ""} › <span lang="ja">${esc(word)}</span></nav>
<section class="hero">
<div class="hero__glyph" lang="ja" aria-hidden="true" style="font-size:${word.length > 3 ? 56 : word.length > 2 ? 80 : 104}px">${esc(word)}</div>
<div>
<h1><span lang="ja">${esc(word)}</span> <span lang="ja">(${esc(w.r)})</span><small>${esc(gloss)}</small></h1>
<ol class="senses">${senses}</ol>
<p><a class="btn" href="${explore}" data-explore="hero">Explore ${esc(word)} in the word graph →</a></p>
</div>
</section>
${chars.length ? `<figure class="preview">
${graph}
<figcaption><span><span lang="ja">${esc(word)}</span>, its kanji, and other words that share them.</span><a href="${explore}" data-explore="preview">Open this graph</a></figcaption>
</figure>` : ""}
${kcards ? `<h2>Kanji in <span lang="ja">${esc(word)}</span></h2><ul class="kcards">${kcards}</ul>` : ""}
${related.length ? `<h2>Words that share its kanji</h2><ul class="words">${related.slice(0, 18).map(wordItem).join("")}</ul>` : ""}
<section class="cta"><p>See how <span lang="ja">${esc(word)}</span> connects to the rest of Japanese.</p><a class="btn" href="${explore}" data-explore="footer">Explore ${esc(word)} →</a></section>`;

  return page({
    kind: "word",
    title,
    description,
    path: wordPath(word),
    body,
    crumbs: [["Kanji", "/kanji"], ...(first ? [[first, kanjiPath(first)]] : []), [word, wordPath(word)]],
    jsonLd: {
      "@type": "DefinedTerm",
      name: word,
      alternateName: w.r,
      description: gloss,
      url: SITE + wordPath(word),
    },
  });
}

// ------------------------------------------------------------- JLPT levels

const LEVELS = [5, 4, 3, 2, 1]; // easiest first
const WORDS_PER_LEVEL = 200;

const kanjiChips = (data, chars) =>
  `<ul class="chips">${chars
    .map((c) => `<li><a href="${kanjiPath(c)}" lang="ja" title="${esc(data.kanji[c].m)}">${esc(c)}</a></li>`)
    .join("")}</ul>`;

/** Links to the five level pages, `current` marked. */
const levelNav = (current) =>
  `<ul class="chips chips--levels">${LEVELS.map(
    (n) => `<li><a href="${levelPath(n)}"${n === current ? ' aria-current="page"' : ""}>N${n}</a></li>`
  ).join("")}</ul>`;

/**
 * The common words a JLPT level unlocks: all their kanji are at this level or
 * an easier one, and at least one is new at this level. So each word belongs
 * to exactly one level, or to none if any of its kanji has no level.
 * Most common first; within a commonness band, numbers last, then shortest.
 */
export function wordsUnlockedAt(data, level) {
  const levelOf = (c) => (data.kanji[c] ?? data.extraKanji[c])?.jlpt ?? 0;
  const isNumber = (w) => (data.words[w].s[0]?.p.includes("numeric") ? 1 : 0);
  return Object.keys(data.words)
    .filter((w) => Math.min(...extractKanjiComponents(w).map(levelOf)) === level)
    .sort((a, b) => data.words[a].rank - data.words[b].rank || isNumber(a) - isNumber(b) || a.length - b.length);
}

/** `key` is "n5" to "n1", any case; null for anything else. */
export function renderLevelPage(data, key) {
  const level = Number(/^n([1-5])$/i.exec(key)?.[1]);
  if (!level) return null;
  const jlpt = `JLPT N${level}`;
  const joyo = data.joyo.filter((c) => data.kanji[c].jlpt === level);
  // No page of their own, so these open in the explorer.
  const others = Object.keys(data.extraKanji).filter((c) => data.extraKanji[c].jlpt === level);
  const total = count(joyo.length + others.length);
  const words = wordsUnlockedAt(data, level);
  const shown = words.slice(0, WORDS_PER_LEVEL);
  const range = level === 5 ? "N5" : `N5 to N${level}`;
  const more = level === 5 ? "" : "more ";

  const body = `
<nav class="crumbs"><a href="/kanji">Kanji</a> › ${jlpt}</nav>
<h1 style="font-size:40px;letter-spacing:-1px">${jlpt} kanji</h1>
<p>${total} kanji. They unlock <a href="#words">${count(words.length)} ${more}common words</a>.</p>
${levelNav(level)}
<h2>Kanji</h2>
${kanjiChips(data, joyo)}
${others.length ? `<h2>Beyond the jōyō list</h2><ul class="chips">${others
    .map((c) => `<li><a href="${explorePath(c, [`k:${c}`])}" data-explore="kanji" lang="ja" title="${esc(data.extraKanji[c].m)}">${esc(c)}</a></li>`)
    .join("")}</ul>` : ""}
<h2 id="words">Words they unlock</h2>
<p>Written with only ${range} kanji. Most common first.</p>
<ul class="words">${shown
    .map((w) => wordItem([w, data.words[w].r, data.words[w].s[0].g.slice(0, 2).join("; "), "", 1]))
    .join("")}</ul>
<p class="note">The ${shown.length} most common of ${count(words.length)}. Open a kanji for more.</p>
<p class="note">The JLPT has no official kanji list. This is a commonly used one.</p>
<section class="cta"><p>See how these words connect.</p><a class="btn" href="/" data-explore="footer">Open the explorer →</a></section>`;

  return page({
    kind: "jlpt",
    title: `${jlpt} kanji list: ${total} kanji & the words they unlock | Moto`,
    description: `All ${total} ${jlpt} kanji, and ${count(words.length)} ${more}common words written with only ${range} kanji, with readings and meanings.`,
    path: levelPath(level),
    body,
    crumbs: [["Kanji", "/kanji"], [jlpt, levelPath(level)]],
    jsonLd: { "@type": "DefinedTermSet", name: `${jlpt} kanji`, url: SITE + levelPath(level) },
  });
}

// ------------------------------------------------------------- kanji index

export function renderKanjiIndex(data) {
  const groups = {};
  for (const c of data.joyo) (groups[data.kanji[c].grade] ??= []).push(c);
  const body = `
<h1 style="font-size:40px;letter-spacing:-1px">The ${count(data.joyo.length)} jōyō kanji</h1>
<p>Every kanji on Japan's official list for everyday use, by the school year it's taught in. Each page has its meanings and readings, and the words built from it, grouped by on'yomi and kun'yomi.</p>
<h2>By JLPT level</h2>
${levelNav()}
${Object.entries(groups)
  .map(
    ([g, list]) =>
      `<h2>${Number(g) <= 6 ? `Grade ${g}` : "Secondary school"} <small style="font-family:'Instrument Sans',sans-serif;font-size:14px">${list.length} kanji</small></h2>${kanjiChips(data, list)}`
  )
  .join("")}
<section class="cta"><p>Or start from any word and watch it branch into its kanji.</p><a class="btn" href="/" data-explore="footer">Open the explorer →</a></section>`;
  return page({
    kind: "index",
    title: `Jōyō kanji list: all ${count(data.joyo.length)} kanji with meanings, readings & words | Moto`,
    description: `All ${count(data.joyo.length)} jōyō kanji by school grade, each with its meanings, on'yomi and kun'yomi readings, and the common words built from it.`,
    path: "/kanji",
    body,
    crumbs: [["Kanji", "/kanji"]],
    jsonLd: { "@type": "DefinedTermSet", name: "Jōyō kanji", url: `${SITE}/kanji` },
  });
}

export function renderNotFound(kind, key) {
  const body = `
<h1 style="font-size:36px">No page for <span lang="ja">${esc(key)}</span> yet</h1>
<p>${kind === "kanji" ? "Kanji pages cover the 2,136 jōyō kanji." : "Word pages cover common words."} You can still explore <span lang="ja">${esc(key)}</span> in the graph.</p>
<p><a class="btn" href="${explorePath(key)}" data-explore="hero">Explore ${esc(key)} →</a></p>`;
  return page({ kind: "not-found", title: `${key} | Moto`, description: `Explore ${key} in Moto's word graph.`, path: "/", body, noindex: true });
}

// ----------------------------------------------------------------- sitemap

// The fallback is the date the current data file was built (the SEO pages
// launched 2026-09-28); once the data is regenerated its stamped date wins.
const lastmodOf = (data) => data.updated ?? "2026-09-28";

/** No part: the sitemap index. "kanji" / "words": that child urlset. Else null. */
export function renderSitemap(data, part) {
  const lastmod = `<lastmod>${lastmodOf(data)}</lastmod>`;
  const xml = (root, entries) => `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</${root}>
`;
  if (part === undefined) {
    return xml(
      "sitemapindex",
      ["kanji", "words"].map((p) => `<sitemap><loc>${SITE}/sitemap-${p}.xml</loc>${lastmod}</sitemap>`)
    );
  }
  let urls;
  if (part === "kanji") urls = [`${SITE}/`, `${SITE}/kanji`, ...LEVELS.map((n) => SITE + levelPath(n)), ...data.joyo.map((c) => SITE + kanjiPath(c))];
  else if (part === "words") urls = Object.keys(data.words).map((w) => SITE + wordPath(w));
  else return null;
  return xml("urlset", urls.map((u) => `<url><loc>${esc(u)}</loc>${lastmod}</url>`));
}
