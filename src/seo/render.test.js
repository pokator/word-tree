// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import handler, { loadSeoData } from "../../api/seo.js";
import { esc, renderKanjiPage, renderWordPage, SITE, toKatakana, wordsUnlockedAt } from "./render.js";

const data = loadSeoData();

function get(query) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  handler({ url: `/api/seo?${query}` }, res);
  return res;
}
const one = (html, re) => html.match(re)?.[1];
const jsonLd = (html) => JSON.parse(one(html, /<script type="application\/ld\+json">([^<]+)/));
const node = (ld, type) => ld["@graph"].find((n) => n["@type"] === type);
const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
// What a browser or crawler reads out of an attribute or title.
const text = (s) =>
  s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

describe("SEO data", () => {
  it("covers every jōyō kanji", () => {
    const joyo = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../data/joyo.json"), "utf8"));
    expect(joyo).toHaveLength(2136);
    expect(data.joyo).toEqual(joyo.map((j) => j.char));
    for (const c of data.joyo) expect(data.kanji[c].words.length, c).toBeGreaterThan(0);
  });
});

describe("kanji pages", () => {
  it("renders a full, indexable page", () => {
    const res = get("kind=kanji&key=%E7%94%9F"); // 生, still encoded
    expect(res.statusCode).toBe(200);
    expect(res.headers["Content-Type"]).toMatch(/text\/html/);
    expect(res.headers["Cache-Control"]).toMatch(/s-maxage=\d+/);
    const html = res.body;
    expect(text(one(html, /<title>([^<]+)/))).toMatch(/^生 kanji: meaning, readings & [\d,]+ words/);
    expect(one(html, /rel="canonical" href="([^"]+)/)).toBe(`${SITE}/kanji/%E7%94%9F`);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("セイ"); // on'yomi shown in katakana
    expect(html).toMatch(/Words that use the on'yomi/);
    expect(html).toContain('href="/word/%E5%AD%A6%E7%94%9F"'); // 学生 has a page
    expect(html).toContain('href="/explore/%E7%94%9F?expand=k%3A%E7%94%9F"');
    expect(html).toMatch(/CC BY-SA 4\.0/); // JMdict/KANJIDIC licence attribution
    const ld = jsonLd(html);
    expect(ld["@context"]).toBe("https://schema.org");
    expect(node(ld, "WebSite").publisher["@id"]).toBe("https://www.souravbanerjee.com/#person");
    expect(node(ld, "DefinedTerm").name).toBe("生");
    expect(node(ld, "DefinedTerm")["@context"]).toBeUndefined();
    const crumbs = node(ld, "BreadcrumbList").itemListElement;
    expect(crumbs).toHaveLength(2);
    expect(crumbs.map((c) => c.position)).toEqual([1, 2]);
    expect(crumbs.at(-1).item).toBe(`${SITE}/kanji/%E7%94%9F`);
  });

  it("accepts a doubly-encoded or raw key", () => {
    expect(get("kind=kanji&key=%25E7%2594%259F").statusCode).toBe(200);
    expect(get("kind=kanji&key=生").statusCode).toBe(200);
  });

  it("keeps every description within 160 characters", () => {
    for (const c of data.joyo) {
      const d = text(one(renderKanjiPage(data, c), /name="description" content="([^"]+)/));
      expect(d.length, c).toBeLessThanOrEqual(160);
    }
  }, 60000); // renders every kanji page, graph layout included

  it("never 500s on a key that ends mid-astral-kanji once truncated", () => {
    const res = get(`kind=word&key=${"a".repeat(39)}${encodeURIComponent("𠮟")}`);
    expect(res.statusCode).toBe(404);
    expect(res.headers["Content-Type"]).toMatch(/text\/html/);
  });

  it("404s (noindex, escaped) for kanji without a page", () => {
    const res = get(`kind=kanji&key=${encodeURIComponent("<b>x")}`);
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('name="robots" content="noindex"');
    expect(res.body).not.toContain("<b>x");
    expect(res.body).toContain("&lt;b&gt;x");
    expect(res.body).not.toContain("application/ld+json");
  });
});

describe("JLPT level pages", () => {
  const LEVELS = [5, 4, 3, 2, 1];
  const levelOf = (c) => (data.kanji[c] ?? data.extraKanji[c])?.jlpt;

  it("lists every kanji of each level in the dataset", () => {
    const all = Object.values(JSON.parse(readFileSync(resolve(import.meta.dirname, "../../data/offline-dataset/kanji.json"), "utf8")));
    for (const n of LEVELS) {
      const res = get(`kind=kanji&key=n${n}`);
      expect(res.statusCode).toBe(200);
      const doc = new JSDOM(res.body).window.document;
      const listed = [...doc.querySelectorAll('.chips:not(.chips--levels) a')].map((a) => a.textContent);
      expect(listed.sort()).toEqual(all.filter((k) => k.jlpt === n).map((k) => k.char).sort());
      expect(doc.querySelectorAll(".words li")).toHaveLength(200);
      expect(doc.querySelector('.chips--levels [aria-current="page"]').textContent).toBe(`N${n}`);
      expect(doc.querySelector('meta[name="description"]').content.length).toBeLessThanOrEqual(160);
      expect(doc.querySelector('link[rel="canonical"]').href).toBe(`${SITE}/kanji/n${n}`);
    }
  });

  it("unlocks words whose kanji are all at the level or easier, one of them new", () => {
    const seen = new Set();
    for (const n of LEVELS) {
      for (const w of wordsUnlockedAt(data, n)) {
        const levels = [...w].filter((c) => data.kanji[c] ?? data.extraKanji[c]).map(levelOf);
        expect(Math.min(...levels), w).toBe(n);
        expect(seen.has(w), w).toBe(false);
        seen.add(w);
      }
    }
    expect(wordsUnlockedAt(data, 5)).toContain("学生");
    expect(wordsUnlockedAt(data, 4)).toContain("会社");
  });

  it("takes either case, and no other level", () => {
    expect(get("kind=kanji&key=N5").body).toBe(get("kind=kanji&key=n5").body);
    for (const key of ["n0", "n6", "n55"]) expect(get(`kind=kanji&key=${key}`).statusCode).toBe(404);
  });

  it("is linked from the index and from its kanji", () => {
    for (const n of LEVELS) expect(get("kind=kanji").body).toContain(`href="/kanji/n${n}"`);
    expect(get("kind=kanji&key=生").body).toContain('href="/kanji/n5"');
  });
});

describe("word pages", () => {
  it("renders senses, kanji breakdown and related words", () => {
    const res = get(`kind=word&key=${encodeURIComponent("学校")}`);
    expect(res.statusCode).toBe(200);
    const html = res.body;
    expect(one(html, /<title>([^<]+)/)).toBe("学校 (がっこう) meaning: school | Moto");
    expect(html).toContain('href="/kanji/%E5%AD%A6"');
    expect(html).toContain('href="/kanji/%E6%A0%A1"');
    expect(html).toMatch(/Words that share its kanji/);
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("carries the visible crumb trail as a BreadcrumbList", () => {
    const html = get(`kind=word&key=${encodeURIComponent("学生")}`).body;
    const crumbs = node(jsonLd(html), "BreadcrumbList").itemListElement;
    expect(crumbs.map((c) => c.name)).toEqual(["Kanji", "学", "学生"]);
    expect(crumbs[1].item).toBe(`${SITE}/kanji/%E5%AD%A6`);
  });

  it("keeps descriptions short across a sample of words", () => {
    const words = Object.keys(data.words);
    for (let i = 0; i < words.length; i += 97) {
      const d = text(one(renderWordPage(data, words[i]), /name="description" content="([^"]+)/));
      expect(d.length, words[i]).toBeLessThanOrEqual(160);
    }
  }, 60000); // a few hundred graph layouts

  it("labels each kanji's reading even when a kanji repeats", () => {
    // 民主主義: 主 appears twice; 義 must still read its own letter.
    const html = get(`kind=word&key=${encodeURIComponent("民主主義")}`).body;
    const cards = [...html.matchAll(/<span class="c" lang="ja">(.)<\/span>.*?Read with its ([^<·]+?) here/g)].map((m) => `${m[1]}:${m[2]}`);
    expect(cards).toEqual(["民:on'yomi", "主:on'yomi", "義:on'yomi"]);
  });

  it("404s for an uncommon word", () => {
    expect(get(`kind=word&key=${encodeURIComponent("存在しない語")}`).statusCode).toBe(404);
  });
});

describe("explore-click analytics", () => {
  // Runs the page's own inline script; the tracker itself is stubbed.
  const open = (query, umami) => {
    const { window } = new JSDOM(get(query).body, { runScripts: "dangerously", virtualConsole: new VirtualConsole() });
    window.umami = umami;
    return window.document;
  };
  const PAGES = [
    ["kanji", "kind=kanji&key=生", ["logo", "header", "hero", "preview", "all-words", "footer"]],
    ["word", "kind=word&key=学校", ["logo", "header", "hero", "preview", "footer"]],
    ["index", "kind=kanji", ["logo", "header", "footer"]],
    ["jlpt", "kind=kanji&key=n5", ["logo", "header", "footer"]],
    ["not-found", "kind=word&key=存在しない語", ["logo", "header", "hero"]],
  ];

  it.each(PAGES)("names every link into the explorer on the %s page", (page, query, links) => {
    const umami = { track: vi.fn() };
    const doc = open(query, umami);
    for (const a of doc.querySelectorAll('a[href="/"], a[href^="/explore/"]')) (a.firstElementChild ?? a).click();
    expect(umami.track.mock.calls).toEqual(links.map((link) => ["explore-click", { page, link }]));
  });

  it("ignores links to other pages", () => {
    const umami = { track: vi.fn() };
    open("kind=word&key=学校", umami).querySelector('a[href^="/kanji/"]').click();
    expect(umami.track).not.toHaveBeenCalled();
  });

  it("never blocks the link, tracker missing or throwing", () => {
    for (const umami of [undefined, { track: () => { throw new Error("blocked"); } }]) {
      const doc = open("kind=kanji&key=生", umami);
      const click = new doc.defaultView.MouseEvent("click", { bubbles: true, cancelable: true });
      expect(doc.querySelector('[data-explore="hero"]').dispatchEvent(click)).toBe(true);
    }
  });
});

describe("index and sitemap", () => {
  it("the index links every jōyō kanji", () => {
    const html = get("kind=kanji").body;
    expect(html.match(/href="\/kanji\/%/g)).toHaveLength(2136);
  });

  it("the index has a DefinedTermSet and a one-crumb trail", () => {
    const ld = jsonLd(get("kind=kanji").body);
    expect(node(ld, "DefinedTermSet").url).toBe(`${SITE}/kanji`);
    expect(node(ld, "BreadcrumbList").itemListElement).toHaveLength(1);
  });

  it("/sitemap.xml is an index of the kanji and word sitemaps", () => {
    const res = get("kind=sitemap");
    expect(res.statusCode).toBe(200);
    expect(res.headers["Content-Type"]).toMatch(/application\/xml/);
    expect(res.body).toContain("<sitemapindex");
    expect(locs(res.body)).toEqual([`${SITE}/sitemap-kanji.xml`, `${SITE}/sitemap-words.xml`]);
    expect(res.body.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(2);
  });

  it("the child sitemaps list home, index, every kanji and word page, each with a lastmod", () => {
    const kanji = get("kind=sitemap&key=kanji");
    const words = get("kind=sitemap&key=words");
    expect(locs(kanji.body)).toHaveLength(2 + 5 + 2136);
    expect(locs(words.body)).toHaveLength(Object.keys(data.words).length);
    for (const { body } of [kanji, words]) {
      expect(body).toContain("<urlset");
      const urls = body.match(/<url>.*?<\/url>/g);
      expect(urls.every((u) => /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(u))).toBe(true);
      expect(urls.length).toBeLessThanOrEqual(50000); // the sitemap protocol's cap
    }
    const all = [...locs(kanji.body), ...locs(words.body)];
    expect(all.every((u) => u.startsWith(`${SITE}/`))).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it("404s an unknown sitemap part", () => {
    const res = get("kind=sitemap&key=bogus");
    expect(res.statusCode).toBe(404);
    expect(res.headers["Cache-Control"]).toBe("public, max-age=300, s-maxage=3600");
  });

  it("credits the author in every page's footer", () => {
    const word = `kind=word&key=${encodeURIComponent("学生")}`;
    for (const q of ["kind=kanji", "kind=kanji&key=生", word, "kind=kanji&key=x"]) {
      expect(get(q).body, q).toContain('href="https://www.souravbanerjee.com"');
    }
  });
});

describe("helpers", () => {
  it("escapes HTML", () => {
    expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  });
  it("writes on'yomi in katakana", () => {
    expect(toKatakana("しょう")).toBe("ショウ");
  });
});
