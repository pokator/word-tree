// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../../api/share.js";
import { wrapText } from "./shareCard.js";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url));
const vercel = JSON.parse(read("vercel.json"));
const HOME_TITLE = /<title>([^<]*)/.exec(read("index.html").toString())[1];

async function get(kind, key, query = "") {
  const headers = {};
  let body;
  const res = { setHeader: (k, v) => (headers[k.toLowerCase()] = v), end: (b) => (body = b) };
  await handler({ url: `/api/share?kind=${kind}&key=${encodeURIComponent(key)}&${query}` }, res);
  return { status: res.statusCode, headers, body };
}
/** What a crawler reads: every meta tag, unescaped. */
function tagsOf(html) {
  const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return Object.fromEntries(
    [...html.matchAll(/<meta\s+(?:name|property)="([^"]+)"\s+content="([^"]*)"/g)].map((m) => [m[1], unescape(m[2])])
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("shared graph previews", () => {
  it("names the shared word, in every tag crawlers read", async () => {
    const { status, body } = await get("page", "学校", "expand=k:学,k:校&sel=w:学生");
    const tags = tagsOf(body);
    expect(status).toBe(200);
    expect(body).toContain("<title>学校 (がっこう): school | Moto</title>");
    expect(tags["og:title"]).toBe("学校 (がっこう): school | Moto");
    expect(tags["twitter:title"]).toBe(tags["og:title"]);
    expect(tags["og:description"]).toBe("Explore 学校 as a graph: 学 (study) + 校 (exam), and the words that share them.");
    expect(tags["twitter:card"]).toBe("summary_large_image");
    expect(tags["twitter:image"]).toBe(tags["og:image"]);
    // The selection isn't drawn, so it doesn't split the cache.
    expect(decodeURI(tags["og:url"])).toBe("https://moto.souravbanerjee.com/explore/学校?expand=k:学,k:校");
    expect(decodeURI(tags["og:image"])).toBe("https://moto.souravbanerjee.com/og/学校.png?expand=k:学,k:校&v=1");
    expect(body).not.toMatch(/<script/);
  });

  it("names a kanji, a rarer word, and a word outside the dictionary", async () => {
    expect(tagsOf((await get("page", "生")).body)["og:title"]).toBe("生 kanji: life, genuine, birth | Moto");
    expect(tagsOf((await get("page", "食洗機")).body)["og:title"]).toMatch(/^食洗機 \(しょくせんき\): dishwasher/);
    expect(tagsOf((await get("page", "学校猫")).body)["og:title"]).toBe("学校猫 | Moto");
  });

  it("describes a meaning-mode graph as one", async () => {
    const { body } = await get("page", "学校", "mode=meaning&start=word&expand=s:学校");
    expect(tagsOf(body)["og:description"]).toMatch(/closest to it in meaning/);
  });

  it.each(["", "asdf", "<script>", "%E5%AD", "\ud842", "constructor", "学<b>", "学".repeat(200)])(
    "falls back to the home page's preview for %j",
    async (key) => {
      const page = await get("page", key.isWellFormed() ? key : "");
      expect(page.status).toBe(200);
      expect(page.body).toContain(`<title>${HOME_TITLE}</title>`);
      expect(tagsOf(page.body)["og:image"]).toBe("https://moto.souravbanerjee.com/og-image.png?v=2");
      const image = await get("image", key.isWellFormed() ? key : "");
      expect([image.status, image.headers.location]).toEqual([302, "/og-image.png?v=2"]);
    }
  );

  it("draws a 1200x630 PNG, even for a link that expands everything", async () => {
    for (const query of ["expand=k:学,k:校", "expand=k:生~all,k:学~all&n=all", "expand=k:,zz:1,l:x"]) {
      const { status, headers, body } = await get("image", "学生", query);
      expect(status).toBe(200);
      expect(headers["content-type"]).toBe("image/png");
      expect([body.readUInt32BE(16), body.readUInt32BE(20)]).toEqual([1200, 630]);
    }
  });

  it("caches a meaning graph briefly when its data couldn't be fetched, and for good when it could", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    const query = "mode=meaning&start=word&expand=s:学校";
    const without = await get("image", "学校", query);
    expect(without.headers["cache-control"]).toContain("s-maxage=3600");
    vi.stubGlobal("fetch", async (url) => new Response(read(`public/${url.slice(url.indexOf("data/"))}`)));
    const full = await get("image", "学校", query);
    expect(full.headers["cache-control"]).toContain("s-maxage=31536000");
    expect(full.body.length).toBeGreaterThan(without.body.length);
  });

  it("wraps a long meaning to its lines", () => {
    expect(wrapText("one two three four", 5, 2)).toEqual(["one two", "three…"]);
  });
});

describe("who gets the preview page", () => {
  const rules = vercel.rewrites.filter((r) => r.source.startsWith("/explore/"));
  const pattern = new RegExp(`^${rules[0].has[0].value}$`);

  it.each([
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
    "Twitterbot/1.0",
    "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
    "TelegramBot (like TwitterBot)",
    "WhatsApp/2.23.20.0 A",
  ])("preview crawler: %s", (ua) => expect(pattern.test(ua)).toBe(true));

  it.each([
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]",
    "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130.0 Electron/33 Safari/537.36 Slack_SSB/4.41",
    "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 WhatsApp/2.24",
  ])("person: %s", (ua) => expect(pattern.test(ua)).toBe(false));

  it("leaves everyone else on the app", () => {
    expect(rules.at(-1)).toEqual({ source: "/explore/:path*", destination: "/index.html" });
  });

  it("is allowed by robots.txt, and search crawlers still aren't", () => {
    const groups = read("public/robots.txt").toString().replace(/^#.*\n/gm, "").split(/\n\s*\n/);
    const groupOf = (agent) => groups.find((g) => g.split("\n").includes(`User-agent: ${agent}`));
    for (const agent of ["facebookexternalhit", "Twitterbot", "LinkedInBot", "Slackbot", "Discordbot", "WhatsApp"]) {
      expect(groupOf(agent), agent).not.toMatch(/Disallow: \/(explore|og)?\/?$/m);
      expect(groupOf(agent), agent).toMatch(/^Disallow: \/data\/$/m);
    }
    expect(groupOf("*")).toMatch(/^Disallow: \/explore\/$/m);
  });
});
