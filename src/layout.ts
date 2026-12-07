import {
  getReasonMeta,
  getSceneMeta,
  type ArtistNode,
  type Link,
  type ReasonMeta,
  type SceneMeta,
} from "./types";
import { linkScore, strengthLevel } from "./graph";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NodeStats {
  strength: Map<string, number>;
  count: Map<string, number>;
  adj: Map<string, string[]>;
}

export interface LabelPlacement {
  dx: number;
  dy: number;
  textAnchor: "middle" | "start" | "end";
  fontSize: number;
  box: Rect;
}

export interface LinkLabelPlacement {
  x: number;
  y: number;
  scale: number;
  box: Rect;
}

export interface TimelineLane {
  scene: string;
  top: number;
  center: number;
  height: number;
}

export interface TimelineGeometry {
  width: number;
  height: number;
  lanes: Map<string, TimelineLane>;
  yearToX: (yr: number) => number;
  sceneToY: (scene?: string) => number;
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
}

export function computeNodeStats(links: Link[], reasonMap: Record<string, ReasonMeta>): NodeStats {
  const strength = new Map<string, number>();
  const count = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const l of links) {
    const s = linkScore(l, reasonMap);
    strength.set(l.source, (strength.get(l.source) ?? 0) + s);
    strength.set(l.target, (strength.get(l.target) ?? 0) + s);
    count.set(l.source, (count.get(l.source) ?? 0) + 1);
    count.set(l.target, (count.get(l.target) ?? 0) + 1);
    let as = adj.get(l.source);
    if (!as) {
      as = [];
      adj.set(l.source, as);
    }
    as.push(l.target);
    let bs = adj.get(l.target);
    if (!bs) {
      bs = [];
      adj.set(l.target, bs);
    }
    bs.push(l.source);
  }
  return { strength, count, adj };
}

export function nodeRadius(totalStrength: number): number {
  return 6.5 + Math.min(15, Math.sqrt(totalStrength) * 1.65);
}

export function computeSceneAnchors(nodes: ArtistNode[]): Map<string, [number, number]> {
  const sceneCounts = new Map<string, number>();
  for (const n of nodes) {
    if (n.scene) sceneCounts.set(n.scene, (sceneCounts.get(n.scene) ?? 0) + 1);
  }
  const sceneIds = [...sceneCounts.keys()].sort((a, b) => (sceneCounts.get(b) ?? 0) - (sceneCounts.get(a) ?? 0));
  const anchors = new Map<string, [number, number]>();
  if (sceneIds.length <= 1) {
    for (const sc of sceneIds) anchors.set(sc, [0, 0]);
    return anchors;
  }

  const baseRadius = Math.min(1050, Math.max(240, Math.sqrt(nodes.length) * 40));
  sceneIds.forEach((sc, i) => {
    if (i === 0) {
      anchors.set(sc, [0, 0]);
      return;
    }
    const angle = ((i - 1) / Math.max(1, sceneIds.length - 1)) * Math.PI * 2;
    const count = sceneCounts.get(sc) ?? 10;
    const r = count > 80 ? baseRadius * 1.15 : baseRadius * 0.86;
    anchors.set(sc, [Math.cos(angle) * r, Math.sin(angle) * r]);
  });
  return anchors;
}

export function computeLeafTierOffsets(nodes: ArtistNode[], stats: NodeStats): Map<string, number> {
  const tiers = new Map<string, number>();
  const counter = new Map<string, number>();
  for (const n of nodes) {
    if ((stats.count.get(n.id) ?? 0) !== 1) continue;
    const parent = stats.adj.get(n.id)?.[0];
    if (!parent) continue;
    const idx = counter.get(parent) ?? 0;
    counter.set(parent, idx + 1);
    const parentDeg = stats.count.get(parent) ?? 1;
    if (parentDeg > 16) tiers.set(n.id, idx % 2 === 0 ? -28 : 28);
    else if (parentDeg > 8) tiers.set(n.id, idx % 2 === 0 ? -15 : 15);
    else tiers.set(n.id, 0);
  }
  return tiers;
}

export function initializeForcePositions(
  nodes: ArtistNode[],
  stats: NodeStats,
  sceneAnchors: Map<string, [number, number]>,
  leafTiers: Map<string, number>,
  existing?: Map<string, { x?: number; y?: number }>
): Map<string, { x: number; y: number }> {
  const placed = new Map<string, { x: number; y: number }>();

  // First place non-leaf nodes (preserve existing coords when filtering)
  let coreIdx = 0;
  for (const n of nodes) {
    const deg = stats.count.get(n.id) ?? 0;
    const old = existing?.get(n.id);
    if (old && old.x !== undefined && old.y !== undefined) {
      placed.set(n.id, { x: old.x, y: old.y });
      continue;
    }
    if (deg !== 1) {
      const [ax, ay] = (n.scene && sceneAnchors.get(n.scene)) || [0, 0];
      const angle = coreIdx * 2.39996323;
      const r = 35 + (coreIdx % 10) * 32;
      placed.set(n.id, { x: ax + Math.cos(angle) * r, y: ay + Math.sin(angle) * r });
      coreIdx++;
    }
  }

  // Count total leaves per parent for balanced radial distribution
  const leafTotal = new Map<string, number>();
  const leafCounter = new Map<string, number>();
  for (const n of nodes) {
    if (placed.has(n.id)) continue;
    if ((stats.count.get(n.id) ?? 0) === 1) {
      const parent = stats.adj.get(n.id)?.[0];
      if (parent) leafTotal.set(parent, (leafTotal.get(parent) ?? 0) + 1);
    }
  }

  // Place newly initialized degree-1 leaves radially around their parent
  for (const n of nodes) {
    if (placed.has(n.id)) continue;
    const parent = stats.adj.get(n.id)?.[0];
    const pPos = (parent && placed.get(parent)) || [0, 0];
    const px = Array.isArray(pPos) ? pPos[0] : pPos.x;
    const py = Array.isArray(pPos) ? pPos[1] : pPos.y;
    const idx = parent ? (leafCounter.get(parent) ?? 0) : 0;
    if (parent) leafCounter.set(parent, idx + 1);
    const total = parent ? Math.max(1, leafTotal.get(parent) ?? 1) : 1;
    const angle = (idx / total) * Math.PI * 2;
    const parentDeg = parent ? (stats.count.get(parent) ?? 1) : 1;
    const tier = leafTiers.get(n.id) ?? 0;
    const r = 100 + Math.min(130, Math.max(0, parentDeg - 3) * 3.4) + tier;
    placed.set(n.id, { x: px + Math.cos(angle) * r, y: py + Math.sin(angle) * r });
  }

  return placed;
}

export function computeTimelineGeometry(
  nodes: ArtistNode[],
  sceneKeys: string[],
  minYear: number,
  maxYear: number
): TimelineGeometry {
  const counts = new Map<string, number>();
  for (const n of nodes) {
    const sc = n.scene && sceneKeys.includes(n.scene) ? n.scene : sceneKeys[0] ?? "default";
    counts.set(sc, (counts.get(sc) ?? 0) + 1);
  }
  const effectiveKeys = sceneKeys.length > 0 ? sceneKeys : ["default"];
  const heights = effectiveKeys.map((sk) => Math.max(84, 54 + Math.sqrt(counts.get(sk) ?? 0) * 18));
  const totalHeight = Math.max(460, heights.reduce((a, b) => a + b, 0));
  const width = Math.max(1100, (maxYear - minYear) * 32);

  const lanes = new Map<string, TimelineLane>();
  let cursor = -totalHeight / 2;
  effectiveKeys.forEach((sk, i) => {
    const h = heights[i];
    lanes.set(sk, { scene: sk, top: cursor, center: cursor + h / 2, height: h });
    cursor += h;
  });

  const yearToX = (yr: number) => {
    const span = Math.max(1, maxYear - minYear);
    return ((yr - minYear) / span - 0.5) * width;
  };
  const sceneToY = (scene?: string) => {
    const lane = (scene && lanes.get(scene)) || lanes.get(effectiveKeys[0]);
    return lane ? lane.center : 0;
  };

  return { width, height: totalHeight, lanes, yearToX, sceneToY };
}

export function dominantReasonForLink(l: Link, reasonMap: Record<string, ReasonMeta>) {
  let best = l.reasons[0];
  for (const r of l.reasons) {
    if (!best || getReasonMeta(reasonMap, r.type).weight > getReasonMeta(reasonMap, best.type).weight) {
      best = r;
    }
  }
  return best;
}

export function computeIsolatedRadialPositions(
  centerId: string,
  nodes: ArtistNode[],
  links: Link[],
  stats: NodeStats,
  reasonMap: Record<string, ReasonMeta>
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  out.set(centerId, { x: 0, y: 0 });

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const items: {
    id: string;
    name: string;
    typeWeight: number;
    typeKey: string;
    linkWeight: number;
    deg: number;
  }[] = [];
  const seen = new Set<string>([centerId]);

  for (const l of links) {
    if (l.source !== centerId && l.target !== centerId) continue;
    const otherId = l.source === centerId ? l.target : l.source;
    if (seen.has(otherId)) continue;
    const other = nodeById.get(otherId);
    if (!other) continue;
    seen.add(otherId);
    const dom = dominantReasonForLink(l, reasonMap);
    const domMeta = getReasonMeta(reasonMap, dom?.type ?? "collaboration");
    items.push({
      id: otherId,
      name: other.name,
      typeWeight: domMeta.weight,
      typeKey: dom?.type ?? "collaboration",
      linkWeight: linkScore(l, reasonMap),
      deg: stats.count.get(otherId) ?? 1,
    });
  }

  items.sort((a, b) => {
    if (a.typeWeight !== b.typeWeight) return b.typeWeight - a.typeWeight;
    if (a.typeKey !== b.typeKey) return a.typeKey.localeCompare(b.typeKey);
    if (a.deg !== b.deg) return b.deg - a.deg;
    if (a.linkWeight !== b.linkWeight) return b.linkWeight - a.linkWeight;
    return a.name.localeCompare(b.name);
  });

  const n = items.length;
  if (n === 0) return out;
  const rBase = Math.max(155, Math.min(460, n * 8.2));
  items.forEach((it, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    const stagger = n > 14 ? (i % 2 === 0 ? -42 : 42) : n > 8 ? (i % 2 === 0 ? -24 : 24) : 0;
    const r = rBase + stagger;
    out.set(it.id, { x: Math.cos(angle) * r, y: Math.sin(angle) * r });
  });
  return out;
}

type AnchorDir = "below" | "above" | "right" | "left";

function buildLabelCandidate(
  px: number,
  py: number,
  rad: number,
  name: string,
  fontSize: number,
  dir: AnchorDir
): LabelPlacement {
  const w = Math.max(28, name.length * fontSize * 0.54) + 6;
  const h = fontSize * 1.24 + 2;
  if (dir === "below") {
    return {
      dx: 0,
      dy: rad + fontSize + 2,
      textAnchor: "middle",
      fontSize,
      box: { x: px - w / 2, y: py + rad + 2, w, h },
    };
  }
  if (dir === "above") {
    return {
      dx: 0,
      dy: -rad - 5 - fontSize * 0.16,
      textAnchor: "middle",
      fontSize,
      box: { x: px - w / 2, y: py - rad - 4 - h, w, h },
    };
  }
  if (dir === "right") {
    return {
      dx: rad + 6,
      dy: fontSize * 0.35,
      textAnchor: "start",
      fontSize,
      box: { x: px + rad + 5, y: py - h / 2, w, h },
    };
  }
  return {
    dx: -rad - 6,
    dy: fontSize * 0.35,
    textAnchor: "end",
    fontSize,
    box: { x: px - rad - 5 - w, y: py - h / 2, w, h },
  };
}

export function computeLabelPlacements({
  nodes,
  positions,
  strengthMap,
  radiusFn,
  zoomScale,
  selectedNode,
  hover,
  focus,
  hasPath,
  pathNodeSet,
  neighborSet,
  dimmedSet,
}: {
  nodes: ArtistNode[];
  positions: Map<string, { x?: number; y?: number }>;
  strengthMap: Map<string, number>;
  radiusFn: (id: string) => number;
  zoomScale: number;
  selectedNode: string | null;
  hover: string | null;
  focus: string | null;
  hasPath: boolean;
  pathNodeSet: Set<string>;
  neighborSet: Set<string>;
  dimmedSet: Set<string>;
}): { placements: Map<string, LabelPlacement>; occupied: Rect[] } {
  const placements = new Map<string, LabelPlacement>();
  const occupied: Rect[] = [];

  const forcedSet = new Set<string>([
    ...pathNodeSet,
    ...(selectedNode ? [selectedNode] : []),
    ...(hover ? [hover] : []),
  ]);

  // Reserve glyph bounding boxes for visible (non-dimmed) nodes so labels never sit over node shapes
  const hasFilterDim = Boolean(focus || hasPath);
  for (const n of nodes) {
    const p = positions.get(n.id);
    if (!p || p.x === undefined || p.y === undefined) continue;
    if (hasFilterDim && dimmedSet.has(n.id) && !forcedSet.has(n.id)) continue;
    const r = radiusFn(n.id) + 2.5;
    occupied.push({ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 });
  }

  const fontScale = Math.min(2.0, Math.max(0.48, 1 / Math.pow(Math.max(0.2, zoomScale), 0.7)));
  const focusPos = focus ? positions.get(focus) : undefined;

  const sorted = [...nodes].sort((a, b) => {
    const af = forcedSet.has(a.id) ? 2 : neighborSet.has(a.id) ? 1 : 0;
    const bf = forcedSet.has(b.id) ? 2 : neighborSet.has(b.id) ? 1 : 0;
    if (af !== bf) return bf - af;
    return (strengthMap.get(b.id) ?? 0) - (strengthMap.get(a.id) ?? 0);
  });

  for (const n of sorted) {
    const p = positions.get(n.id);
    if (!p || p.x === undefined || p.y === undefined) continue;
    const isForced = forcedSet.has(n.id);
    // Hide dimmed background labels when focusing a node or tracing a path
    if (hasFilterDim && dimmedSet.has(n.id) && !isForced) continue;

    const isEmph = n.id === selectedNode || n.id === hover || pathNodeSet.has(n.id);
    const fontSize = (isEmph ? 13 : 11.5) * fontScale;
    const rad = radiusFn(n.id);

    let dirs: AnchorDir[] = ["below", "above", "right", "left"];
    if (
      focus &&
      n.id !== focus &&
      neighborSet.has(n.id) &&
      focusPos &&
      focusPos.x !== undefined &&
      focusPos.y !== undefined
    ) {
      const dx = p.x - focusPos.x;
      const dy = p.y - focusPos.y;
      if (Math.abs(dx) > Math.abs(dy) * 0.65) {
        dirs = dx >= 0 ? ["right", "below", "above", "left"] : ["left", "below", "above", "right"];
      } else {
        dirs = dy >= 0 ? ["below", "right", "left", "above"] : ["above", "right", "left", "below"];
      }
    }

    let chosen: LabelPlacement | null = null;
    for (const dir of dirs) {
      const cand = buildLabelCandidate(p.x, p.y, rad, n.name, fontSize, dir);
      if (!occupied.some((q) => rectsIntersect(cand.box, q))) {
        chosen = cand;
        break;
      }
    }

    if (!chosen && isForced) {
      chosen = buildLabelCandidate(p.x, p.y, rad, n.name, fontSize, dirs[0]);
    }

    if (chosen) {
      placements.set(n.id, chosen);
      occupied.push(chosen.box);
    }
  }

  return { placements, occupied };
}

export function computeLinkLabelPlacements({
  links,
  positions,
  occupied,
  focusLinks,
  selectedLink,
  hoverLink,
  pathLinkSet,
  dimmedLinks,
  zoomScale,
  isolated,
  shortLabelFor,
  curveMidpointFor,
}: {
  links: Link[];
  positions: Map<string, { x?: number; y?: number }>;
  occupied: Rect[];
  focusLinks: Set<string>;
  selectedLink: string | null;
  hoverLink: string | null;
  pathLinkSet: Set<string>;
  dimmedLinks: Set<string>;
  zoomScale: number;
  isolated: boolean;
  shortLabelFor: (l: Link) => string;
  curveMidpointFor?: (l: Link, ax: number, ay: number, bx: number, by: number, t: number) => [number, number];
}): { linkLabels: Map<string, LinkLabelPlacement>; countBadges: Set<string> } {
  const linkLabels = new Map<string, LinkLabelPlacement>();
  const countBadges = new Set<string>();
  const boxes = [...occupied];

  const focusCount = focusLinks.size;
  // Keep pills about the same size on screen: their text is ~10px at any zoom.
  const pillScale = Math.min(4, Math.max(0.65, 1.15 / Math.max(0.08, zoomScale)));

  // Priority: selected/hovered -> path -> focused -> rest
  const ordered = [...links].sort((a, b) => {
    const pa = a.id === selectedLink || a.id === hoverLink ? 3 : pathLinkSet.has(a.id) ? 2 : focusLinks.has(a.id) ? 1 : 0;
    const pb = b.id === selectedLink || b.id === hoverLink ? 3 : pathLinkSet.has(b.id) ? 2 : focusLinks.has(b.id) ? 1 : 0;
    return pb - pa;
  });

  for (const l of ordered) {
    const a = positions.get(l.source);
    const b = positions.get(l.target);
    if (!a || !b || a.x === undefined || a.y === undefined || b.x === undefined || b.y === undefined) continue;

    const isSel = selectedLink === l.id || hoverLink === l.id;
    const onPath = pathLinkSet.has(l.id);
    const isFocus = focusLinks.has(l.id);
    const dim = dimmedLinks.has(l.id);

    if (dim && !isSel) continue;

    // Suppress mass link-pill spam on high-degree hubs unless deeply zoomed or explicitly hovered/selected/on-path
    const eligibleForLabel =
      isSel ||
      onPath ||
      (isFocus && ((focusCount <= 12 && zoomScale >= 1.15) || (isolated && focusCount <= 12) || zoomScale >= 1.85)) ||
      (!focusCount && zoomScale >= 2.15);

    const pointAt = (t: number): [number, number] =>
      curveMidpointFor
        ? curveMidpointFor(l, a.x!, a.y!, b.x!, b.y!, t)
        : [a.x! + (b.x! - a.x!) * t, a.y! + (b.y! - a.y!) * t];

    const text = shortLabelFor(l);
    if (eligibleForLabel && text) {
      const w = (Math.max(48, text.length * 6.2) + 4) * pillScale;
      const h = (15 + 2) * pillScale;
      const tCandidates = isSel ? [0.5] : [0.5, 0.36, 0.64, 0.27, 0.73];
      let chosen: LinkLabelPlacement | null = null;
      for (const t of tCandidates) {
        const [lx, ly] = pointAt(t);
        const box: Rect = { x: lx - w / 2, y: ly - h / 2, w, h };
        if (!boxes.some((q) => rectsIntersect(box, q))) {
          chosen = { x: lx, y: ly, scale: pillScale, box };
          break;
        }
      }
      if (!chosen && isSel) {
        const [lx, ly] = pointAt(0.5);
        chosen = { x: lx, y: ly, scale: pillScale, box: { x: lx - w / 2, y: ly - h / 2, w, h } };
      }
      if (chosen) {
        linkLabels.set(l.id, chosen);
        boxes.push(chosen.box);
        continue;
      }
    }

    if (l.reasons.length > 1 && (isSel || onPath || (isFocus && focusCount <= 16))) {
      const [mx, my] = pointAt(0.5);
      const r = 9 * pillScale;
      const badgeBox: Rect = { x: mx - r, y: my - r, w: r * 2, h: r * 2 };
      if (isSel || onPath || !boxes.some((q) => rectsIntersect(badgeBox, q))) {
        countBadges.add(l.id);
        boxes.push(badgeBox);
      }
    }
  }

  return { linkLabels, countBadges };
}

export function computeSceneClusters(
  nodes: ArtistNode[],
  positions: Map<string, { x?: number; y?: number }>,
  sceneMap: Record<string, SceneMeta>
): { scene: string; cx: number; cy: number; rx: number; ry: number; color: string; label: string }[] {
  const groups = new Map<string, { xs: number[]; ys: number[] }>();
  for (const n of nodes) {
    if (!n.scene) continue;
    const p = positions.get(n.id);
    if (!p || p.x === undefined || p.y === undefined) continue;
    const g = groups.get(n.scene) ?? { xs: [], ys: [] };
    g.xs.push(p.x);
    g.ys.push(p.y);
    groups.set(n.scene, g);
  }
  const out: { scene: string; cx: number; cy: number; rx: number; ry: number; color: string; label: string }[] = [];
  for (const [scene, { xs, ys }] of groups) {
    if (xs.length < 2) continue;
    const sortedX = [...xs].sort((a, b) => a - b);
    const sortedY = [...ys].sort((a, b) => a - b);
    // Use median center and 80th-percentile half-span so single outlier cross-scene bridges don't blow up the halo
    const cx = sortedX[Math.floor(sortedX.length / 2)];
    const cy = sortedY[Math.floor(sortedY.length / 2)];
    const dxs = sortedX.map((x) => Math.abs(x - cx)).sort((a, b) => a - b);
    const dys = sortedY.map((y) => Math.abs(y - cy)).sort((a, b) => a - b);
    const p80x = dxs[Math.min(dxs.length - 1, Math.floor(dxs.length * 0.8))];
    const p80y = dys[Math.min(dys.length - 1, Math.floor(dys.length * 0.8))];
    const meta = getSceneMeta(sceneMap, scene);
    if (!meta) continue;
    out.push({
      scene,
      cx,
      cy,
      rx: Math.max(70, Math.min(720, p80x + 48)),
      ry: Math.max(60, Math.min(680, p80y + 48)),
      color: meta.color,
      label: meta.label,
    });
  }
  return out;
}

export function strongStrengthLevel(score: number): number {
  return strengthLevel(score);
}
