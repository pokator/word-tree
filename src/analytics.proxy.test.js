// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../api/send.js";

const event = { type: "event", payload: { website: "w", url: "/kanji/生", name: "explore-click", data: { link: "hero" } } };
const send = (body, headers = {}) =>
  POST(
    new Request("https://moto.test/api/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Test", "X-Real-IP": "203.0.113.7", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
const umami = (respond) => vi.stubGlobal("fetch", vi.fn(respond));
const sent = () => {
  const [url, init] = fetch.mock.calls[0];
  return { url, headers: init.headers, body: JSON.parse(init.body) };
};

describe("the Umami proxy", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("adds the visitor's address and leaves the event as it was", async () => {
    umami(async () => new Response('{"cache":"abc"}'));
    const res = await send(event, { "X-Umami-Cache": "token", Cookie: "private=1" });
    expect(sent().url).toBe("https://gateway.umami.is/api/send");
    expect(sent().body).toEqual({ ...event, payload: { ...event.payload, ip: "203.0.113.7" } });
    expect(sent().headers).toEqual({
      "content-type": "application/json",
      "user-agent": "Mozilla/5.0 Test",
      "x-umami-cache": "token",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cache: "abc" }); // the tracker reuses this
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("doesn't let a page choose the address", async () => {
    umami(async () => new Response("{}"));
    await send({ ...event, payload: { ...event.payload, ip: "198.51.100.1" } });
    expect(sent().body.payload.ip).toBe("203.0.113.7");
  });

  it.each(["not json", "null", "{}", '{"payload":"x"}'])("rejects %s without calling Umami", async (body) => {
    umami(async () => new Response("{}"));
    expect((await send(body)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes on Umami's errors, and answers when Umami can't be reached", async () => {
    umami(async () => new Response('{"error":"no"}', { status: 400 }));
    expect((await send(event)).status).toBe(400);
    umami(async () => { throw new TypeError("fetch failed"); });
    expect((await send(event)).status).toBe(502);
  });
});
