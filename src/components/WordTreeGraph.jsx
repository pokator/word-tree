import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { select } from "d3-selection";
import { zoom as d3zoom, zoomIdentity } from "d3-zoom";
import { refreshForces } from "../graph/forceLayout";
import { useForceSimulation } from "../graph/useForceSimulation";
import { nodeRadius, nodeFill, nodeDetailText, nodeDifficultyColor } from "../graph/layout";
import { readNodeColors } from "../graph/theme";
import { kanjiPositionCategory } from "../graph/positionCategory";
import { linkDistanceKey } from "../graph/linkDistanceKey";
import { fitTransform, overlayInsets } from "../graph/fitTransform";
import { kanjiPathColorMap, charOffsetX } from "../graph/kanjiPathColors";
import { organizeLayout } from "../graph/organizeLayout";
import { wavyLinkPath } from "../graph/wavyLink";
import { track } from "../lib/events";

// The flow along the selected node's lines: a soft band of ink, half a line
// long, that crosses from one end to the other in FLOW_TRAVEL_MS. Each stop
// brightens and fades as the band passes it (see App.css's
// graph-link-flow-stop), so the stops are timed by how far along the line they
// are. Every line's own gradient inherits these, so they all share one set.
const FLOW_STOPS_ID = "graph-flow-stops";
const FLOW_TRAVEL_MS = 4400;
const FLOW_BAND = 0.5;
// When the selection glow's breath starts (App.css's select-glow-breathe), so
// the node swells as each band sets off.
const FLOW_START_MS = 260;
const FLOW_STOPS = Array.from({ length: 13 }, (_, i) => {
  const offset = i / 12;
  return { offset, delay: FLOW_START_MS + Math.round((offset * FLOW_TRAVEL_MS) / (1 + FLOW_BAND)) };
});

const DRAG_CLICK_THRESHOLD_PX = 5;
// A fingertip wobbles far more than a mouse between press and release --
// at the mouse's 5px, a lot of honest taps would register as tiny drags
// and select nothing.
const DRAG_TOUCH_THRESHOLD_PX = 10;
const DOUBLE_CLICK_MS = 350;
// Press-and-hold on a node expands it, the touch counterpart to double-
// click -- long enough not to fire on a slow tap, short enough not to
// feel like waiting.
export const LONG_PRESS_MS = 450;
const noBookmark = () => false;
const noDim = () => false;
const EMPTY_SET = new Set();
const EMPTY_MAP = new Map();
const DIMMED_OPACITY = 0.12;
const ZOOM_STEP = 1.3;
// How much of the dragged node's motion its direct neighbors inherit while
// dragging -- 1 would drag the whole cluster as one rigid body (no relative
// motion at all, which reads as glued together rather than linked); this
// keeps them visibly following without losing the spring-like give of the
// link force that's about to take back over once the drag ends.
const NEIGHBOR_FOLLOW = 0.55;
const ORGANIZE_MS = 450;
// A soft reheat once organized, so the layout eases into its springs.
const ORGANIZE_SETTLE_ALPHA = 0.2;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
// Zoom-based level of detail: past DETAIL_ZOOM_ENTER, nodes grow a reading +
// short definition stacked inside the bubble, below the label; below
// DETAIL_ZOOM_EXIT, they drop back to just the word/kanji. The two
// thresholds differ (rather than one shared value) so hovering right at the
// boundary doesn't flicker the detail lines in and out on every minor
// scroll -- you have to cross a small dead zone to flip state, in either
// direction.
const DETAIL_ZOOM_ENTER = 1.6;
const DETAIL_ZOOM_EXIT = 1.3;
// Short enough that a truncated reading/gloss still fits inside the grown
// bubble's chord width at its vertical offset, not just its diameter.
const DETAIL_TEXT_MAX_CHARS = 12;
// How much the bubble grows (in local graph units, so it scales with zoom
// like everything else in the graph) to make room for the extra two lines
// once detailed -- see DETAIL_LABEL_Y/READING_Y/GLOSS_Y below for how
// they're stacked inside it.
const DETAIL_RADIUS_PAD = 15;
const DETAIL_LABEL_Y = -9;
const DETAIL_READING_Y = 6;
const DETAIL_GLOSS_Y = 17;
const DETAIL_GLOSS_Y_NO_READING = 7;
// Assumed per-character advance width for the selected word's label when
// laying out kanji-path identity marks (see KANJI_MARK below) -- Japanese
// text (kanji, hiragana, katakana alike) renders at a consistent
// "full-width" box per the East Asian Width convention, unlike Latin
// text, so treating every character as equal-width is a safe
// simplification here specifically, not a general text-layout hack. Sized
// a little past the label's own 13px font-size for natural tracking.
const KANJI_MARK_GLYPH_W = 15;
const KANJI_MARK_RADIUS = 3;
// Below the label (positive y), not above it -- a small gap past the
// glyph's own bottom edge (~6.5px half-height at the label's 13px font
// size) rather than touching it.
const KANJI_MARK_OFFSET_Y = 10;

function truncate(str, max) {
  return str.length > max ? `${str.slice(0, max - 1).trimEnd()}…` : str;
}

export default function WordTreeGraph({
  graph,
  viewKey = 0,
  organizeKey = 0,
  layoutSlot = null,
  selectedId,
  onNodeClick,
  onNodeExpand,
  isBookmarked = noBookmark,
  isDimmed = noDim,
  theme,
  hintedIds = EMPTY_SET,
  colorByDifficulty = false,
  linkColorMode = "off",
  colorByKanjiPath = false,
  active = true,
}) {
  const containerRef = useRef(null);
  const svgRef = useRef(null);
  const gRef = useRef(null);
  const zoomTransformRef = useRef(zoomIdentity);
  const zoomBehaviorRef = useRef(null);
  const lastClickRef = useRef({ id: null, time: 0 });
  // Tears down the in-progress node gesture (long-press timer + window
  // listeners) -- see handleNodePointerDown. Called on unmount so a hold
  // that outlives the graph (e.g. a rotation across the mobile breakpoint
  // remounting it) can't fire a stale expand afterwards.
  const abortGestureRef = useRef(null);
  useEffect(() => () => abortGestureRef.current?.(), []);
  const [size, setSize] = useState({ width: 800, height: 600 });
  // Mirrors detailTier but read synchronously inside the zoom handler (state
  // updates are async/batched) so repeated zoom events while already past
  // the threshold don't keep calling setDetailTier and scheduling no-op
  // renders every tick.
  const detailTierRef = useRef(false);
  const [detailTier, setDetailTier] = useState(false);

  const { simNodesMapRef, simulationRef, linkDistanceRef } = useForceSimulation(
    graph,
    size.width,
    size.height,
    active,
    layoutSlot
  );

  // The view frames the whole graph once its layout has mostly settled --
  // on a new root (first load, or a search), and again after each expand,
  // which on a phone otherwise flings half the new words off-screen. The
  // simulation also places the first nodes before the container is
  // measured, so without this they can start half off-screen too. Once
  // you pan or zoom yourself it stops, until the next root or a Reset
  // (viewKey), so it never yanks the view out from under you.
  const rootId = useMemo(() => {
    for (const n of graph.nodes.values()) if (n.isRoot) return n.id;
    return null;
  }, [graph]);
  const pendingFitRef = useRef(false);
  const userMovedRef = useRef(false);
  useEffect(() => {
    pendingFitRef.current = true;
    userMovedRef.current = false;
  }, [rootId, viewKey]);
  const nodeCount = graph.nodes.size;
  useEffect(() => {
    if (!userMovedRef.current) pendingFitRef.current = true;
  }, [nodeCount]);

  // Track container size responsively.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Pan + zoom on the background.
  useEffect(() => {
    const svgEl = svgRef.current;
    const gEl = gRef.current;
    if (!svgEl || !gEl) return;
    const behavior = d3zoom()
      .scaleExtent([0.3, 3])
      .filter((event) => !event.target.closest("[data-node]"))
      .on("zoom", (event) => {
        zoomTransformRef.current = event.transform;
        if (event.sourceEvent) userMovedRef.current = true;
        select(gEl).attr("transform", event.transform.toString());
        // Labels counter-scale against zoom (see .graph-node__label in
        // App.css) so zooming out to see more of a large graph doesn't
        // shrink text into illegibility -- node/circle sizes still scale
        // normally, only the label stays a constant on-screen size. Set as
        // a CSS var mutated directly here (not React state) so panning/
        // zooming never triggers a re-render of every node just to redraw
        // text at the right size.
        gEl.style.setProperty("--zoom-inv", String(1 / event.transform.k));
        const k = event.transform.k;
        const nowDetailed = detailTierRef.current ? k >= DETAIL_ZOOM_EXIT : k >= DETAIL_ZOOM_ENTER;
        if (nowDetailed !== detailTierRef.current) {
          detailTierRef.current = nowDetailed;
          setDetailTier(nowDetailed);
        }
      });
    zoomBehaviorRef.current = behavior;
    select(svgEl).call(behavior);
    return () => select(svgEl).on(".zoom", null);
  }, []);

  // Scroll-to-zoom and drag-to-pan (wired above) work but aren't
  // discoverable on their own -- these give trackpad/mouse users an
  // explicit, visible way to do the same thing.
  function stepZoom(factor) {
    const svgEl = svgRef.current;
    if (!svgEl || !zoomBehaviorRef.current) return;
    userMovedRef.current = true; // your zoom now -- stop auto-framing
    select(svgEl).transition().duration(200).call(zoomBehaviorRef.current.scaleBy, factor);
  }

  // Frames the whole graph in the space the overlaid controls (zoom
  // buttons, legend, notes, and the rail's floating toolbar) leave clear.
  function fitToContent(duration, nodes = [...simNodesMapRef.current.values()]) {
    const svgEl = svgRef.current;
    if (!svgEl || !zoomBehaviorRef.current) return;
    const container = containerRef.current;
    const overlays = (container?.closest(".graph-panel") ?? container)?.querySelectorAll(
      ".graph-zoom-controls, .graph-legend, .graph-panel__toolbar, .graph-note, .graph-hint"
    );
    const inset = overlayInsets(
      svgEl.getBoundingClientRect(),
      [...(overlays ?? [])].map((el) => {
        const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
        // A note sits right over the nodes, which still drift a little after
        // framing and wear a ring outside their radius, so it gets more room.
        const extra = el.matches(".graph-note, .graph-hint") ? 16 : 0;
        return { left, right, top, bottom: bottom + extra, width, height };
      })
    );
    const t = fitTransform(nodes, size.width, size.height, {
      pad: {
        left: Math.max(24, inset.left),
        right: Math.max(24, inset.right),
        top: Math.max(24, inset.top),
        bottom: Math.max(24, inset.bottom),
      },
    });
    const target = t ? zoomIdentity.translate(t.x, t.y).scale(t.k) : zoomIdentity;
    select(svgEl).transition().duration(duration).call(zoomBehaviorRef.current.transform, target);
  }

  // Frames the graph now, and hands framing back to the view: later
  // expands re-frame again until you next pan or zoom.
  function resetZoom() {
    userMovedRef.current = false;
    pendingFitRef.current = false;
    fitToContent(200);
  }

  useEffect(() => {
    if (!pendingFitRef.current) return;
    if (userMovedRef.current) {
      pendingFitRef.current = false;
      return;
    }
    const sim = simulationRef.current;
    if (!sim || sim.alpha() > 0.08 || simNodesMapRef.current.size === 0) return;
    pendingFitRef.current = false;
    fitToContent(400);
  });

  // Finishes an Organize still animating, so nothing fights over a node.
  const finishOrganizeRef = useRef(null);
  useEffect(() => () => finishOrganizeRef.current?.(), [layoutSlot, viewKey]);
  // Finishing reheats the simulation, which shouldn't outlive the graph.
  useEffect(() => () => simulationRef.current?.stop(), [simulationRef]);

  // A new organizeKey (a Feeling lucky graph) organizes the graph once all of
  // its nodes have joined the simulation, after a beat so the expansions are
  // seen fanning out before they settle into place.
  const organizedKeyRef = useRef(organizeKey);
  useEffect(() => {
    if (organizeKey === organizedKeyRef.current) return;
    const sim = simNodesMapRef.current;
    if (graph.nodes.size < 2 || ![...graph.nodes.keys()].every((id) => sim.has(id))) return;
    const t = setTimeout(() => {
      organizedKeyRef.current = organizeKey;
      organize();
    }, 400);
    return () => clearTimeout(t);
    // organize is redefined every render; this reacts to the key and graph only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizeKey, graph]);

  // Moves every node to a freshly worked-out layout (see graph/organizeLayout)
  // and gives it a home there: a spring, not a pin, so the graph stays alive
  // (see createSimulation). A dragged node makes where it's dropped its home;
  // new nodes from later expansions have none. See useForceSimulation for what
  // ends it.
  function organize() {
    const sim = simulationRef.current;
    if (!sim || simNodesMapRef.current.size === 0) return;
    // Mid-drag (a keyboard press, a second input), the drag ends here: its
    // release would otherwise save positions this is about to change.
    abortGestureRef.current?.();
    finishOrganizeRef.current?.();
    track("organize");

    const targets = organizeLayout(graph, size);
    // Lengths left by old drags and bridge words would only matter once nodes
    // are let go, by which time they'd describe a layout long gone.
    for (const l of graph.links) {
      const s = typeof l.source === "object" ? l.source.id : l.source;
      const t = typeof l.target === "object" ? l.target.id : l.target;
      linkDistanceRef.current.delete(linkDistanceKey(s, t));
    }
    const linkForce = sim.force("link");
    linkForce?.links(linkForce.links());

    const moves = [];
    for (const [id, to] of targets) {
      const n = simNodesMapRef.current.get(id);
      if (!n) continue;
      n.homeX = to.x;
      n.homeY = to.y;
      moves.push({ n, from: { x: n.x, y: n.y }, to });
    }
    refreshForces(sim);
    const moveTo = (t) => {
      for (const { n, from, to } of moves) {
        if (n.homeX == null) continue; // freed mid-animation (see useForceSimulation)
        n.fx = n.x = from.x + (to.x - from.x) * t;
        n.fy = n.y = from.y + (to.y - from.y) * t;
        n.vx = 0;
        n.vy = 0;
      }
      // Ticks are what re-render the graph, so keep them coming.
      sim.alpha(Math.max(sim.alpha(), 0.05)).restart();
    };
    const arrive = () => {
      moveTo(1);
      for (const { n } of moves) {
        n.fx = null;
        n.fy = null;
      }
      sim.alpha(ORGANIZE_SETTLE_ALPHA).restart();
      finishOrganizeRef.current = null;
    };

    // The view goes to the new layout at the same pace as the nodes, and
    // framing is back with the view for later expansions, as with Reset zoom.
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    userMovedRef.current = false;
    pendingFitRef.current = false;
    fitToContent(
      reduceMotion ? 0 : ORGANIZE_MS,
      [...targets].map(([id, to]) => ({ ...graph.nodes.get(id), ...to }))
    );
    if (reduceMotion) {
      arrive();
      return;
    }

    const startedAt = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - startedAt) / ORGANIZE_MS);
      if (t < 1) {
        moveTo(easeInOut(Math.max(0, t)));
        frame = requestAnimationFrame(step);
      } else {
        arrive();
      }
    });
    finishOrganizeRef.current = () => {
      cancelAnimationFrame(frame);
      arrive();
    };
  }

  function handleNodePointerDown(e, node) {
    e.stopPropagation();
    finishOrganizeRef.current?.();
    // One gesture at a time: a second finger landing on another node mid-
    // hold doesn't start a competing drag/timer. A leftover gesture from
    // this same pointer (its release never arrived) is replaced instead, so
    // a lost event can't lock the graph.
    if (abortGestureRef.current) {
      if (abortGestureRef.current.pointerId !== e.pointerId) return;
      abortGestureRef.current();
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    // Only this pointer drives the gesture -- the move/up listeners below
    // are on window, where a second finger (the start of a pinch, a tap on
    // the background) would otherwise end the hold, count as a tap, or
    // drag the held node toward itself.
    const pointerId = e.pointerId;
    const svgRect = svgRef.current.getBoundingClientRect();
    const startClient = { x: e.clientX, y: e.clientY };
    const dragThreshold = e.pointerType === "touch" ? DRAG_TOUCH_THRESHOLD_PX : DRAG_CLICK_THRESHOLD_PX;
    let moved = false;
    // Expands in place once the hold completes, rather than waiting for
    // release, so you feel it land; the release that follows is then
    // swallowed instead of also counting as a tap (or half a double-tap).
    // Touch/pen only: a mouse user pausing before a drag shouldn't expand.
    let longPressed = false;
    const longPressTimer =
      e.pointerType === "mouse"
        ? null
        : setTimeout(() => {
            if (moved) return;
            longPressed = true;
            lastClickRef.current = { id: null, time: 0 };
            navigator.vibrate?.(10);
            onNodeClick(node.id);
            onNodeExpand?.(node.id);
          }, LONG_PRESS_MS);
    const startX = node.x;
    const startY = node.y;
    node.fx = startX;
    node.fy = startY;

    // Drag pulls the node's CHILDREN along with it too, damped by
    // NEIGHBOR_FOLLOW -- otherwise a dragged hub visibly tears away from
    // everything it's linked to before the (much weaker) link force
    // catches up. They're pinned only for the duration of the drag and
    // released at the same moment the dragged node is, so the simulation's
    // own link/charge/collision forces immediately take back over rather
    // than leaving the cluster stuck wherever the drag left it.
    //
    // Deliberately one-directional -- only children (links where this node
    // is the source, see positionCategory.js's kanji-source convention)
    // follow, never a PARENT. If dragging a word away from its kanji also
    // dragged that kanji along, the two would end up about as close as
    // they started (both having moved the same way), which is exactly the
    // "can't create lasting space from a parent" problem this whole
    // mechanism exists to fix. The parent itself is left alone during the
    // drag, but its distance is still persisted on release below -- only
    // the dragged node moved, so that final distance is exactly what the
    // drag was trying to create.
    const childIds = new Set();
    const parentIds = new Set(); // usually one, but a multi-kanji word can have several
    for (const l of graph.links) {
      const s = typeof l.source === "object" ? l.source.id : l.source;
      const t = typeof l.target === "object" ? l.target.id : l.target;
      if (s === node.id) childIds.add(t);
      else if (t === node.id) parentIds.add(s);
    }
    const children = Array.from(childIds)
      .map((id) => simNodesMapRef.current.get(id))
      .filter(Boolean)
      .map((n) => ({ n, startX: n.x, startY: n.y }));
    const parents = Array.from(parentIds)
      .map((id) => simNodesMapRef.current.get(id))
      .filter(Boolean);

    // A drag on a long-settled graph (alpha decayed to ~0) needs the
    // simulation nudged awake, or nothing re-renders while dragging -- the
    // tick handler is what schedules those re-renders (see
    // useForceSimulation), and it stops firing once alpha bottoms out.
    function wake() {
      const sim = simulationRef.current;
      if (sim) sim.alpha(Math.max(sim.alpha(), 0.3)).restart();
    }
    wake();

    // d3-force's forceLink only evaluates its distance/strength accessors
    // when .links() is (re)assigned -- it caches the results per link for
    // performance rather than re-reading them every tick. So writing a new
    // value into linkDistanceRef alone changes nothing; the link force has
    // to be handed its links again to re-bake against the updated map.
    function rebakeLinkDistances() {
      const sim = simulationRef.current;
      const linkForce = sim?.force("link");
      if (linkForce) linkForce.links(linkForce.links());
      if (sim) refreshForces(sim);
    }

    function toLocal(clientX, clientY) {
      const t = zoomTransformRef.current;
      const px = clientX - svgRect.left;
      const py = clientY - svgRect.top;
      return [(px - t.x) / t.k, (py - t.y) / t.k];
    }

    function onMove(ev) {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startClient.x;
      const dy = ev.clientY - startClient.y;
      if (!moved && Math.hypot(dx, dy) > dragThreshold) {
        moved = true;
        clearTimeout(longPressTimer);
      }
      // A tap can wobble a pixel or two; a held node would keep the difference.
      if (!moved) return;
      const [lx, ly] = toLocal(ev.clientX, ev.clientY);
      node.fx = lx;
      node.fy = ly;
      const dxTotal = lx - startX;
      const dyTotal = ly - startY;
      for (const { n, startX: nx, startY: ny } of children) {
        n.fx = nx + dxTotal * NEIGHBOR_FOLLOW;
        n.fy = ny + dyTotal * NEIGHBOR_FOLLOW;
      }
      wake();
    }

    function detach() {
      clearTimeout(longPressTimer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      abortGestureRef.current = null;
    }

    function onUp(ev) {
      if (ev.pointerId !== pointerId) return;
      detach();

      // Read every final position from fx/fy (guaranteed current -- it's
      // exactly what the last pointermove set) before nulling any of them:
      // x/y only catch up to fx/fy on the next simulation tick, so reading
      // x/y here instead could race a drag ending between animation frames.
      // Parents were never pinned, so their x/y (not fx/fy, which is null)
      // is already exactly where they are.
      const finalX = node.fx;
      const finalY = node.fy;
      const childFinals = children.map(({ n }) => ({ n, x: n.fx, y: n.fy }));
      const parentFinals = parents.map((n) => ({ n, x: n.x, y: n.y }));
      node.fx = null;
      node.fy = null;
      for (const { n } of children) {
        n.fx = null;
        n.fy = null;
      }
      // The browser took the gesture over (e.g. the start of a pinch) --
      // release the pins above, but it wasn't a tap. A long press already
      // acted; only a drag that followed it still needs saving below.
      if (ev.type === "pointercancel" || (longPressed && !moved)) return;
      if (moved) {
        // Organized nodes make where they were dropped their new home.
        for (const { n, x, y } of [{ n: node, x: finalX, y: finalY }, ...childFinals]) {
          if (n.homeX == null) continue;
          n.homeX = x;
          n.homeY = y;
        }
        // Persist the distance this drag left between the node and each of
        // its parents and children as that link's new target -- without
        // this, the link force pulls everything straight back to the
        // degree-based default the instant it's released, which is
        // exactly the "dragging can't create lasting space" problem this
        // is meant to fix.
        for (const { n, x: nx, y: ny } of [...childFinals, ...parentFinals]) {
          linkDistanceRef.current.set(linkDistanceKey(node.id, n.id), Math.hypot(finalX - nx, finalY - ny));
        }
        rebakeLinkDistances();
        wake();
        return;
      }

      // A click always just selects (shows its definition) -- it never
      // expands on its own, so you can browse without the graph growing
      // out from under you. Expanding is a deliberate second action: a
      // double-click/double-tap here, a long press (above), or the "Expand"
      // button in the dictionary panel.
      const now = Date.now();
      const isDoubleClick = lastClickRef.current.id === node.id && now - lastClickRef.current.time < DOUBLE_CLICK_MS;
      lastClickRef.current = { id: node.id, time: now };
      onNodeClick(node.id);
      if (isDoubleClick) onNodeExpand?.(node.id);
    }

    const abort = () => {
      detach();
      node.fx = null;
      node.fy = null;
      for (const { n } of children) {
        n.fx = null;
        n.fy = null;
      }
    };
    abort.pointerId = pointerId;
    abortGestureRef.current = abort;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  // Reading ref.current here is intentional: useForceSimulation's tick
  // handler schedules this exact render, and simNodesMapRef.current is the
  // live physics state (positions mutated in place by d3-force).
  // oxlint-disable-next-line react/refs
  const nodes = Array.from(simNodesMapRef.current.values());
  // oxlint-disable-next-line react/refs
  const nodesById = simNodesMapRef.current;
  // `theme` isn't read directly -- it's a dependency so this recomputes
  // the moment the theme toggles, rather than waiting for some unrelated
  // prop change (selection, expansion) to happen to trigger a re-render.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const colors = useMemo(() => readNodeColors(), [theme]);

  const selectedNode = nodesById.get(selectedId);
  // Only meaningful when the selection is a word -- a selected kanji has no
  // "component kanji" of its own to fan a path out to. useMemo here is load
  // -bearing, not just tidiness: this component re-renders on every
  // simulation tick, and reconciliation mutates existing node objects in
  // place (see useForceSimulation) rather than replacing them, so
  // `selectedNode`'s reference is stable across ticks unless the selection
  // itself changes -- without the memo, a fresh Map would be allocated
  // every tick regardless.
  const kanjiPathColors = useMemo(
    () =>
      colorByKanjiPath && selectedNode?.type === "word"
        ? kanjiPathColorMap(selectedNode.word, colors.kanjiPath)
        : EMPTY_MAP,
    [colorByKanjiPath, selectedNode, colors]
  );

  return (
    <div ref={containerRef} className="graph-container">
      <div className="graph-zoom-controls icon-toolbar icon-toolbar--vertical">
        <button
          type="button"
          className="icon-toolbar__btn"
          onClick={organize}
          title="Organize graph"
          aria-label="Organize graph"
          data-tutorial="graph-organize-btn"
        >
          <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
            <circle cx="12" cy="5.5" r="2.4" />
            <circle cx="5.5" cy="18.5" r="2.4" />
            <circle cx="18.5" cy="18.5" r="2.4" />
            <path d="M12 8v3.5M12 11.5H5.5V16M12 11.5h6.5V16" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-toolbar__btn"
          onClick={() => stepZoom(ZOOM_STEP)}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
            <line x1="12" y1="5" x2="12" y2="19" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            <line x1="5" y1="12" x2="19" y2="12" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-toolbar__btn"
          onClick={() => stepZoom(1 / ZOOM_STEP)}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
            <line x1="5" y1="12" x2="19" y2="12" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        </button>
        <button type="button" className="icon-toolbar__btn" onClick={resetZoom} title="Reset zoom" aria-label="Reset zoom">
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
      <svg ref={svgRef} width={size.width} height={size.height}>
        <defs>
          {/* Mounts in the same render as the selected node's glow, so their
              animations start together and stay in step. */}
          {selectedNode && (
            <linearGradient key={selectedId} id={FLOW_STOPS_ID}>
              {FLOW_STOPS.map(({ offset, delay }) => (
                <stop key={offset} offset={offset} className="graph-link-flow__stop" style={{ animationDelay: `${delay}ms` }} />
              ))}
            </linearGradient>
          )}
        </defs>
        <g ref={gRef}>
          <g className="links">
            {graph.links.map((l, i) => {
              const s = nodesById.get(typeof l.source === "object" ? l.source.id : l.source);
              const t = nodesById.get(typeof l.target === "object" ? l.target.id : l.target);
              if (!s || !t) return null;
              // Only a kanji revealing its sibling words (not the reverse --
              // a word revealing its own component kanji) has a meaningful
              // "position" or "reading" role -- see positionCategory.js,
              // readingType.js and useForceSimulation. The two are mutually
              // exclusive modes of the same Filters -> "Link coloring"
              // control (see GraphPanel's showReadingLegend/
              // showPositionLegend), never stacked.
              const isKanjiToWord = s.type === "kanji" && t.type === "word";
              const readingCategory =
                linkColorMode === "reading" && isKanjiToWord ? (t.kanjiReadingTypes?.[s.char] ?? "unknown") : null;
              const posCategory =
                linkColorMode === "position" && isKanjiToWord ? kanjiPositionCategory(t.word, s.char) : null;
              const linkClass = readingCategory
                ? ` graph-link--reading-${readingCategory}`
                : posCategory
                  ? ` graph-link--pos-${posCategory}`
                  : "";
              // A word<->kanji link can point either way depending on which
              // side was expanded first (expandWord: word->kanji;
              // expandKanji: kanji->word -- see graph/buildGraph.js), so
              // this checks both directions rather than assuming
              // isKanjiToWord's kanji-reveals-word orientation. Wins over
              // linkClass above via inline style (set below), not by
              // fighting it for a class name.
              const pathChar =
                colorByKanjiPath && s.id === selectedId && t.type === "kanji" && kanjiPathColors.has(t.char)
                  ? t.char
                  : colorByKanjiPath && t.id === selectedId && s.type === "kanji" && kanjiPathColors.has(s.char)
                    ? s.char
                    : null;
              const pathColor = pathChar ? kanjiPathColors.get(pathChar) : null;
              // The selected node's own lines stand out, so you can follow
              // them through a busy graph (a shared word's to each parent).
              const incident = s.id === selectedId || t.id === selectedId ? " graph-link--incident" : "";
              // A link runs from however it was first revealed, so whichever
              // way round the selected node is, flow still heads away from it.
              const towardSource = t.id === selectedId;
              const flowId = `graph-flow-${i}`;
              const flowGradient = incident && (
                <linearGradient
                  id={flowId}
                  href={`#${FLOW_STOPS_ID}`}
                  gradientUnits="userSpaceOnUse"
                  x1={towardSource ? t.x : s.x}
                  y1={towardSource ? t.y : s.y}
                  x2={towardSource ? s.x : t.x}
                  y2={towardSource ? s.y : t.y}
                />
              );
              // Meaning-mode links (word -> related word) are wavy, so they
              // read apart from straight kanji links by shape alone, without
              // spending a hue or a dash pattern (both already mean something
              // here).
              if (l.kind === "semantic") {
                const d = wavyLinkPath(s.x, s.y, t.x, t.y);
                return (
                  <Fragment key={`${s.id}~>${t.id}`}>
                    <path
                      d={d}
                      fill="none"
                      vectorEffect="non-scaling-stroke"
                      className={`graph-link graph-link--semantic${incident}`}
                    />
                    {incident && (
                      <>
                        {flowGradient}
                        <path d={d} stroke={`url(#${flowId})`} className="graph-link-flow" />
                      </>
                    )}
                  </Fragment>
                );
              }
              return (
                <Fragment key={`${s.id}->${t.id}`}>
                  <line
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    vectorEffect="non-scaling-stroke"
                    className={`graph-link${linkClass}${incident}${
                      pathColor ? ` graph-link--kanji-path${towardSource ? " graph-link--kanji-path-reverse" : ""}` : ""
                    }`}
                    style={pathColor ? { stroke: pathColor } : undefined}
                  />
                  {/* A kanji-path link is flowing already. */}
                  {incident && !pathColor && (
                    <>
                      {flowGradient}
                      <line x1={s.x} y1={s.y} x2={t.x} y2={t.y} stroke={`url(#${flowId})`} className="graph-link-flow" />
                    </>
                  )}
                </Fragment>
              );
            })}
          </g>
          <g className="nodes">
            {nodes.map((node) => {
              const r = nodeRadius(node);
              const selected = node.id === selectedId;
              const label = node.type === "kanji" ? node.char : node.word;
              // Study status deliberately doesn't change how a node looks --
              // the graph is for discovery; Anki (and the dictionary
              // panel's status chip) carry learning. Only an explicit
              // filter dims a node.
              const dimmed = !node.isRoot && isDimmed(node);
              const opacity = dimmed ? DIMMED_OPACITY : 1;
              // JLPT difficulty now fills the WHOLE node rather than just a
              // ring around it -- see DESIGN.md's Color section/Decisions
              // Log, 2026-09-12. Node size already distinguishes kanji from
              // word regardless of fill color (see layout.js's nodeRadius),
              // so the fill channel is free to carry difficulty instead of
              // type once a user asks for it. The root already carries
              // --accent as its whole identity, so it's excluded the same
              // as before.
              const difficultyColor =
                colorByDifficulty && !node.isRoot && node.jlptBucket ? nodeDifficultyColor(node, colors) : null;
              const resolvedFill = difficultyColor ?? nodeFill(node, { root: node.isRoot, colors });
              // The ring channel is now exclusively the kanji-path highlight
              // -- difficulty no longer contends for it (it has its own
              // full-fill channel above), so there's nothing left to
              // arbitrate between here.
              const pathRingColor = node.type === "kanji" ? kanjiPathColors.get(node.char) : null;
              // Only computed when detailTier is on -- this render runs on
              // every simulation tick, so doing this unconditionally would
              // mean parsing reading/gloss for every node on every frame
              // even when nothing is ever going to show it.
              const { reading, gloss } = detailTier ? nodeDetailText(node) : { reading: "", gloss: "" };
              const hasDetail = detailTier && (reading || gloss);
              // Marks sit below the label, and hasDetail already stacks a
              // reading + gloss line down there -- rather than push marks
              // even further down (extending past the bubble's own
              // detail-tier padding), they just don't show once there's
              // more detail on screen than the label alone.
              const showKanjiMarks = selected && node.type === "word" && !hasDetail && kanjiPathColors.size > 0;
              const labelChars = showKanjiMarks ? Array.from(label) : null;
              // The bubble itself grows to hold the extra two lines rather
              // than spilling them outside its edge -- displayR (not r)
              // drives everything drawn against this node from here down.
              const displayR = hasDetail ? r + DETAIL_RADIUS_PAD : r;
              return (
                <g
                  key={node.id}
                  data-node
                  transform={`translate(${node.x},${node.y})`}
                  onPointerDown={(e) => handleNodePointerDown(e, node)}
                  // Android fires contextmenu on a long press -- the hold
                  // already means "expand" here.
                  onContextMenu={(e) => e.preventDefault()}
                  className={`graph-node graph-node--${node.type}${selected ? " is-selected" : ""}${
                    node.isRoot ? " is-root" : ""
                  }${hintedIds.has(node.id) ? " graph-node--hint" : ""}${
                    pathRingColor ? " graph-node--kanji-path-target" : ""
                  }`}
                  style={pathRingColor ? { opacity, "--node-ring-stroke": pathRingColor } : { opacity }}
                >
                  <g className="graph-node__pop">
                    {!node.expanded && <title>Double-click or press and hold to reveal more</title>}
                    {/* Selection is a soft blurred glow behind the node
                        rather than an outline ring -- a real Gaussian blur
                        (CSS filter, not a radial-gradient falloff), so it
                        reads as a soft bloom instead of a flat tinted
                        disc. Sized close to the node (not a large fixed
                        pad) so it stays a "backlit" glow around THIS node
                        rather than ballooning out far enough to visibly
                        tint a neighboring link line. Drawn first so
                        everything else (fill, rings, label) paints over
                        it; pointer-events: none keeps its larger, blurred
                        circle from enlarging the node's actual click
                        target. */}
                    {selected && (
                      <circle
                        r={displayR * 1.15}
                        className="graph-node__select-glow"
                        style={{ "--select-glow-color": resolvedFill }}
                        pointerEvents="none"
                      />
                    )}
                    <circle
                      r={displayR}
                      className="graph-node__fill"
                      fill={resolvedFill}
                      vectorEffect="non-scaling-stroke"
                    />
                    {!node.expanded && (
                      <circle
                        r={displayR + 5}
                        className="graph-node__expand-ring"
                        fill="none"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    {/* Deliberately always plain white glyph fill, even
                        for a kanji-path-highlighted selection -- an
                        earlier version recolored each kanji glyph itself,
                        but that put the color directly on top of the
                        node's own fill (--accent or --node-word), and
                        measured contrast there was ~1-2:1 for every
                        kanji-path hue against either -- effectively
                        unreadable. Instead, when this word is selected and
                        kanji-path highlighting is on, each kanji gets a
                        small solid-colored dot below it (see
                        graph-node__kanji-mark below), same idea as the
                        existing group-membership dot: a background-
                        colored ring cuts a crisp edge around the fill
                        regardless of what it's sitting on, so the dot
                        doesn't need to independently clear a contrast bar
                        against the node's own fill the way text would.
                        Laid out with explicit per-character x
                        (KANJI_MARK_GLYPH_W) rather than letting the string
                        flow normally, so each mark's position is computed
                        from the exact same model as the characters it
                        points at instead of trying to measure real
                        rendered glyph positions. */}
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      y={hasDetail ? DETAIL_LABEL_Y : 0}
                      className="graph-node__label"
                      style={{ transform: "scale(var(--zoom-inv, 1))" }}
                    >
                      {showKanjiMarks
                        ? labelChars.map((ch, i) => (
                            <tspan key={i} x={charOffsetX(i, labelChars.length, KANJI_MARK_GLYPH_W)}>
                              {ch}
                            </tspan>
                          ))
                        : label}
                    </text>
                    {showKanjiMarks && (
                      <g style={{ transform: "scale(var(--zoom-inv, 1))" }}>
                        {labelChars.map((ch, i) => {
                          const markColor = kanjiPathColors.get(ch);
                          if (!markColor) return null;
                          return (
                            <circle
                              key={i}
                              className="graph-node__kanji-mark"
                              cx={charOffsetX(i, labelChars.length, KANJI_MARK_GLYPH_W)}
                              cy={KANJI_MARK_OFFSET_Y}
                              r={KANJI_MARK_RADIUS}
                              style={{ fill: markColor }}
                            />
                          );
                        })}
                      </g>
                    )}
                    {hasDetail && (
                      <>
                        {reading && (
                          <text textAnchor="middle" y={DETAIL_READING_Y} className="graph-node__detail">
                            {truncate(reading, DETAIL_TEXT_MAX_CHARS)}
                          </text>
                        )}
                        {gloss && (
                          <text
                            textAnchor="middle"
                            y={reading ? DETAIL_GLOSS_Y : DETAIL_GLOSS_Y_NO_READING}
                            className="graph-node__detail graph-node__detail--gloss"
                          >
                            {truncate(gloss, DETAIL_TEXT_MAX_CHARS)}
                          </text>
                        )}
                      </>
                    )}
                    {node.type === "word" && isBookmarked(node.word) && (
                      <circle cx={displayR * 0.68} cy={-displayR * 0.68} r={4.5} className="graph-node__group-dot" />
                    )}
                  </g>
                </g>
              );
            })}
          </g>
        </g>
      </svg>
    </div>
  );
}
