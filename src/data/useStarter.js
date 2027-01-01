import { useEffect, useMemo, useRef, useState } from "react";
import { starterShardFile, starterShardOf } from "./buildStarter";
import { HOME_SLICE, HOME_STARTER, mergeStarter, starterKanji } from "./starterDataset";

// From our own origin, unlike the dictionary: a few KB isn't worth connecting
// to the CDN for, and there's no pin to move when they're regenerated.
async function fetchSlice(n) {
  const res = await fetch(`${import.meta.env.BASE_URL}${starterShardFile(n)}`);
  if (!res.ok) throw new Error(`No starter slice ${n}: ${res.status}`);
  return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
}

/**
 * The part of the dictionary needed to draw `root` with `ops` applied, until
 * the whole of it has loaded (`active` false). The home page's word is bundled
 * with the app; any other kanji's words come in a file of a few KB. One that
 * fails to load just leaves its graph waiting for the dictionary.
 */
export function useStarter(root, ops, active) {
  const [slices, setSlices] = useState([HOME_SLICE]);
  const starter = useMemo(() => (slices.length === 1 ? HOME_STARTER : mergeStarter(slices)), [slices]);
  const requestedRef = useRef(new Set());

  const needed = active
    ? [...new Set(starterKanji(root, ops).filter((c) => !starter.tops[c]).map(starterShardOf))].join(",")
    : "";
  useEffect(() => {
    const shards = needed ? needed.split(",").filter((n) => !requestedRef.current.has(n)) : [];
    if (shards.length === 0) return;
    shards.forEach((n) => requestedRef.current.add(n));
    // Together, so a word's graph appears in one go.
    Promise.allSettled(shards.map(fetchSlice)).then((results) => {
      const loaded = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
      if (loaded.length) setSlices((prev) => [...prev, ...loaded]);
    });
  }, [needed]);

  return starter;
}
