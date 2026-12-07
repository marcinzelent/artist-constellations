import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  forceSimulation,
  forceLink,
  forceManyBody,
  forceCenter,
  forceCollide,
  forceX,
  forceY,
  type Simulation,
  type SimulationNodeDatum,
  type SimulationLinkDatum,
} from "d3-force";
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { select } from "d3-selection";
import "d3-transition";
import {
  getKindMeta,
  getReasonMeta,
  getSceneMeta,
  strokeDashForPattern,
  type GraphData,
  type KindMeta,
  type Link,
  type ReasonMeta,
  type SceneMeta,
} from "../types";
import { computeNodeYears, datasetYearBounds, linkScore, strengthLevel, STRENGTH_LABELS } from "../graph";
import {
  computeIsolatedRadialPositions,
  computeLabelPlacements,
  computeLeafTierOffsets,
  computeLinkLabelPlacements,
  computeNodeStats,
  computeSceneAnchors,
  computeSceneClusters,
  computeTimelineGeometry,
  dominantReasonForLink,
  initializeForcePositions,
  nodeRadius,
} from "../layout";

interface SimNode extends SimulationNodeDatum {
  id: string;
}
interface SimLink extends SimulationLinkDatum<SimNode> {
  id: string;
  score: number;
}

export type LayoutMode = "force" | "timeline";
export type ColorMode = "kind" | "scene" | "distance";

interface Props {
  data: GraphData;
  datasetKey: number;
  kindMap: Record<string, KindMeta>;
  sceneMap: Record<string, SceneMeta>;
  reasonMap: Record<string, ReasonMeta>;
  visibleLinks: Link[];
  /** Links used for node size and connection counts (includes folded nodes' links). */
  statsLinks?: Link[];
  /** Hubs with foldable members: how many are folded out of how many. */
  foldBadges?: Map<string, { hidden: number; total: number }>;
  onToggleFold?: (hubId: string) => void;
  selectedNode: string | null;
  selectedLink: string | null;
  pathNodes: string[];
  pathLinks: string[];
  distances: Map<string, number> | null;
  colorMode: ColorMode;
  layoutMode: LayoutMode;
  onChangeLayoutMode: (m: LayoutMode) => void;
  onChangeColorMode: (c: ColorMode) => void;
  onSelectNode: (id: string | null) => void;
  onSelectLink: (id: string | null) => void;
  focusRequest: { id: string; n: number } | null;
  zoomCommand?: { action: "in" | "out" | "fit"; n: number } | null;
}

function linkControlPoint(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  idx: number,
  isTimeline: boolean,
  isIsolatedChord: boolean
): { curved: boolean; cx: number; cy: number } {
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy) || 1;

  if (isTimeline && Math.abs(dy) < 38 && dist > 60) {
    const sign = idx % 2 === 0 ? -1 : 1;
    const arch = sign * Math.min(48, dist * 0.14);
    return { curved: true, cx: mx, cy: my + arch };
  }

  if (isIsolatedChord) {
    // Bow neighbor-to-neighbor chords slightly away from center (0, 0) so they avoid crossing the hub
    const mLen = Math.hypot(mx, my);
    const push = Math.min(75, dist * 0.25);
    if (mLen > 1) {
      return { curved: true, cx: mx + (mx / mLen) * push, cy: my + (my / mLen) * push };
    }
    return { curved: true, cx: mx - (dy / dist) * push, cy: my + (dx / dist) * push };
  }

  return { curved: false, cx: mx, cy: my };
}

function simEndpointId(v: string | number | SimNode): string {
  return typeof v === "object" ? v.id : String(v);
}

function quadPoint(ax: number, ay: number, cx: number, cy: number, bx: number, by: number, t: number): [number, number] {
  const u = 1 - t;
  return [u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by];
}

export default function GraphCanvas({
  data,
  datasetKey,
  kindMap,
  sceneMap,
  reasonMap,
  visibleLinks,
  statsLinks,
  foldBadges,
  onToggleFold,
  selectedNode,
  selectedLink,
  pathNodes,
  pathLinks,
  distances,
  colorMode,
  layoutMode,
  onChangeLayoutMode,
  onChangeColorMode,
  onSelectNode,
  onSelectLink,
  focusRequest,
  zoomCommand,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const posRef = useRef<Map<string, SimNode>>(new Map());
  const forceCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const lastLayoutRef = useRef<LayoutMode>(layoutMode);
  const nodeElemRef = useRef<Map<string, SVGGElement>>(new Map());
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity);
  const transformRef = useRef<ZoomTransform>(zoomIdentity);
  const [, setTick] = useState(0);
  const rafRef = useRef<number | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const [isolated, setIsolated] = useState(false);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const dragRef = useRef<{ id: string; moved: boolean; sx: number; sy: number } | null>(null);

  const hasPath = pathLinks.length > 0;
  const effectiveIsolated = isolated && Boolean(selectedNode || hasPath);

  // Automatically clear isolate toggle when selection/path clears
  useEffect(() => {
    if (!selectedNode && !hasPath) {
      setIsolated(false);
    }
  }, [selectedNode, hasPath]);

  // Weighted strength per node, degree count & adjacency
  const nodeStats = useMemo(
    () => computeNodeStats(statsLinks ?? visibleLinks, reasonMap),
    [statsLinks, visibleLinks, reasonMap]
  );

  const radius = useCallback(
    (id: string) => nodeRadius(nodeStats.strength.get(id) ?? 0),
    [nodeStats.strength]
  );

  // Timeline coordinates computation with proportional scene lanes
  const [minYear, maxYear] = useMemo(() => datasetYearBounds(data), [data]);
  const nodeYears = useMemo(() => computeNodeYears(data), [data]);
  const sceneKeys = useMemo(() => {
    const keys = Object.keys(sceneMap);
    return keys.length ? keys : ["default"];
  }, [sceneMap]);

  const timelineGeo = useMemo(
    () => computeTimelineGeometry(data.nodes, sceneKeys, minYear, maxYear),
    [data.nodes, sceneKeys, minYear, maxYear]
  );

  // Resize observer
  useEffect(() => {
    const el = svgRef.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Zoom behavior
  useEffect(() => {
    const svg = select(svgRef.current!);
    const z = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 4])
      .filter((ev: Event) => {
        const t = ev.target as Element;
        if (ev.type !== "wheel" && t.closest?.(".gnode")) return false;
        return !(ev as MouseEvent).button;
      })
      .on("zoom", (ev) => {
        transformRef.current = ev.transform;
        setTransform(ev.transform);
      });
    zoomRef.current = z;
    svg.call(z).on("dblclick.zoom", null);
    return () => {
      svg.on(".zoom", null);
    };
  }, []);

  const isolatedPositions = useMemo(() => {
    if (!effectiveIsolated || !selectedNode || hasPath || layoutMode !== "force") return null;
    return computeIsolatedRadialPositions(selectedNode, data.nodes, visibleLinks, nodeStats, reasonMap);
  }, [effectiveIsolated, selectedNode, hasPath, layoutMode, data.nodes, visibleLinks, nodeStats, reasonMap]);

  const activePositions: Map<string, { x?: number; y?: number }> = isolatedPositions ?? posRef.current;

  // Subset of nodes when Isolate mode is active
  const isolatedNodeSet = useMemo(() => {
    if (!effectiveIsolated) return null;
    if (hasPath) return new Set(pathNodes);
    if (selectedNode) {
      const s = new Set<string>([selectedNode]);
      for (const l of visibleLinks) {
        if (l.source === selectedNode || l.target === selectedNode) {
          s.add(l.source);
          s.add(l.target);
        }
      }
      return s;
    }
    return null;
  }, [effectiveIsolated, hasPath, pathNodes, selectedNode, visibleLinks]);

  const fitAll = useCallback(
    (animate = true, only?: Set<string>) => {
      const sourceMap = isolatedPositions ?? posRef.current;
      const keep = only ?? isolatedNodeSet;
      const pts: { x?: number; y?: number }[] = [];
      for (const [id, p] of sourceMap) {
        if (keep && !keep.has(id)) continue;
        pts.push(p);
      }
      if (!pts.length || !zoomRef.current || size.w < 10 || size.h < 10) return;
      const xs = pts.map((p) => p.x ?? 0);
      const ys = pts.map((p) => p.y ?? 0);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const pad = keep ? 220 : 160;
      const spanX = Math.max(180, x1 - x0 + pad);
      const spanY = Math.max(180, y1 - y0 + pad);
      const k = Math.max(0.08, Math.min(1.45, 0.86 / Math.max(spanX / size.w, spanY / size.h)));
      const target = zoomIdentity
        .translate(size.w / 2 - ((x0 + x1) / 2) * k, size.h / 2 - ((y0 + y1) / 2) * k)
        .scale(k);
      const sel = select(svgRef.current!);
      if (animate) sel.transition().duration(500).call(zoomRef.current.transform, target);
      else sel.call(zoomRef.current.transform, target);
    },
    [isolatedPositions, isolatedNodeSet, size.w, size.h]
  );

  const framedPathRef = useRef<string[]>([]);
  framedPathRef.current = hasPath && !effectiveIsolated ? pathNodes : [];

  const zoomBy = useCallback((f: number) => {
    if (!zoomRef.current || !svgRef.current) return;
    select(svgRef.current).transition().duration(220).call(zoomRef.current.scaleBy, f);
  }, []);

  // Respond to external zoom commands (keyboard shortcuts)
  useEffect(() => {
    if (!zoomCommand) return;
    if (zoomCommand.action === "in") zoomBy(1.28);
    else if (zoomCommand.action === "out") zoomBy(1 / 1.28);
    else if (zoomCommand.action === "fit") fitAll(true);
  }, [zoomCommand, zoomBy, fitAll]);

  const lastDatasetKey = useRef(datasetKey);

  // Simulation with hub-aware spacing, scene cohesion, and rAF-throttled ticks
  useEffect(() => {
    const isNewDataset = lastDatasetKey.current !== datasetKey;
    const prevLayout = lastLayoutRef.current;
    const layoutChanged = prevLayout !== layoutMode;
    lastDatasetKey.current = datasetKey;
    lastLayoutRef.current = layoutMode;

    if (isNewDataset) {
      forceCacheRef.current.clear();
    } else if (layoutChanged && prevLayout === "force") {
      const snap = new Map<string, { x: number; y: number }>();
      for (const [id, p] of posRef.current) {
        if (p.x !== undefined && p.y !== undefined) snap.set(id, { x: p.x, y: p.y });
      }
      forceCacheRef.current = snap;
    }

    const old = isNewDataset ? new Map<string, SimNode>() : posRef.current;
    const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
    const stats = computeNodeStats(data.links, reasonMap);
    const sceneAnchors = computeSceneAnchors(data.nodes);
    const leafTiers = computeLeafTierOffsets(data.nodes, stats);

    let nodes: SimNode[];
    if (layoutMode === "timeline") {
      nodes = data.nodes.map((n, idx) => {
        const initX = timelineGeo.yearToX(nodeYears.get(n.id) ?? minYear) + ((idx % 5) - 2) * 4;
        const initY = timelineGeo.sceneToY(n.scene) + (((idx * 7) % 11) - 5) * 6;
        return { id: n.id, x: initX, y: initY };
      });
    } else {
      const seedMap = layoutChanged && forceCacheRef.current.size > 0 ? forceCacheRef.current : old;
      const initPos = initializeForcePositions(data.nodes, stats, sceneAnchors, leafTiers, seedMap);
      nodes = data.nodes.map((n) => {
        const p = initPos.get(n.id) ?? { x: 0, y: 0 };
        return { id: n.id, x: p.x, y: p.y };
      });
    }

    const map = new Map(nodes.map((n) => [n.id, n]));
    posRef.current = map;

    const links: SimLink[] = data.links
      .filter((l) => map.has(l.source) && map.has(l.target))
      .map((l) => ({ id: l.id, source: l.source, target: l.target, score: linkScore(l, reasonMap) }));

    const scheduleRender = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setTick((t) => t + 1);
      });
    };

    const sim = forceSimulation<SimNode>(nodes);
    const hasMultipleScenes = sceneAnchors.size > 1;

    if (layoutMode === "timeline") {
      sim
        .force(
          "link",
          forceLink<SimNode, SimLink>(links)
            .id((d) => d.id)
            .distance(85)
            .strength(0.05)
        )
        .force("charge", forceManyBody().strength(-110).distanceMax(240))
        .force(
          "x",
          forceX<SimNode>((d) => timelineGeo.yearToX(nodeYears.get(d.id) ?? minYear)).strength(0.86)
        )
        .force(
          "y",
          forceY<SimNode>((d) => timelineGeo.sceneToY(nodeById.get(d.id)?.scene)).strength(0.72)
        )
        .force("collide", forceCollide<SimNode>().radius((d) => radius(d.id) + 14).iterations(2))
        .alpha(0.85);
    } else {
      sim
        .force(
          "link",
          forceLink<SimNode, SimLink>(links)
            .id((d) => d.id)
            .distance((l) => {
              const sId = simEndpointId(l.source);
              const tId = simEndpointId(l.target);
              const degA = stats.count.get(sId) ?? 1;
              const degB = stats.count.get(tId) ?? 1;
              const maxD = Math.max(degA, degB);
              const minD = Math.min(degA, degB);
              const base = 112 - strengthLevel(l.score) * 6;
              if (minD === 1) {
                const leafId = degA === 1 ? sId : tId;
                const tier = leafTiers.get(leafId) ?? 0;
                return base + Math.min(130, Math.max(0, maxD - 3) * 3.4) + tier;
              }
              return base + Math.min(170, Math.sqrt(degA + degB) * 16);
            })
            .strength((l) => {
              const sId = simEndpointId(l.source);
              const tId = simEndpointId(l.target);
              const minD = Math.min(stats.count.get(sId) ?? 1, stats.count.get(tId) ?? 1);
              return minD === 1 ? 0.72 : 0.3 + strengthLevel(l.score) * 0.08;
            })
        )
        .force(
          "charge",
          forceManyBody<SimNode>()
            .strength((d) => {
              const deg = stats.count.get(d.id) ?? 1;
              return deg === 1 ? -190 : -380 - Math.min(1800, deg * 40);
            })
            .distanceMax(460)
        )
        .force("center", forceCenter(0, 0))
        .force(
          "x",
          forceX<SimNode>((d) => {
            if (!hasMultipleScenes || (stats.count.get(d.id) ?? 0) === 1) return 0;
            const sc = nodeById.get(d.id)?.scene;
            return (sc && sceneAnchors.get(sc)?.[0]) || 0;
          }).strength((d) => ((stats.count.get(d.id) ?? 0) === 1 ? 0.0 : hasMultipleScenes ? 0.04 : 0.035))
        )
        .force(
          "y",
          forceY<SimNode>((d) => {
            if (!hasMultipleScenes || (stats.count.get(d.id) ?? 0) === 1) return 0;
            const sc = nodeById.get(d.id)?.scene;
            return (sc && sceneAnchors.get(sc)?.[1]) || 0;
          }).strength((d) => ((stats.count.get(d.id) ?? 0) === 1 ? 0.0 : hasMultipleScenes ? 0.04 : 0.035))
        )
        .force("collide", forceCollide<SimNode>().radius((d) => radius(d.id) + 23).iterations(2))
        .alpha(old.size && !layoutChanged ? 0.45 : 0.9);
    }

    if (nodes.length > 0 && (isNewDataset || old.size === 0 || layoutChanged)) {
      const preTicks = layoutMode === "timeline" ? 75 : 105;
      for (let i = 0; i < preTicks; i++) sim.tick();
      setTick((t) => t + 1);
    }

    sim.on("tick", scheduleRender);
    simRef.current = sim;
    return () => {
      sim.stop();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [data, datasetKey, reasonMap, layoutMode, timelineGeo, nodeYears, minYear, radius]);

  // Fit viewport when dataset or layout mode changes
  useEffect(() => {
    if (!data.nodes.length || !zoomRef.current || size.w < 10) return;
    // A shared path link loads with a path already traced: frame it, not the whole graph.
    const timer = setTimeout(() => {
      const path = framedPathRef.current;
      fitAll(true, path.length ? new Set(path) : undefined);
    }, 160);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetKey, layoutMode, size.w > 10]);

  const prevIsolatedRef = useRef(false);

  // Fit viewport when toggling Isolate mode, changing selection while Isolated, or exiting Isolate
  useEffect(() => {
    const wasIsolated = prevIsolatedRef.current;
    prevIsolatedRef.current = effectiveIsolated;
    if (!zoomRef.current || size.w < 10) return;

    if (effectiveIsolated) {
      const t = setTimeout(() => fitAll(true), 40);
      return () => clearTimeout(t);
    }

    if (wasIsolated) {
      if (selectedNode) {
        const p = posRef.current.get(selectedNode);
        if (p && p.x !== undefined && p.y !== undefined) {
          const k = Math.min(1.1, Math.max(0.7, transformRef.current.k));
          select(svgRef.current!)
            .transition()
            .duration(500)
            .call(
              zoomRef.current.transform,
              zoomIdentity.translate(size.w / 2 - p.x * k, size.h / 2 - p.y * k).scale(k)
            );
          return;
        }
      }
      const t = setTimeout(() => fitAll(true), 40);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveIsolated, selectedNode, pathNodes.join(",")]);

  // Frame a traced path (Isolate mode frames it in the effect above)
  useEffect(() => {
    if (!hasPath || effectiveIsolated || !zoomRef.current || size.w < 10) return;
    const t = setTimeout(() => fitAll(true, new Set(pathNodes)), 40);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathNodes.join(","), effectiveIsolated]);

  // Focus on a node (skipped when Isolate mode auto-frames the ego graph)
  useEffect(() => {
    if (!focusRequest || !zoomRef.current || effectiveIsolated) return;
    const p = posRef.current.get(focusRequest.id);
    if (!p) return;
    const k = Math.max(transformRef.current.k, 1.05);
    select(svgRef.current!)
      .transition()
      .duration(550)
      .call(
        zoomRef.current.transform,
        zoomIdentity.translate(size.w / 2 - (p.x ?? 0) * k, size.h / 2 - (p.y ?? 0) * k).scale(k)
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  // Export SVG / PNG handler
  const exportImage = useCallback(
    async (format: "svg" | "png") => {
      const svgEl = svgRef.current;
      if (!svgEl) return;
      const clone = svgEl.cloneNode(true) as SVGSVGElement;
      const w = Math.max(800, size.w);
      const h = Math.max(600, size.h);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(w));
      clone.setAttribute("height", String(h));
      clone.setAttribute("viewBox", `0 0 ${w} ${h}`);

      const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      bg.setAttribute("width", "100%");
      bg.setAttribute("height", "100%");
      bg.setAttribute("fill", "#0b0b12");
      clone.insertBefore(bg, clone.firstChild);

      const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
      styleEl.textContent = `text { font-family: Inter, ui-sans-serif, system-ui, sans-serif; }`;
      clone.insertBefore(styleEl, clone.firstChild);

      const xml = new XMLSerializer().serializeToString(clone);
      const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });

      if (format === "svg") {
        const url = URL.createObjectURL(svgBlob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "artist-constellations-graph.svg";
        a.click();
        URL.revokeObjectURL(url);
        return;
      }

      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        const scale = 2;
        const canvas = document.createElement("canvas");
        canvas.width = w * scale;
        canvas.height = h * scale;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.scale(scale, scale);
          ctx.fillStyle = "#0b0b12";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob((pngBlob) => {
            if (!pngBlob) return;
            const pngUrl = URL.createObjectURL(pngBlob);
            const a = document.createElement("a");
            a.href = pngUrl;
            a.download = "artist-constellations-graph.png";
            a.click();
            URL.revokeObjectURL(pngUrl);
          }, "image/png");
        }
        URL.revokeObjectURL(url);
      };
      img.src = url;
    },
    [size.w, size.h]
  );

  const toWorld = (cx: number, cy: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const t = transformRef.current;
    return [(cx - rect.left - t.x) / t.k, (cy - rect.top - t.y) / t.k];
  };

  const onNodeDown = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    dragRef.current = { id, moved: false, sx: e.clientX, sy: e.clientY };
  };
  const onNodeMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    if (isolatedPositions) {
      d.moved = true;
      return;
    }
    if (!d.moved) simRef.current?.alphaTarget(0.25).restart();
    d.moved = true;
    const p = posRef.current.get(d.id);
    if (!p) return;
    const [x, y] = toWorld(e.clientX, e.clientY);
    p.fx = x;
    p.fy = y;
  };
  const onNodeUp = (id: string) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    const p = posRef.current.get(id);
    if (!isolatedPositions) simRef.current?.alphaTarget(0);
    if (d.moved && !isolatedPositions) {
      if (p) {
        p.fx = null;
        p.fy = null;
      }
    } else if (!d.moved) {
      onSelectNode(selectedNode === id ? null : id);
    }
  };

  // Keyboard navigation between connected neighbors
  const onNodeKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelectNode(selectedNode === id ? null : id);
      return;
    }
    const dirMap: Record<string, [number, number]> = {
      ArrowRight: [1, 0],
      ArrowLeft: [-1, 0],
      ArrowDown: [0, 1],
      ArrowUp: [0, -1],
    };
    const dir = dirMap[e.key];
    if (!dir) return;
    e.preventDefault();
    const curPos = activePositions.get(id);
    if (!curPos) return;

    const neighbors = visibleLinks
      .filter((l) => l.source === id || l.target === id)
      .map((l) => (l.source === id ? l.target : l.source));
    const candidates = neighbors.length > 0 ? neighbors : data.nodes.map((n) => n.id).filter((nid) => nid !== id);

    let bestId: string | null = null;
    let bestScore = -Infinity;
    for (const cid of candidates) {
      if (isolatedNodeSet && !isolatedNodeSet.has(cid)) continue;
      const cp = activePositions.get(cid);
      if (!cp) continue;
      const dx = (cp.x ?? 0) - (curPos.x ?? 0);
      const dy = (cp.y ?? 0) - (curPos.y ?? 0);
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const dot = (dx * dir[0] + dy * dir[1]) / len;
      if (dot > 0.2) {
        const score = dot / Math.sqrt(len);
        if (score > bestScore) {
          bestScore = score;
          bestId = cid;
        }
      }
    }
    if (bestId) {
      onSelectNode(bestId);
      nodeElemRef.current.get(bestId)?.focus();
    }
  };

  // Highlight logic (in Isolate mode, keep hovered node's highlight soft so sibling labels don't vanish)
  const pathNodeSet = new Set(pathNodes);
  const pathLinkSet = new Set(pathLinks);
  const focus = effectiveIsolated && selectedNode && !hasPath ? selectedNode : hover ?? selectedNode;
  const neighborSet = new Set<string>();
  const focusLinks = new Set<string>();
  if (focus) {
    neighborSet.add(focus);
    for (const l of visibleLinks) {
      if (l.source === focus || l.target === focus) {
        neighborSet.add(l.source);
        neighborSet.add(l.target);
        focusLinks.add(l.id);
      }
    }
  }

  const hoverFocusLinks = new Set<string>();
  if (effectiveIsolated && hover && hover !== focus) {
    for (const l of visibleLinks) {
      if (l.source === hover || l.target === hover) {
        hoverFocusLinks.add(l.id);
      }
    }
  }

  const dimmedNodes = new Set<string>();
  for (const n of data.nodes) {
    const dim = hasPath
      ? !pathNodeSet.has(n.id) && !(hover && neighborSet.has(n.id))
      : focus
        ? !neighborSet.has(n.id)
        : false;
    if (dim) dimmedNodes.add(n.id);
  }

  const dimmedLinks = new Set<string>();
  for (const l of visibleLinks) {
    const onPath = pathLinkSet.has(l.id);
    const isFocus = focusLinks.has(l.id);
    const dim = hasPath ? !onPath && !isFocus : focus ? !isFocus : false;
    if (dim) dimmedLinks.add(l.id);
  }

  const maxDist = distances ? Math.max(1, ...distances.values()) : 1;
  const distColor = (d: number) => {
    const t = d / Math.max(maxDist, 1);
    const hue = 50 - t * 260;
    return `hsl(${(hue + 360) % 360} 85% 60%)`;
  };

  // Visible nodes & links (filtered in Isolate mode)
  const renderNodes = useMemo(
    () => (isolatedNodeSet ? data.nodes.filter((n) => isolatedNodeSet.has(n.id)) : data.nodes),
    [data.nodes, isolatedNodeSet]
  );

  const renderLinks = useMemo(() => {
    if (!isolatedNodeSet) return visibleLinks;
    return visibleLinks.filter((l) => {
      if (!isolatedNodeSet.has(l.source) || !isolatedNodeSet.has(l.target)) return false;
      if (hasPath) return true;
      return true;
    });
  }, [visibleLinks, isolatedNodeSet, hasPath]);

  // Scene cluster halos when coloring by scene in Force mode
  const sceneClusters = useMemo(() => {
    if (colorMode !== "scene" || layoutMode !== "force" || effectiveIsolated) return [];
    return computeSceneClusters(data.nodes, posRef.current, sceneMap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorMode, layoutMode, effectiveIsolated, data.nodes, sceneMap, posRef.current.size, transform]);

  // Collision-free node label placement
  const { placements: labelPlacements, occupied } = useMemo(
    () =>
      computeLabelPlacements({
        nodes: renderNodes,
        positions: activePositions,
        strengthMap: nodeStats.strength,
        radiusFn: radius,
        zoomScale: transform.k,
        selectedNode,
        hover,
        focus,
        hasPath,
        pathNodeSet,
        neighborSet,
        dimmedSet: dimmedNodes,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [renderNodes, activePositions, nodeStats.strength, radius, transform, selectedNode, hover, focus, hasPath, pathNodes, visibleLinks]
  );

  const shortLinkLabel = useCallback(
    (l: Link) => {
      const dom = dominantReasonForLink(l, reasonMap);
      if (!dom) return "";
      const domMeta = getReasonMeta(reasonMap, dom.type);
      return `${domMeta.label.split(" ")[0]}${dom.year ? ` '${dom.year.slice(-2)}` : ""}${
        l.reasons.length > 1 ? ` +${l.reasons.length - 1}` : ""
      }`;
    },
    [reasonMap]
  );

  // Index map for deterministic timeline curve alternation
  const linkIndexMap = useMemo(() => {
    const m = new Map<string, number>();
    renderLinks.forEach((l, i) => m.set(l.id, i));
    return m;
  }, [renderLinks]);

  // Collision-free link label placement
  const { linkLabels, countBadges } = useMemo(
    () =>
      computeLinkLabelPlacements({
        links: renderLinks,
        positions: activePositions,
        occupied,
        focusLinks,
        selectedLink,
        hoverLink,
        pathLinkSet,
        dimmedLinks,
        zoomScale: transform.k,
        isolated: effectiveIsolated,
        shortLabelFor: shortLinkLabel,
        curveMidpointFor: (l, ax, ay, bx, by, t) => {
          const isChord = Boolean(isolatedPositions && selectedNode && l.source !== selectedNode && l.target !== selectedNode);
          const ctrl = linkControlPoint(
            ax,
            ay,
            bx,
            by,
            linkIndexMap.get(l.id) ?? 0,
            layoutMode === "timeline",
            isChord
          );
          if (!ctrl.curved) return [ax + (bx - ax) * t, ay + (by - ay) * t];
          return quadPoint(ax, ay, ctrl.cx, ctrl.cy, bx, by, t);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      renderLinks,
      activePositions,
      occupied,
      focusLinks,
      selectedLink,
      hoverLink,
      pathLinks,
      dimmedLinks,
      transform.k,
      effectiveIsolated,
      shortLinkLabel,
      isolatedPositions,
      selectedNode,
      linkIndexMap,
      layoutMode,
    ]
  );

  // Timeline decade ticks
  const timelineTicks = useMemo(() => {
    const ticks: number[] = [];
    const firstDecade = Math.ceil(minYear / 5) * 5;
    for (let y = firstDecade; y <= maxYear; y += 5) ticks.push(y);
    return ticks;
  }, [minYear, maxYear]);

  // Keep fold badges readable when zoomed out (they live in world coordinates).
  const badgeScale = Math.min(2.2, Math.max(1, 0.9 / transform.k));
  const hoveredNodeObj = hover ? data.nodes.find((n) => n.id === hover) : null;
  const hasActiveFocus = Boolean(focus || hasPath);

  return (
    <div className="relative h-full w-full">
      <svg
        ref={svgRef}
        role="application"
        aria-label="Interactive artist relationship graph"
        className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        onClick={(e) => {
          if (e.target === svgRef.current) {
            onSelectNode(null);
            onSelectLink(null);
          }
        }}
      >
        <defs>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255,255,255,0.03)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" pointerEvents="none" />
        <g transform={transform.toString()}>
          {/* Timeline backdrop */}
          {layoutMode === "timeline" && (
            <g pointerEvents="none">
              {sceneKeys.map((sk) => {
                const lane = timelineGeo.lanes.get(sk);
                if (!lane) return null;
                const sm = getSceneMeta(sceneMap, sk);
                return (
                  <g key={sk}>
                    <line
                      x1={-timelineGeo.width / 2 - 80}
                      x2={timelineGeo.width / 2 + 80}
                      y1={lane.top}
                      y2={lane.top}
                      stroke="rgba(255,255,255,0.04)"
                      strokeWidth={1}
                    />
                    <line
                      x1={-timelineGeo.width / 2 - 80}
                      x2={timelineGeo.width / 2 + 80}
                      y1={lane.center}
                      y2={lane.center}
                      stroke={sm?.color ?? "#3f3f46"}
                      strokeOpacity={0.14}
                      strokeDasharray="4 6"
                    />
                    {sm && (
                      <text
                        x={-timelineGeo.width / 2 - 90}
                        y={lane.center + 4}
                        textAnchor="end"
                        fontSize="12"
                        fontWeight="700"
                        fill={sm.color}
                        opacity={0.85}
                      >
                        {sm.label}
                      </text>
                    )}
                  </g>
                );
              })}
              {timelineTicks.map((yr) => {
                const x = timelineGeo.yearToX(yr);
                return (
                  <g key={yr}>
                    <line
                      x1={x}
                      x2={x}
                      y1={-timelineGeo.height / 2 - 40}
                      y2={timelineGeo.height / 2 + 40}
                      stroke="rgba(255,255,255,0.07)"
                      strokeWidth={yr % 10 === 0 ? 1.5 : 0.8}
                    />
                    <text
                      x={x}
                      y={timelineGeo.height / 2 + 62}
                      textAnchor="middle"
                      fontSize={yr % 10 === 0 ? "13" : "11"}
                      fontWeight={yr % 10 === 0 ? "700" : "500"}
                      fill={yr % 10 === 0 ? "#e4e4e7" : "#71717a"}
                    >
                      {yr}
                    </text>
                  </g>
                );
              })}
            </g>
          )}

          {/* Scene cluster halos in force mode (dimmed quietly when focusing a node/path) */}
          {sceneClusters.length > 0 && (
            <g pointerEvents="none">
              {sceneClusters.map((c) => (
                <g key={c.scene}>
                  <ellipse
                    cx={c.cx}
                    cy={c.cy}
                    rx={c.rx}
                    ry={c.ry}
                    fill={c.color}
                    fillOpacity={hasActiveFocus ? 0.012 : 0.04}
                    stroke={c.color}
                    strokeOpacity={hasActiveFocus ? 0.05 : 0.16}
                    strokeDasharray="6 6"
                  />
                  {!hasActiveFocus && (
                    <text
                      x={c.cx}
                      y={c.cy - c.ry + 16}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill={c.color}
                      opacity={0.55}
                    >
                      {c.label}
                    </text>
                  )}
                </g>
              ))}
            </g>
          )}

          {/* Links */}
          <g>
            {renderLinks.map((l, idx) => {
              const a = activePositions.get(l.source);
              const b = activePositions.get(l.target);
              if (!a || !b) return null;
              const ax = a.x ?? 0;
              const ay = a.y ?? 0;
              const bx = b.x ?? 0;
              const by = b.y ?? 0;
              const dx = bx - ax;
              const dy = by - ay;
              const dist = Math.hypot(dx, dy) || 1;

              const isIsolatedChord = Boolean(
                isolatedPositions && selectedNode && l.source !== selectedNode && l.target !== selectedNode
              );
              const ctrl = linkControlPoint(
                ax,
                ay,
                bx,
                by,
                idx,
                layoutMode === "timeline",
                isIsolatedChord
              );

              const score = linkScore(l, reasonMap);
              const lvl = strengthLevel(score);
              const onPath = pathLinkSet.has(l.id);
              const isFocus = focusLinks.has(l.id);
              const isHoverBridge = hoverFocusLinks.has(l.id);
              const isSel = selectedLink === l.id || hoverLink === l.id;
              const dim = dimmedLinks.has(l.id);

              const dom = dominantReasonForLink(l, reasonMap);
              const domMeta = getReasonMeta(reasonMap, dom?.type ?? "collaboration");
              const color = domMeta.color;
              const strokeColor = onPath ? "#fde047" : color;
              const w = 0.8 + lvl * 1.15;
              const dash = strokeDashForPattern(domMeta.pattern, lvl);

              // Tangent at target end for directed arrowheads
              const tanX = ctrl.curved ? bx - ctrl.cx : dx;
              const tanY = ctrl.curved ? by - ctrl.cy : dy;
              const tanLen = Math.hypot(tanX, tanY) || 1;
              const ux = tanX / tanLen;
              const uy = tanY / tanLen;

              const isDirected = l.reasons.some((r) => r.directed || r.type === "influence");
              const targetRad = radius(l.target) + 4;
              const x2 = isDirected && dist > targetRad + 12 ? bx - ux * targetRad : bx;
              const y2 = isDirected && dist > targetRad + 12 ? by - uy * targetRad : by;
              const arrowSize = Math.max(5, w * 1.9);
              const arrowPoints = isDirected
                ? `${x2},${y2} ${x2 - ux * arrowSize * 1.7 + uy * arrowSize},${y2 - uy * arrowSize * 1.7 - ux * arrowSize} ${x2 - ux * arrowSize * 1.7 - uy * arrowSize},${y2 - uy * arrowSize * 1.7 + ux * arrowSize}`
                : "";

              const labelPlace = linkLabels.get(l.id);
              const showBadge = countBadges.has(l.id);
              const shortLabel = labelPlace ? shortLinkLabel(l) : "";
              const [badgeX, badgeY] = ctrl.curved
                ? quadPoint(ax, ay, ctrl.cx, ctrl.cy, bx, by, 0.5)
                : [(ax + bx) / 2, (ay + by) / 2];

              const opacity = dim
                ? 0.035
                : isIsolatedChord && !isSel && !isHoverBridge
                  ? 0.32
                  : onPath || isSel || isFocus || isHoverBridge
                    ? 0.92
                    : 0.24 + lvl * 0.1;

              const pathD = ctrl.curved ? `M ${ax} ${ay} Q ${ctrl.cx} ${ctrl.cy} ${x2} ${y2}` : "";
              const hitPathD = ctrl.curved ? `M ${ax} ${ay} Q ${ctrl.cx} ${ctrl.cy} ${bx} ${by}` : "";

              return (
                <g key={l.id}>
                  {onPath &&
                    (ctrl.curved ? (
                      <path
                        d={pathD}
                        fill="none"
                        stroke="#fde047"
                        strokeWidth={w + 8}
                        strokeOpacity={0.35}
                        filter="url(#glow)"
                      />
                    ) : (
                      <line
                        x1={ax}
                        y1={ay}
                        x2={bx}
                        y2={by}
                        stroke="#fde047"
                        strokeWidth={w + 8}
                        strokeOpacity={0.35}
                        filter="url(#glow)"
                      />
                    ))}
                  {ctrl.curved ? (
                    <path
                      d={pathD}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={isSel || isHoverBridge ? w + 2 : w}
                      strokeOpacity={opacity}
                      strokeDasharray={dash}
                      strokeLinecap="round"
                    />
                  ) : (
                    <line
                      x1={ax}
                      y1={ay}
                      x2={x2}
                      y2={y2}
                      stroke={strokeColor}
                      strokeWidth={isSel || isHoverBridge ? w + 2 : w}
                      strokeOpacity={opacity}
                      strokeDasharray={dash}
                      strokeLinecap="round"
                    />
                  )}
                  {isDirected && !dim && (
                    <polygon
                      points={arrowPoints}
                      fill={strokeColor}
                      fillOpacity={onPath || isSel || isFocus ? 0.95 : 0.45 + lvl * 0.08}
                    />
                  )}
                  {ctrl.curved ? (
                    <path
                      d={hitPathD}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoverLink(l.id)}
                      onMouseLeave={() => setHoverLink(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectLink(l.id);
                      }}
                    />
                  ) : (
                    <line
                      x1={ax}
                      y1={ay}
                      x2={bx}
                      y2={by}
                      stroke="transparent"
                      strokeWidth={14}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoverLink(l.id)}
                      onMouseLeave={() => setHoverLink(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectLink(l.id);
                      }}
                    />
                  )}
                  {labelPlace ? (
                    <g
                      transform={`translate(${labelPlace.x},${labelPlace.y}) scale(${labelPlace.scale})`}
                      pointerEvents="none"
                    >
                      <rect
                        x={-Math.max(24, shortLabel.length * 3.1)}
                        y={-7.5}
                        width={Math.max(48, shortLabel.length * 6.2)}
                        height={15}
                        rx={7.5}
                        fill="#0b0b12"
                        fillOpacity={0.92}
                        stroke={strokeColor}
                        strokeWidth={1.2}
                      />
                      <text textAnchor="middle" dy="3.3" fontSize="8.5" fontWeight="700" fill="#f4f4f5">
                        {shortLabel}
                      </text>
                    </g>
                  ) : (
                    showBadge &&
                    !dim && (
                      <g transform={`translate(${badgeX},${badgeY})`} pointerEvents="none">
                        <circle r={8} fill="#0b0b12" stroke={strokeColor} strokeWidth={1.5} />
                        <text textAnchor="middle" dy="3.5" fontSize="9" fontWeight="700" fill="#fff">
                          {l.reasons.length}
                        </text>
                      </g>
                    )
                  )}
                </g>
              );
            })}
          </g>

          {/* Nodes (render shapes first, then non-colliding labels on top layer) */}
          <g>
            {renderNodes.map((n) => {
              const p = activePositions.get(n.id);
              if (!p) return null;
              const rad = radius(n.id);
              const dim = dimmedNodes.has(n.id);
              const isSel = selectedNode === n.id;
              const isHov = hover === n.id;
              const onPath = pathNodeSet.has(n.id);
              const isEnd = hasPath && (pathNodes[0] === n.id || pathNodes[pathNodes.length - 1] === n.id);
              const d = distances?.get(n.id);

              let fill = getKindMeta(kindMap, n.kind).color;
              if (colorMode === "distance" && distances) {
                fill = d === undefined ? "#3f3f46" : distColor(d);
              } else if (colorMode === "scene") {
                fill = getSceneMeta(sceneMap, n.scene)?.color ?? fill;
              }

              const hex = `${0},${-rad * 1.08} ${rad * 0.94},${-rad * 0.54} ${rad * 0.94},${rad * 0.54} ${0},${rad * 1.08} ${-rad * 0.94},${rad * 0.54} ${-rad * 0.94},${-rad * 0.54}`;
              const km = getKindMeta(kindMap, n.kind);
              const sm = getSceneMeta(sceneMap, n.scene);

              return (
                <g
                  key={n.id}
                  ref={(el) => {
                    if (el) nodeElemRef.current.set(n.id, el);
                    else nodeElemRef.current.delete(n.id);
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`${n.name} (${km.label}${sm ? `, ${sm.label}` : ""})`}
                  aria-pressed={isSel}
                  className="gnode cursor-pointer outline-none"
                  transform={`translate(${p.x},${p.y})`}
                  opacity={dim ? 0.1 : 1}
                  onPointerDown={(e) => onNodeDown(e, n.id)}
                  onPointerMove={onNodeMove}
                  onPointerUp={() => onNodeUp(n.id)}
                  onKeyDown={(e) => onNodeKeyDown(e, n.id)}
                  onFocus={() => setHover(n.id)}
                  onBlur={() => setHover((h) => (h === n.id ? null : h))}
                  onMouseEnter={() => setHover(n.id)}
                  onMouseLeave={() => setHover(null)}
                  style={{ transition: "opacity 200ms" }}
                >
                  {(isSel || isEnd) && (
                    <circle
                      r={rad + 7}
                      fill="none"
                      stroke={isEnd ? "#fde047" : "#fff"}
                      strokeWidth={2}
                      strokeDasharray="3 3"
                      className="spin-slow"
                    />
                  )}
                  {isHov && !isSel && (
                    <circle r={rad + 5} fill="none" stroke="#fbbf24" strokeWidth={1.6} strokeOpacity={0.85} />
                  )}
                  {onPath && <circle r={rad + 4} fill="#fde047" opacity={0.3} filter="url(#glow)" />}
                  {n.kind === "person" ? (
                    <circle r={rad} fill={fill} stroke="#0b0b12" strokeWidth={2} />
                  ) : n.kind === "band" ? (
                    <rect
                      x={-rad}
                      y={-rad}
                      width={rad * 2}
                      height={rad * 2}
                      rx={rad * 0.35}
                      fill={fill}
                      stroke="#0b0b12"
                      strokeWidth={2}
                    />
                  ) : n.kind === "label" ? (
                    <polygon
                      points={`0,${-rad * 1.15} ${rad * 1.15},0 0,${rad * 1.15} ${-rad * 1.15},0`}
                      fill={fill}
                      stroke="#0b0b12"
                      strokeWidth={2}
                    />
                  ) : (
                    <polygon points={hex} fill={fill} stroke="#0b0b12" strokeWidth={2} />
                  )}
                  {colorMode === "distance" && distances && d !== undefined && (
                    <text textAnchor="middle" dy="4" fontSize="11" fontWeight="800" fill="#0b0b12" pointerEvents="none">
                      {d}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {/* Dedicated crisp labels layer so node shapes never occlude adjacent labels */}
          <g pointerEvents="none">
            {renderNodes.map((n) => {
              const p = activePositions.get(n.id);
              const lp = labelPlacements.get(n.id);
              if (!p || !lp) return null;
              const isSel = selectedNode === n.id;
              const isHov = hover === n.id;
              const onPath = pathNodeSet.has(n.id);
              return (
                <text
                  key={`lbl-${n.id}`}
                  x={(p.x ?? 0) + lp.dx}
                  y={(p.y ?? 0) + lp.dy}
                  textAnchor={lp.textAnchor}
                  fontSize={lp.fontSize}
                  fontWeight={isSel || onPath || isHov ? 700 : 500}
                  fill={onPath ? "#fef08a" : isHov ? "#fde68a" : "#e4e4e7"}
                  stroke="#0b0b12"
                  strokeWidth={Math.max(2.4, lp.fontSize * 0.28)}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {n.name}
                </text>
              );
            })}
          </g>

          {/* Fold badges: "+N" unfolds a hub's members, "−" folds them back */}
          {foldBadges && onToggleFold && (
            <g>
              {renderNodes.map((n) => {
                const fb = foldBadges.get(n.id);
                const p = activePositions.get(n.id);
                if (!fb || !p) return null;
                const folded = fb.hidden > 0;
                const text = folded ? `+${fb.hidden}` : "−";
                const rad = radius(n.id);
                const w = folded ? 10 + text.length * 6 : 16;
                const action = folded ? `Show ${fb.hidden} folded members of ${n.name}` : `Fold members of ${n.name}`;
                return (
                  <g
                    key={`fold-${n.id}`}
                    transform={`translate(${(p.x ?? 0) + rad * 0.75},${(p.y ?? 0) - rad * 0.75 - 4}) scale(${badgeScale})`}
                    opacity={dimmedNodes.has(n.id) ? 0.15 : 1}
                    className="cursor-pointer outline-none"
                    role="button"
                    tabIndex={0}
                    aria-label={action}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFold(n.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onToggleFold(n.id);
                      }
                    }}
                  >
                    <title>{action}</title>
                    <rect
                      x={0}
                      y={-8}
                      width={w}
                      height={16}
                      rx={8}
                      fill={folded ? "#fbbf24" : "#27272a"}
                      stroke="#0b0b12"
                      strokeWidth={1.5}
                    />
                    <text
                      x={w / 2}
                      dy="3.6"
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="800"
                      fill={folded ? "#0b0b12" : "#e4e4e7"}
                      pointerEvents="none"
                    >
                      {text}
                    </text>
                  </g>
                );
              })}
            </g>
          )}
        </g>
      </svg>

      {/* Top-left canvas mode bar */}
      <div className="absolute left-4 top-4 z-10 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-white/10 bg-zinc-900/90 p-0.5 text-xs shadow-lg backdrop-blur">
          {(
            [
              ["force", "Force"],
              ["timeline", "Timeline"],
            ] as [LayoutMode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => onChangeLayoutMode(m)}
              className={`rounded-md px-2.5 py-1 font-semibold transition ${
                layoutMode === m ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex rounded-lg border border-white/10 bg-zinc-900/90 p-0.5 text-xs shadow-lg backdrop-blur">
          {(
            [
              ["kind", "By kind"],
              ...(Object.keys(sceneMap).length > 0 ? ([["scene", "By scene"]] as [ColorMode, string][]) : []),
              ...(selectedNode ? ([["distance", "By steps"]] as [ColorMode, string][]) : []),
            ] as [ColorMode, string][]
          ).map(([c, label]) => (
            <button
              key={c}
              type="button"
              onClick={() => onChangeColorMode(c)}
              className={`rounded-md px-2.5 py-1 font-semibold transition ${
                colorMode === c ? "bg-white/15 text-white" : "text-zinc-400 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {(selectedNode || hasPath) && (
          <button
            type="button"
            onClick={() => setIsolated((v) => !v)}
            title={
              effectiveIsolated
                ? "Exit isolate mode and show full network"
                : "Isolate active selection into a clean constellation"
            }
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-lg backdrop-blur transition ${
              effectiveIsolated
                ? "border-amber-400/60 bg-amber-400 text-zinc-950"
                : "border-white/10 bg-zinc-900/90 text-zinc-300 hover:bg-zinc-800 hover:text-white"
            }`}
          >
            {effectiveIsolated ? `Isolated (${renderNodes.length}) ✕` : "Isolate"}
          </button>
        )}
      </div>

      {/* Hover tooltip for link */}
      {hoverLink &&
        (() => {
          const l = visibleLinks.find((x) => x.id === hoverLink) ?? data.links.find((x) => x.id === hoverLink);
          if (!l) return null;
          const a = data.nodes.find((x) => x.id === l.source)?.name;
          const b = data.nodes.find((x) => x.id === l.target)?.name;
          const s = linkScore(l, reasonMap);
          const lvl = strengthLevel(s);
          return (
            <div className="pointer-events-none absolute left-1/2 top-14 z-10 max-w-md -translate-x-1/2 rounded-xl border border-white/10 bg-zinc-900/95 px-4 py-3 text-sm shadow-2xl backdrop-blur">
              <div className="font-semibold text-white">
                {a} <span className="text-zinc-500">↔</span> {b}
              </div>
              <div className="mb-1.5 text-xs text-zinc-400">
                {STRENGTH_LABELS[lvl]} ({lvl}/5) · score {s} · {l.reasons.length} reason{l.reasons.length > 1 ? "s" : ""}
              </div>
              <ul className="space-y-1">
                {l.reasons.map((r) => (
                  <li key={r.id} className="flex items-start gap-2 text-xs text-zinc-300">
                    <span
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                      style={{ background: getReasonMeta(reasonMap, r.type).color }}
                    />
                    <span className="flex-1">
                      {r.text}
                      {r.year && <span className="text-zinc-500"> ({r.year})</span>}
                      {r.verified === false && <span className="ml-1.5 text-[10px] text-amber-300">[unverified]</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}

      {/* Hover tooltip for node */}
      {!hoverLink && hoveredNodeObj && (
        <div className="pointer-events-none absolute left-1/2 top-14 z-10 max-w-sm -translate-x-1/2 rounded-xl border border-white/10 bg-zinc-900/95 px-4 py-2.5 text-xs shadow-2xl backdrop-blur">
          <div className="flex items-center gap-2">
            <span className="font-bold text-white">{hoveredNodeObj.name}</span>
            <span className="text-[10px] uppercase tracking-wider text-zinc-400">
              {getKindMeta(kindMap, hoveredNodeObj.kind).label}
            </span>
            {hoveredNodeObj.scene && getSceneMeta(sceneMap, hoveredNodeObj.scene) && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{
                  background: getSceneMeta(sceneMap, hoveredNodeObj.scene)!.color + "22",
                  color: getSceneMeta(sceneMap, hoveredNodeObj.scene)!.color,
                }}
              >
                {getSceneMeta(sceneMap, hoveredNodeObj.scene)!.label}
              </span>
            )}
          </div>
          {hoveredNodeObj.aliases && hoveredNodeObj.aliases.length > 0 && (
            <div className="mt-0.5 text-[11px] text-zinc-400">aka {hoveredNodeObj.aliases.join(", ")}</div>
          )}
          <div className="mt-1 text-[11px] text-zinc-400">
            {nodeStats.count.get(hoveredNodeObj.id) ?? 0} connection
            {(nodeStats.count.get(hoveredNodeObj.id) ?? 0) === 1 ? "" : "s"} · total strength{" "}
            {Number((nodeStats.strength.get(hoveredNodeObj.id) ?? 0).toFixed(1))}
            {layoutMode === "timeline" && nodeYears.get(hoveredNodeObj.id) ? ` · ~${nodeYears.get(hoveredNodeObj.id)}` : ""}
          </div>
          {hoveredNodeObj.note && <div className="mt-1 line-clamp-2 text-[11px] text-zinc-300">{hoveredNodeObj.note}</div>}
          {(foldBadges?.get(hoveredNodeObj.id)?.hidden ?? 0) > 0 && (
            <div className="mt-1 text-[11px] text-amber-300">
              {foldBadges!.get(hoveredNodeObj.id)!.hidden} members with no other connections are folded in
            </div>
          )}
        </div>
      )}

      {/* Controls */}
      <div className="absolute bottom-4 right-4 flex flex-col gap-1.5">
        {[
          { l: "+", f: () => zoomBy(1.3), t: "Zoom in (+)" },
          { l: "−", f: () => zoomBy(1 / 1.3), t: "Zoom out (-)" },
          { l: "⤢", f: () => fitAll(true), t: "Fit all (0)" },
          { l: "↻", f: () => simRef.current?.alpha(0.8).restart(), t: "Re-shake layout" },
          { l: "🖼", f: () => void exportImage("png"), t: "Export PNG image" },
          { l: "SVG", f: () => void exportImage("svg"), t: "Export SVG image" },
        ].map((b) => (
          <button
            key={b.t}
            type="button"
            title={b.t}
            onClick={b.f}
            className={`h-9 w-9 rounded-lg border border-white/10 bg-zinc-900/90 text-zinc-200 ${b.l === "SVG" ? "text-[10px] font-bold" : "text-sm"} shadow-lg hover:bg-zinc-800`}
          >
            {b.l}
          </button>
        ))}
      </div>
    </div>
  );
}
