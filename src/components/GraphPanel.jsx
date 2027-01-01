import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import WordTreeGraph from "./WordTreeGraph";
import FiltersPanel from "./FiltersPanel";
import { kanjiPositionCategory } from "../graph/positionCategory";
import { wavyLinkPath } from "../graph/wavyLink";
import { useClickOutside } from "../lib/useClickOutside";
import { useLayoutMode } from "../lib/useLayoutMode";

const LEGEND_KEY = "word-tree:legend-open";

/** Open by default where there's room (desktop, tablet), collapsed on a
 * phone or the landscape rail, where it can cover a good part of the graph.
 * An explicit open/close is remembered in this browser. */
function useLegendOpen() {
  const layout = useLayoutMode();
  const [choice, setChoice] = useState(() => {
    try {
      const saved = localStorage.getItem(LEGEND_KEY);
      return saved === null ? null : saved === "true";
    } catch {
      return null;
    }
  });
  const open = choice ?? (layout === "desktop" || layout === "tablet");
  const toggle = useCallback(() => {
    const next = !open;
    setChoice(next);
    try {
      localStorage.setItem(LEGEND_KEY, String(next));
    } catch {
      // storage blocked -- still toggles for this visit
    }
  }, [open]);
  return [open, toggle];
}

// One chevron, turned rather than redrawn, so it can rotate between the two.
function LegendChevron({ open }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="14"
      height="14"
      aria-hidden="true"
      className={`graph-legend__chevron${open ? "" : " is-collapsed"}`}
    >
      <path
        d="M5 8l5 5 5-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// True once at least one kanji has been expanded (its links to sibling
// words are the only ones color-coded by position -- see
// WordTreeGraph/positionCategory.js) -- gates the second legend row so it
// doesn't show before there's anything on screen for it to explain.
function hasPositionGroups(graph) {
  if (!graph) return false;
  for (const l of graph.links) {
    const sourceId = typeof l.source === "object" ? l.source.id : l.source;
    if (graph.nodes.get(sourceId)?.type === "kanji") return true;
  }
  return false;
}

// Ordered easiest-to-hardest so the legend reads as a ramp, not a random
// list -- matches JLPT_OPTIONS in FiltersPanel.jsx.
const JLPT_LEGEND = [
  { value: "n5", label: "N5" },
  { value: "n4", label: "N4" },
  { value: "n3", label: "N3" },
  { value: "n2", label: "N2" },
  { value: "n1", label: "N1" },
  { value: "unrated", label: "Unrated" },
];

const DEFAULT_TYPE_LEGEND = { word: true, kanji: true };
const DEFAULT_JLPT_LEGEND = { n5: true, n4: true, n3: true, n2: true, n1: true, unrated: true };
const DEFAULT_POSITION_LEGEND = { start: true, middle: true, end: true };
const DEFAULT_READING_LEGEND = { onyomi: true, kunyomi: true, unknown: true };

const READING_LEGEND = [
  { value: "onyomi", label: "On’yomi" },
  { value: "kunyomi", label: "Kun’yomi" },
  { value: "unknown", label: "Unclear" },
];

// Position and Reading are mutually exclusive Filters modes that share one
// dash-pattern vocabulary rather than each having their own hue set (see
// App.css's .graph-link--pos-*/--reading-* and the 2026-09-12 Decisions Log
// entry) -- "" renders as the plain solid swatch, otherwise this names the
// legend__swatch--line--<pattern> modifier class.
const LINK_PATTERN = { start: "", middle: "dashed", end: "dotted", unknown: "", onyomi: "dashed", kunyomi: "dotted" };

function lineSwatchClass(value) {
  const pattern = LINK_PATTERN[value];
  return `legend__swatch legend__swatch--line${pattern ? ` legend__swatch--line--${pattern}` : ""}`;
}

function toggled(prev, key) {
  return { ...prev, [key]: !prev[key] };
}

// Every kanji that reveals this word and the role it plays relative to that
// specific kanji (a bridge word shared by several kanji can be "start" for
// one and "end" for another) -- used so the position legend only dims a
// word once NONE of its roles are still active, not the moment any one of
// them is toggled off.
function wordPositionCategories(graph, word) {
  const categories = new Set();
  for (const l of graph.links) {
    const s = typeof l.source === "object" ? l.source.id : l.source;
    const t = typeof l.target === "object" ? l.target.id : l.target;
    if (t !== word.id) continue;
    const sourceNode = graph.nodes.get(s);
    if (sourceNode?.type === "kanji") categories.add(kanjiPositionCategory(word.word, sourceNode.char));
  }
  return categories;
}

// Same idea as wordPositionCategories, for on'yomi/kun'yomi instead of
// start/middle/end -- a word mixing an on'yomi kanji with a kun'yomi one
// (a genuine category, 湯桶/重箱-yomi) ends up with both in its set, so it
// only dims once NEITHER of its roles is still active. Reading type is
// precomputed per word node (see buildGraph.js/graph/readingType.js) since
// it needs every component kanji's reading data at once, not just the one
// a given link points at.
function wordReadingCategories(graph, word) {
  const categories = new Set();
  for (const l of graph.links) {
    const s = typeof l.source === "object" ? l.source.id : l.source;
    const t = typeof l.target === "object" ? l.target.id : l.target;
    if (t !== word.id) continue;
    const sourceNode = graph.nodes.get(s);
    if (sourceNode?.type === "kanji") categories.add(word.kanjiReadingTypes?.[sourceNode.char] ?? "unknown");
  }
  return categories;
}

const LEGEND_OPEN_MS = 180;
const LEGEND_CLOSE_MS = 150;
const LEGEND_EASE = "cubic-bezier(0.2, 0.8, 0.3, 1)";

/**
 * The legend card grows into and shrinks out of its collapsed size instead of
 * jumping, anchored where it sits (bottom left), with its contents fading.
 * Measured, not CSS-transitioned: the card's size is whatever its contents
 * make it, which CSS can't transition to. While closing, the contents stay
 * mounted (`closing`) so they can fade out before they go. Skipped with
 * reduced motion, or where the Web Animations API is missing (tests).
 */
function useLegendAnimation(open, toggle) {
  const cardRef = useRef(null);
  const fromRef = useRef(null);
  const [closing, setClosing] = useState(false);

  const handleToggle = useCallback(() => {
    const el = cardRef.current;
    const animate =
      typeof el?.animate === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (animate) {
      el.getAnimations({ subtree: true }).forEach((a) => a.cancel());
      fromRef.current = el.getBoundingClientRect();
      setClosing(open);
    }
    toggle();
  }, [open, toggle]);

  useLayoutEffect(() => {
    const from = fromRef.current;
    const el = cardRef.current;
    fromRef.current = null;
    if (!from || !el) return;
    const body = el.querySelector(".graph-legend__body");
    // Closing: measure the collapsed card without painting it.
    if (!open && body) {
      body.style.display = "none";
      el.classList.add("is-collapsed");
    }
    const to = el.getBoundingClientRect();
    if (!open && body) {
      body.style.display = "";
      el.classList.remove("is-collapsed");
    }

    el.style.overflow = "hidden";
    const card = el.animate(
      [
        { width: `${from.width}px`, height: `${from.height}px` },
        { width: `${to.width}px`, height: `${to.height}px` },
      ],
      { duration: open ? LEGEND_OPEN_MS : LEGEND_CLOSE_MS, easing: LEGEND_EASE }
    );
    body?.animate(
      open
        ? [
            { opacity: 0, transform: "translateY(4px)" },
            { opacity: 1, transform: "none" },
          ]
        : [{ opacity: 1 }, { opacity: 0 }],
      { duration: open ? LEGEND_OPEN_MS : LEGEND_CLOSE_MS * 0.7, easing: "ease-out", fill: "forwards" }
    );
    const done = () => {
      el.style.overflow = "";
      if (!open) setClosing(false);
    };
    card.onfinish = done;
    card.oncancel = done;
  }, [open]);

  return { cardRef, closing, handleToggle };
}

function LoadingIndicator() {
  return (
    <div className="loading-indicator">
      <div className="loading-indicator__bar">
        <div className="loading-indicator__fill loading-indicator__fill--indeterminate" />
      </div>
      <p className="loading-indicator__label">Loading word data…</p>
    </div>
  );
}

// The one gesture the graph is built on, and nothing on screen gives it away.
function expandHint(meaning, touch) {
  // Kept short enough for one line on a phone.
  if (touch) return meaning ? "Double-tap a word for related ones" : "Double-tap a kanji for more words";
  return meaning ? "Double-click a word to see related words" : "Double-click a kanji to see more words that use it";
}

/**
 * The secondary, exploratory tool alongside DictionaryPanel: the word-tree
 * graph plus everything that controls what it shows (Filters, Reset) and
 * describes what you're looking at (legend, shown-count). Kept separate
 * from WordTreeGraph itself so that component stays pure rendering logic.
 */
const MODES = [
  { value: "kanji", label: "Kanji", title: "Expand words into their kanji, and kanji into words that share them" },
  { value: "meaning", label: "Meaning", title: "Expand words into words related in meaning (beta)" },
];

const MEANING_SWATCH_PATH = wavyLinkPath(0, 4, 16, 4, { amplitude: 2, halfWavelength: 8 });

// True once the graph has a meaning link to explain in the legend.
function hasSemanticLinks(graph) {
  return Boolean(graph?.links.some((l) => l.kind === "semantic"));
}

export default function GraphPanel({
  graph,
  mode = "kanji",
  onSetMode,
  modeSwitch,
  onSetModeSwitch,
  deadEndWord,
  waiting = false,
  touch = false,
  showExpandHint = false,
  onDismissExpandHint,
  crossLabel,
  onCross,
  commonness,
  onSetCommonness,
  viewKey,
  organizeKey,
  layoutSlot,
  selectedId,
  onNodeClick,
  onNodeExpand,
  isBookmarked,
  isDimmed,
  theme,
  onReset,
  onShare,
  stats,
  datasetSource,
  datasetLoading,
  isFiltersPanelOpen,
  onToggleFiltersPanel,
  onCloseFiltersPanel,
  filtersActive,
  jlptFilter,
  onToggleJlpt,
  groups,
  focusGroupId,
  onSetFocusGroup,
  maxWords,
  onSetMaxWords,
  hintedIds,
  colorByDifficulty,
  onToggleColorByDifficulty,
  linkColorMode,
  onSetLinkColorMode,
  colorByKanjiPath,
  onToggleColorByKanjiPath,
  active = true,
}) {
  // Legend rows double as highlight toggles: clicking one dims every node
  // it covers, independent of (and layered on top of) the Filters-driven
  // dimming already coming in as `isDimmed`. Kept local to this component
  // rather than lifted to App -- it's a pure graph-view highlight, not a
  // filter that should persist across root-word changes or survive a
  // reload. The root swatch stays a plain, non-clickable label: it's a
  // single always-shown anchor node, and WordTreeGraph already refuses to
  // dim it regardless of what isDimmed returns (see its `!node.isRoot &&`
  // guard), so a toggle for it would silently do nothing.
  const [legendOpen, toggleLegend] = useLegendOpen();
  const { cardRef: legendRef, closing: legendClosing, handleToggle: handleToggleLegend } = useLegendAnimation(
    legendOpen,
    toggleLegend
  );
  const legendShown = legendOpen || legendClosing;
  // Kanji path and Link pattern describe kanji<->word links and aren't in
  // meaning mode's Filters, so they're off there rather than active but
  // impossible to turn off.
  const meaning = mode === "meaning";
  // With one graph the mode switch changes nothing on screen by itself, so
  // the links that the next word expansion won't add fall back, and the
  // footer says what it will do.
  const oneGraph = modeSwitch === "mixed";
  const effectiveLinkColorMode = meaning ? "off" : linkColorMode;
  const effectiveKanjiPath = meaning ? false : colorByKanjiPath;
  const [shareNote, setShareNote] = useState(null);
  useEffect(() => {
    if (!shareNote) return;
    const t = setTimeout(() => setShareNote(null), 2200);
    return () => clearTimeout(t);
  }, [shareNote]);
  const [typeLegend, setTypeLegend] = useState(DEFAULT_TYPE_LEGEND);
  const [jlptLegend, setJlptLegend] = useState(DEFAULT_JLPT_LEGEND);
  const [positionLegend, setPositionLegend] = useState(DEFAULT_POSITION_LEGEND);
  const [readingLegend, setReadingLegend] = useState(DEFAULT_READING_LEGEND);

  const toggleType = useCallback((key) => setTypeLegend((prev) => toggled(prev, key)), []);
  const toggleJlpt = useCallback((key) => setJlptLegend((prev) => toggled(prev, key)), []);
  const togglePosition = useCallback((key) => setPositionLegend((prev) => toggled(prev, key)), []);
  const toggleReading = useCallback((key) => setReadingLegend((prev) => toggled(prev, key)), []);

  // Position and reading-type color the same link the same way (see
  // WordTreeGraph) -- only one is ever on screen at once (or neither, once
  // linkColorMode is "off"), so only one legend (and its dim-filtering) is
  // shown at a time, gated by the same Filters -> "Link coloring" mode
  // that switches the link coloring itself.
  const showReadingLegend = effectiveLinkColorMode === "reading" && hasPositionGroups(graph);
  const showPositionLegend = effectiveLinkColorMode === "position" && hasPositionGroups(graph);
  const showMeaningLegend = hasSemanticLinks(graph);

  const legendDimmed = useCallback(
    (node) => {
      if (!node.isRoot && typeLegend[node.type] === false) return true;
      if (colorByDifficulty && node.jlptBucket && jlptLegend[node.jlptBucket] === false) return true;
      if (showPositionLegend && node.type === "word" && graph) {
        const categories = wordPositionCategories(graph, node);
        if (categories.size > 0 && ![...categories].some((c) => positionLegend[c])) return true;
      }
      if (showReadingLegend && node.type === "word" && graph) {
        const categories = wordReadingCategories(graph, node);
        if (categories.size > 0 && ![...categories].some((c) => readingLegend[c])) return true;
      }
      return false;
    },
    [
      typeLegend,
      jlptLegend,
      positionLegend,
      readingLegend,
      colorByDifficulty,
      showPositionLegend,
      showReadingLegend,
      graph,
    ]
  );

  const combinedIsDimmed = useCallback((node) => isDimmed(node) || legendDimmed(node), [isDimmed, legendDimmed]);

  const filtersWrapRef = useClickOutside(isFiltersPanelOpen, onCloseFiltersPanel);

  return (
    <div className="graph-panel">
      <div className="graph-panel__toolbar">
        <span className="graph-panel__heading">Explore</span>
        {onSetMode && (
          <div className="mode-toggle-wrap">
            <div className="mode-toggle" role="radiogroup" aria-label="Exploration mode">
              {MODES.map(({ value, label, title }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  className={`mode-toggle__btn${mode === value ? " is-active" : ""}`}
                  onClick={() => onSetMode(value)}
                  title={title}
                >
                  {label}
                  {/* Inside its tab so it's clearly Meaning's; hidden from
                      assistive tech so the tab's own name stays "Meaning". */}
                  {value === "meaning" && (
                    <span className="beta-tag" aria-hidden="true">
                      Beta
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="graph-panel__toolbar-actions">
          <div className="icon-toolbar">
            <div className="filters-panel-wrap" ref={filtersWrapRef}>
              <button
                type="button"
                className={`icon-toolbar__btn filters-btn${filtersActive ? " is-active" : ""}`}
                onClick={onToggleFiltersPanel}
                aria-pressed={isFiltersPanelOpen}
                aria-label="Filters"
                title="Filters"
              >
                <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                  <line x1="4" y1="6.5" x2="20" y2="6.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                  <circle cx="9" cy="6.5" r="2" fill="currentColor" stroke="none" />
                  <line x1="4" y1="12" x2="20" y2="12" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                  <circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" />
                  <line x1="4" y1="17.5" x2="20" y2="17.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                  <circle cx="11" cy="17.5" r="2" fill="currentColor" stroke="none" />
                </svg>
                {filtersActive && <span className="icon-toolbar__dot" />}
              </button>
              {isFiltersPanelOpen && (
                <FiltersPanel
                  mode={mode}
                  commonness={commonness}
                  onSetCommonness={onSetCommonness}
                  modeSwitch={modeSwitch}
                  onSetModeSwitch={onSetModeSwitch}
                  jlptFilter={jlptFilter}
                  onToggleJlpt={onToggleJlpt}
                  groups={groups}
                  focusGroupId={focusGroupId}
                  onSetFocusGroup={onSetFocusGroup}
                  maxWords={maxWords}
                  onSetMaxWords={onSetMaxWords}
                  colorByDifficulty={colorByDifficulty}
                  onToggleColorByDifficulty={onToggleColorByDifficulty}
                  linkColorMode={linkColorMode}
                  onSetLinkColorMode={onSetLinkColorMode}
                  colorByKanjiPath={colorByKanjiPath}
                  onToggleColorByKanjiPath={onToggleColorByKanjiPath}
                  onClose={onCloseFiltersPanel}
                />
              )}
            </div>
            {onShare && (
              <button
                type="button"
                className="icon-toolbar__btn"
                onClick={async () => {
                  const result = await onShare();
                  if (result === "copied") setShareNote("Link copied");
                  else if (result === "failed") setShareNote("Couldn't share — copy the address bar");
                }}
                title="Share this graph"
                aria-label="Share this graph"
              >
                <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                  <path
                    d="M12 15V4M8 8l4-4 4 4M6 12v6.5A1.5 1.5 0 0 0 7.5 20h9a1.5 1.5 0 0 0 1.5-1.5V12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
            {shareNote && (
              <span className="graph-panel__share-note" role="status">
                {shareNote}
              </span>
            )}
            <button
              type="button"
              className="icon-toolbar__btn"
              onClick={onReset}
              title={meaning ? "Back to this word and its first related words" : "Back to this word and its kanji"}
              aria-label="Reset graph"
              data-tutorial="graph-reset-btn"
            >
              <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                <path
                  d="M18.5 8.5A7 7 0 1 0 19.4 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
                <path
                  d="M19.5 4.5v4.5h-4.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div className="graph-canvas" data-fade-links={oneGraph ? (meaning ? "kanji" : "meaning") : undefined}>
        {waiting && (
          <div className="graph-note" role="status">
            Loading the full dictionary. Those words will appear when it&rsquo;s ready.
          </div>
        )}
        {graph && showExpandHint && !waiting && !deadEndWord && (
          <div className="graph-note" role="note">
            {expandHint(meaning, touch)}
            <button type="button" className="graph-note__action" onClick={onDismissExpandHint}>
              Got it
            </button>
          </div>
        )}
        {deadEndWord && !waiting && (
          <div className="graph-note" role="status">
            No related words for {deadEndWord}.
            {crossLabel && onCross && (
              <button type="button" className="graph-note__action" onClick={onCross}>
                {crossLabel} &rarr;
              </button>
            )}
          </div>
        )}
        {graph ? (
          <WordTreeGraph
            graph={graph}
            viewKey={viewKey}
            organizeKey={organizeKey}
            layoutSlot={layoutSlot}
            selectedId={selectedId}
            onNodeClick={onNodeClick}
            onNodeExpand={onNodeExpand}
            isBookmarked={isBookmarked}
            isDimmed={combinedIsDimmed}
            theme={theme}
            hintedIds={hintedIds}
            colorByDifficulty={colorByDifficulty}
            linkColorMode={effectiveLinkColorMode}
            colorByKanjiPath={effectiveKanjiPath}
            active={active}
          />
        ) : (
          <div className="graph-container graph-container--loading">
            <LoadingIndicator />
          </div>
        )}

        {graph && (
          <div ref={legendRef} className={`graph-legend${legendShown ? "" : " is-collapsed"}`}>
            <button
              type="button"
              className="graph-legend__toggle"
              onClick={handleToggleLegend}
              aria-expanded={legendOpen}
              aria-controls="graph-legend-body"
            >
              Legend
              <LegendChevron open={legendOpen} />
            </button>
            {legendShown && (
              <div
                className="graph-legend__body"
                id="graph-legend-body"
                aria-hidden={legendClosing || undefined}
                inert={legendClosing || undefined}
              >
                <div className="graph-legend__group">
                  <span className="legend__group-label">Type</span>
                  <span className="legend__row">
                    <span className="legend__swatch legend__swatch--root" /> Root
                  </span>
                  <button
                    type="button"
                    className={`legend__row${typeLegend.word ? "" : " is-inactive"}`}
                    onClick={() => toggleType("word")}
                    aria-pressed={typeLegend.word}
                    title={typeLegend.word ? "Click to dim word nodes" : "Click to un-dim word nodes"}
                  >
                    <span className="legend__swatch legend__swatch--word" /> Word
                  </button>
                  <button
                    type="button"
                    className={`legend__row${typeLegend.kanji ? "" : " is-inactive"}`}
                    onClick={() => toggleType("kanji")}
                    aria-pressed={typeLegend.kanji}
                    title={typeLegend.kanji ? "Click to dim kanji nodes" : "Click to un-dim kanji nodes"}
                  >
                    <span className="legend__swatch legend__swatch--kanji" /> Kanji
                  </button>
                </div>
                {showMeaningLegend && (
                  <div className="graph-legend__group">
                    <span className="legend__group-label">Links</span>
                    <span className="legend__row" title="Word to kanji, or kanji to word">
                      <span className="legend__swatch legend__swatch--line" /> Kanji
                    </span>
                    <span className="legend__row" title="Words used in similar contexts">
                      <svg className="legend__wave" width="16" height="8" aria-hidden="true">
                        <path d={MEANING_SWATCH_PATH} fill="none" />
                      </svg>{" "}
                      Meaning
                    </span>
                  </div>
                )}
                {showPositionLegend && (
                  <div className="graph-legend__group">
                    <span className="legend__group-label">Position</span>
                    <button
                      type="button"
                      className={`legend__row${positionLegend.start ? "" : " is-inactive"}`}
                      onClick={() => togglePosition("start")}
                      aria-pressed={positionLegend.start}
                      title="Where the kanji sits in the word (solid line)"
                    >
                      <span className={lineSwatchClass("start")} /> Start
                    </button>
                    <button
                      type="button"
                      className={`legend__row${positionLegend.middle ? "" : " is-inactive"}`}
                      onClick={() => togglePosition("middle")}
                      aria-pressed={positionLegend.middle}
                      title="Where the kanji sits in the word (dashed line)"
                    >
                      <span className={lineSwatchClass("middle")} /> Middle
                    </button>
                    <button
                      type="button"
                      className={`legend__row${positionLegend.end ? "" : " is-inactive"}`}
                      onClick={() => togglePosition("end")}
                      aria-pressed={positionLegend.end}
                      title="Where the kanji sits in the word (dotted line)"
                    >
                      <span className={lineSwatchClass("end")} /> End
                    </button>
                  </div>
                )}
                {showReadingLegend && (
                  <div className="graph-legend__group">
                    <span className="legend__group-label">Reading</span>
                    {READING_LEGEND.map(({ value, label }) => (
                      <button
                        type="button"
                        key={value}
                        className={`legend__row${readingLegend[value] ? "" : " is-inactive"}`}
                        onClick={() => toggleReading(value)}
                        aria-pressed={readingLegend[value]}
                        title="Whether the word uses this kanji's on'yomi or kun'yomi"
                      >
                        <span className={lineSwatchClass(value)} /> {label}
                      </button>
                    ))}
                  </div>
                )}
                {colorByDifficulty && (
                  <div className="graph-legend__group graph-legend__group--grid">
                    <span className="legend__group-label">JLPT</span>
                    {JLPT_LEGEND.map(({ value, label }) => (
                      <button
                        type="button"
                        className={`legend__row${jlptLegend[value] ? "" : " is-inactive"}`}
                        onClick={() => toggleJlpt(value)}
                        aria-pressed={jlptLegend[value]}
                        key={value}
                      >
                        <span className={`legend__swatch legend__swatch--jlpt-${value}`} /> {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="graph-panel__footer">
        {oneGraph && (
          <p className="graph-panel__mode-hint">
            {meaning ? "Words expand into related words" : "Words expand into their kanji"}
          </p>
        )}
        <p className="graph-panel__stats">
          {stats.words} words &middot; {stats.kanji} kanji shown
          {graph && datasetLoading ? " · loading the full dictionary…" : ""}
          {datasetSource === "tiny-fallback" && !datasetLoading ? " · offline demo data" : ""}
          {stats.semanticFailed ? " · meaning data didn't load, check your connection" : ""}
        </p>
      </div>
    </div>
  );
}
