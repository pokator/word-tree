// The 1200x630 image in a shared graph's link preview, as an SVG for
// api/share.js to turn into a PNG. Same layout as public/og-image.png
// (scripts/capture-og-image.cjs), with the shared word as the headline and
// its own graph beside it. Light theme; colors and type follow DESIGN.md.

import { drawGraph } from "./graphPreview.js";
import { clip, esc } from "./render.js";

const COLORS = {
  bg: "#e7e2d1",
  border: "#c9c2ac",
  text: "#4a4438",
  "text-h": "#1c1a14",
  accent: "#c33a2e",
  "node-kanji": "#8a8371",
  "node-word": "#56697c",
  "kanji-path-1": "#3a7ca5",
  "kanji-path-2": "#a8681f",
  "kanji-path-3": "#7a5cc9",
  "kanji-path-4": "#2b7a52",
};
/** The image renderer has no CSS custom properties. */
const resolveColors = (svg) => svg.replace(/var\(--([\w-]+)\)/g, (_, name) => COLORS[name]);

// graphPreviewCss, minus motion and zoom.
const CSS = `
.sans{font-family:"Instrument Sans","Noto Sans JP"}
.serif{font-family:"Shippori Mincho","Noto Sans JP";font-weight:500}
.graph-link{stroke:var(--border);stroke-width:1.5px}
.graph-link--semantic{stroke:var(--node-word);opacity:.6}
.graph-link--kanji-path{stroke-width:2.25px;opacity:.95;stroke-dasharray:5 4}
.graph-node__label{font-family:"Noto Sans JP";font-size:13px;fill:#fff;font-weight:600;paint-order:stroke;stroke:#000;stroke-opacity:.45;stroke-width:3px;stroke-linejoin:round}
.graph-node--kanji .graph-node__label{font-size:17px}
.graph-node__expand-ring{stroke:var(--text);opacity:.45;stroke-width:1.5px;stroke-dasharray:3 4}
.graph-node__kanji-mark{stroke:var(--bg);stroke-width:1.5px}
.graph-node--kanji-path-target .graph-node__fill{stroke-width:3.5px}
.graph-node__select-glow{filter:url(#glow);opacity:.3}
`;

const PANEL = { x: 568, y: 40, w: 592, h: 550 };
const COPY = { x: 64, w: 470 };

// SVG text doesn't wrap. Advance widths in Instrument Sans, in ems, rounded up
// by kind of character -- close enough to break lines that never overrun.
const charWidth = (ch) =>
  /[\u2e80-\uffef\u{20000}-\u{323af}]/u.test(ch) ? 1 : /[mwMW@%]/.test(ch) ? 0.95 : /[ iljtfr.,;:'!()|-]/.test(ch) ? 0.4 : /[A-Z]/.test(ch) ? 0.75 : 0.62;
const textWidth = (s) => Array.from(s).reduce((sum, ch) => sum + charWidth(ch), 0);

export function wrapText(text, maxEms, maxLines) {
  const lines = [""];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const line = lines[lines.length - 1];
    const next = line ? `${line} ${word}` : word;
    if (!line || textWidth(next) <= maxEms) lines[lines.length - 1] = next;
    else if (lines.length < maxLines) lines.push(word);
    else {
      lines[lines.length - 1] = `${line.replace(/[,;]$/, "")}…`;
      break;
    }
  }
  return lines;
}

/** `about` is describeRoot's answer, `steps` the graph's successive states and
 * `logo` the contents of moto_logo_light.svg. */
export function renderShareCard({ about, steps, mode, logo }) {
  const { root, type, reading, gloss } = about;
  const { links, nodes, box } = drawGraph(steps, root);

  // Fit the graph in the panel, without blowing a small one up.
  const pad = 20;
  const scale = Math.min(1.5, (PANEL.w - pad * 2) / (box.maxX - box.minX), (PANEL.h - pad * 2) / (box.maxY - box.minY));
  const graphX = PANEL.x + PANEL.w / 2 - (scale * (box.minX + box.maxX)) / 2;
  const graphY = PANEL.y + PANEL.h / 2 - (scale * (box.minY + box.maxY)) / 2;

  const length = Array.from(root).length;
  const size = Math.min(type === "kanji" ? 168 : 120, COPY.w / length);
  const wordY = 150 + size * 0.88;
  const readingSize = Math.min(30, COPY.w / Math.max(1, reading.length));
  const sub = type === "kanji" ? "Kanji" : reading;
  const lead =
    gloss || (mode === "meaning" ? "See the words closest to it in meaning." : "See its kanji, and every word that shares them.");
  const lines = wrapText(clip(lead, 160), COPY.w / 26, sub ? 3 : 4);
  const subY = wordY + size * 0.12 + 48;
  const glossY = sub ? subY + 46 : subY;

  const rules = Array.from({ length: 17 }, (_, i) => {
    const y = PANEL.y + 22.5 + i * 31;
    return `<line x1="${PANEL.x}" x2="${PANEL.x + PANEL.w}" y1="${y}" y2="${y}"/>`;
  }).join("");

  return resolveColors(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<style>${CSS}</style>
<defs>
<filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="15"/></filter>
<clipPath id="panel"><rect x="${PANEL.x}" y="${PANEL.y}" width="${PANEL.w}" height="${PANEL.h}" rx="8"/></clipPath>
</defs>
<rect width="1200" height="630" fill="var(--bg)"/>
<svg x="64" y="64" width="44" height="44" viewBox="0 0 105.83333 105.83333">${logo.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "")}</svg>
<text class="serif" x="120" y="96" font-size="28" fill="var(--text-h)">Moto 元</text>
<text class="serif" x="${COPY.x}" y="${wordY}" font-size="${size}" fill="var(--text-h)">${esc(root)}</text>
${sub ? `<text class="${type === "kanji" ? "sans" : "serif"}" x="${COPY.x}" y="${subY}" font-size="${readingSize}" fill="var(--text)">${esc(sub)}</text>` : ""}
${lines.map((line, i) => `<text class="sans" x="${COPY.x}" y="${glossY + i * 36}" font-size="26" fill="var(--text-h)">${esc(line)}</text>`).join("")}
<rect x="64" y="505" width="222" height="61" rx="6" fill="var(--accent)"/>
<text class="sans" x="175" y="544" font-size="24" font-weight="600" fill="#fff" text-anchor="middle">Explore free →</text>
<text class="sans" x="306" y="543" font-size="20" fill="var(--text)">moto.souravbanerjee.com</text>
<g clip-path="url(#panel)">
<g stroke="var(--border)" stroke-opacity=".6">${rules}</g>
<g transform="translate(${graphX},${graphY}) scale(${scale})">${links}${nodes}</g>
</g>
<rect x="${PANEL.x + 0.5}" y="${PANEL.y + 0.5}" width="${PANEL.w - 1}" height="${PANEL.h - 1}" rx="8" fill="none" stroke="var(--border)"/>
</svg>`);
}
