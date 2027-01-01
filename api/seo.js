// Serves the crawlable pages -- /kanji, /kanji/<k>, /kanji/n5..n1, /word/<w>, and the
// sitemaps /sitemap.xml, /sitemap-kanji.xml, /sitemap-words.xml (routed here by vercel.json rewrites). Rendered on request from one
// compact data file and cached at Vercel's edge until the next deploy, so
// deployments don't carry ~28k prebuilt HTML files (see
// scripts/generate-seo-data.mjs for why that matters).
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  renderKanjiIndex,
  renderKanjiPage,
  renderLevelPage,
  renderNotFound,
  renderSitemap,
  renderWordPage,
} from "../src/seo/render.js";

let data;
export function loadSeoData() {
  data ??= JSON.parse(gunzipSync(readFileSync(new URL("./_lib/seo-data.gzjson", import.meta.url))).toString("utf8"));
  return data;
}

// Rewrites may hand the key over still percent-encoded (or twice).
export function decodeKey(raw) {
  let key = raw ?? "";
  for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(key); i++) {
    try {
      key = decodeURIComponent(key);
    } catch {
      break;
    }
  }
  return key.normalize("NFC").trim();
}

const CACHE = "public, max-age=3600, s-maxage=31536000, stale-while-revalidate=604800";

export default function handler(req, res) {
  try {
    serve(req, res);
  } catch {
    // Never a bare 500 for a strange URL -- the not-found page still helps.
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600");
    res.end(renderNotFound("word", ""));
  }
}

function serve(req, res) {
  const url = new URL(req.url, "http://localhost");
  const kind = url.searchParams.get("kind");
  const key = decodeKey(url.searchParams.get("key"));
  const d = loadSeoData();

  let status = 200;
  let type = "text/html; charset=utf-8";
  let body;
  if (kind === "sitemap") {
    body = renderSitemap(d, key || undefined);
    if (body) {
      type = "application/xml; charset=utf-8";
    } else {
      status = 404;
      body = renderNotFound("word", "");
    }
  } else if (kind === "kanji" && !key) {
    body = renderKanjiIndex(d);
  } else if (kind === "kanji" || kind === "word") {
    body = kind === "kanji" ? (renderLevelPage(d, key) ?? renderKanjiPage(d, key)) : renderWordPage(d, key);
    if (!body) {
      status = 404;
      // By code point: slicing UTF-16 could split an astral kanji in half.
      body = renderNotFound(kind, Array.from(key).slice(0, 40).join(""));
    }
  } else {
    status = 404;
    body = renderNotFound("word", "");
  }

  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", status === 200 ? CACHE : "public, max-age=300, s-maxage=3600");
  res.end(body);
}
