import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { AuthProvider } from "./auth/AuthContext";
import { buildIndexes } from "./data/deriveIndexes";
import { HOME_STARTER as STARTER } from "./data/starterDataset";

// What the home page does before the dictionary has downloaded: a worker that
// answers only when told to.
let workers;
class HeldWorker {
  constructor() {
    this.listeners = {};
    workers.push(this);
  }
  addEventListener(type, handler) {
    this.listeners[type] = handler;
  }
  postMessage() {}
  terminate() {}
}

const EXTRA = [
  { word: "英国", reading: "えいこく", meaning: "Britain", rank: 1 },
  { word: "学校", reading: "がっこう", meaning: "school", rank: 1 },
];
const WORDS = [...STARTER.WORDS, ...EXTRA];
const arrive = () =>
  act(async () =>
    workers.at(-1).listeners.message({ data: { ok: true, KANJI: STARTER.KANJI, WORDS, ...buildIndexes(WORDS) } })
  );

// Starter slices as the site serves them, or (by default) none.
const serveSlices = () =>
  vi.stubGlobal("fetch", vi.fn(async (url) => new Response(readFileSync(`public${url}`))));

const labels = () => [...document.querySelectorAll("[data-node] .graph-node__label")].map((n) => n.textContent);
const node = (label) =>
  [...document.querySelectorAll("[data-node]")].find((g) => g.querySelector(".graph-node__label")?.textContent === label);
function expand(label) {
  for (let i = 0; i < 2; i++) {
    fireEvent.pointerDown(node(label), { pointerType: "mouse", pointerId: 1, clientX: 0, clientY: 0, button: 0 });
    fireEvent.pointerUp(window, { pointerType: "mouse", pointerId: 1, clientX: 0, clientY: 0, button: 0 });
  }
}
const open = (url) => {
  window.history.replaceState(null, "", url);
  render(
    <AuthProvider>
      <App />
    </AuthProvider>
  );
};
const here = () => decodeURI(window.location.pathname + window.location.search);

beforeAll(() => vi.spyOn(console, "error").mockImplementation(() => {}));
beforeEach(() => {
  workers = [];
  localStorage.clear();
  vi.stubGlobal("Worker", HeldWorker);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("before the dictionary arrives", () => {
  it("shows the home graph, expands it, and keeps it when the dictionary lands", async () => {
    open("/");
    expect(labels()).toEqual(["日本語", "日", "本", "語"]);
    expect(screen.getByText(/loading the full dictionary/)).toBeInTheDocument();

    expand("語");
    await waitFor(() => expect(labels()).toContain("英語")); // new nodes join on a simulation tick
    expect(here()).toBe("/explore/日本語?expand=k:語&sel=k:語");

    const before = labels();
    await arrive();
    expect(labels()).toEqual(before);
    expect(screen.queryByText(/loading the full dictionary/)).toBeNull();
  });

  it("holds an expansion it can't do yet, once, and does it on arrival", async () => {
    open("/explore/日本語?expand=k:語,w:英語");
    expand("英");
    expand("英");
    expect(screen.getByText(/Loading more words/)).toBeInTheDocument();
    expect(labels()).not.toContain("英国");

    await arrive();
    await waitFor(() => expect(labels()).toContain("英国"));
    expect(screen.queryByText(/Loading more words/)).toBeNull();
    expect(here()).toBe("/explore/日本語?expand=k:語,w:英語,k:英&sel=k:英");
  });

  it("waits for the dictionary if a word's slices don't load", async () => {
    open("/explore/学校");
    expect(labels()).toEqual([]);
    await arrive();
    expect(labels()[0]).toBe("学校");
  });

  it("searching for a word whose slices don't load waits too", async () => {
    open("/");
    const input = screen.getByPlaceholderText("Search...");
    fireEvent.change(input, { target: { value: "学校" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(labels()).toEqual([]);
    await arrive();
    expect(labels()[0]).toBe("学校");
  });
});

describe("any other word, before the dictionary arrives", () => {
  beforeEach(serveSlices);

  it("opens a link with its expansions, fetching each slice once", async () => {
    open("/explore/学校?expand=k:学&sel=w:学生");
    await waitFor(() => expect(labels()).toEqual(expect.arrayContaining(["学校", "学", "校", "大学"])));
    expect(screen.getByText(/loading the full dictionary/)).toBeInTheDocument();
    expect(here()).toBe("/explore/学校?expand=k:学&sel=w:学生"); // 学生 may be further down than one batch
    const urls = fetch.mock.calls.map(([url]) => url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.length).toBeLessThanOrEqual(2);
  });

  it("fetches what a further expansion needs", async () => {
    open("/explore/日本語?expand=k:語,w:英語");
    expect(fetch).not.toHaveBeenCalled();
    expand("英");
    expect(screen.getByText(/Loading more words/)).toBeInTheDocument();
    await waitFor(() => expect(labels()).toContain("英雄"));
    expect(screen.queryByText(/Loading more words/)).toBeNull();
  });

  it("draws a rare word by its kanji, and says its definition is loading", async () => {
    open("/explore/学猿");
    await waitFor(() => expect(labels()).toEqual(["学猿", "学", "猿"]));
    expect(screen.getByText("Loading definition…")).toBeInTheDocument();
    await arrive();
    expect(screen.getByText(/Not in the dictionary/)).toBeInTheDocument();
  });

  it("leaves a word without kanji to the dictionary", async () => {
    open("/explore/ああ");
    expect(fetch).not.toHaveBeenCalled();
    expect(labels()).toEqual([]);
  });
});

describe("expand hint", () => {
  const hint = () => screen.queryByText(/a kanji to expand/);

  it("goes for good after the first expansion", async () => {
    open("/");
    expect(hint()).toBeInTheDocument();
    expand("日");
    expect(hint()).toBeNull();
    cleanup();
    open("/");
    expect(hint()).toBeNull();
  });
});
