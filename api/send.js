// Passes Umami's events on with the visitor's own IP address. index.html and
// the kanji and word pages send them to /m/api/send (see vercel.json). A plain
// rewrite to Umami made every event look like it came from Vercel's server, so
// visitors were placed in Ohio, Singapore and so on, and told apart by the
// wrong address. Umami takes an override: https://umami.is/blog/umami-v2.17.0
const UMAMI = "https://gateway.umami.is/api/send";

// What the tracker sets, plus the browser's own user agent.
const FORWARDED = ["content-type", "user-agent", "x-umami-cache", "x-umami-website-id", "x-umami-hostname"];

const reply = (body, status) =>
  new Response(body, { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function POST(request) {
  let event;
  try {
    event = await request.json();
  } catch {
    // not JSON -- rejected below
  }
  if (!event?.payload || typeof event.payload !== "object") return reply('{"error":"Bad request"}', 400);

  // Vercel sets this header itself, so a visitor can't fake it.
  const ip = request.headers.get("x-real-ip");
  // Always replaced, so a page can't claim someone else's address either.
  const payload = { ...event.payload, ip: ip ?? undefined };

  const headers = {};
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  try {
    const res = await fetch(UMAMI, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...event, payload }),
      signal: AbortSignal.timeout(5000),
    });
    return reply(await res.text(), res.status);
  } catch {
    return reply('{"error":"Analytics unavailable"}', 502);
  }
}
