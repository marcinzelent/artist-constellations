import { DEFAULT_REASON_META, getReasonMeta, type GraphData, type Link, type Reason, type ReasonMeta } from "./types";

export function linkScore(link: Link, reasonMap: Record<string, ReasonMeta> = DEFAULT_REASON_META): number {
  return link.reasons.reduce((s, r) => s + getReasonMeta(reasonMap, r.type).weight, 0);
}

/** 1 (faint) … 5 (very strong) */
export function strengthLevel(score: number): number {
  if (score <= 1.5) return 1;
  if (score <= 3) return 2;
  if (score <= 5) return 3;
  if (score <= 8) return 4;
  return 5;
}

export const STRENGTH_LABELS = ["", "Faint", "Weak", "Moderate", "Strong", "Very strong"];

export type Adj = Map<string, { to: string; link: Link }[]>;

export function buildAdj(data: GraphData, filter?: (l: Link) => boolean): Adj {
  const adj: Adj = new Map();
  data.nodes.forEach((n) => adj.set(n.id, []));
  for (const l of data.links) {
    if (filter && !filter(l)) continue;
    if (!adj.has(l.source) || !adj.has(l.target)) continue;
    adj.get(l.source)!.push({ to: l.target, link: l });
    adj.get(l.target)!.push({ to: l.source, link: l });
  }
  return adj;
}

export function bfsDistances(adj: Adj, start: string, excludeNodes: Set<string> = new Set()): Map<string, number> {
  if (excludeNodes.has(start)) return new Map();
  const dist = new Map<string, number>([[start, 0]]);
  const q = [start];
  while (q.length) {
    const cur = q.shift()!;
    for (const { to } of adj.get(cur) ?? []) {
      if (excludeNodes.has(to)) continue;
      if (!dist.has(to)) {
        dist.set(to, dist.get(cur)! + 1);
        q.push(to);
      }
    }
  }
  return dist;
}

export interface PathResult {
  nodes: string[];
  links: Link[];
  hops: number;
  totalScore: number;
  weakest: number;
  cost: number;
}

export function edgeCost(
  link: Link,
  mode: "shortest" | "strongest",
  reasonMap: Record<string, ReasonMeta> = DEFAULT_REASON_META
): number {
  const s = linkScore(link, reasonMap);
  return mode === "shortest" ? 1 + 0.001 / Math.max(s, 0.1) : 1 / Math.max(s, 0.1);
}

/**
 * Dijkstra's shortest path supporting both link exclusions and node exclusions.
 * mode "shortest": fewest hops, ties broken by preferring stronger links.
 * mode "strongest": minimises sum of 1/score — favours chains of strong ties even if longer.
 */
export function findPath(
  adj: Adj,
  from: string,
  to: string,
  mode: "shortest" | "strongest",
  reasonMap: Record<string, ReasonMeta> = DEFAULT_REASON_META,
  excludeLinks: Set<string> = new Set(),
  excludeNodes: Set<string> = new Set()
): PathResult | null {
  if (from === to || excludeNodes.has(from) || excludeNodes.has(to)) return null;

  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, { node: string; link: Link }>();
  const visited = new Set<string>();

  while (true) {
    let cur: string | null = null;
    let best = Infinity;
    for (const [k, d] of dist) {
      if (!visited.has(k) && d < best) {
        best = d;
        cur = k;
      }
    }
    if (cur === null) break;
    if (cur === to) break;
    visited.add(cur);
    for (const { to: nb, link } of adj.get(cur) ?? []) {
      if (visited.has(nb) || excludeNodes.has(nb) || excludeLinks.has(link.id)) continue;
      const nd = best + edgeCost(link, mode, reasonMap);
      if (nd < (dist.get(nb) ?? Infinity)) {
        dist.set(nb, nd);
        prev.set(nb, { node: cur, link });
      }
    }
  }

  if (!prev.has(to)) return null;
  const nodes = [to];
  const links: Link[] = [];
  let c = to;
  while (c !== from) {
    const p = prev.get(c)!;
    links.unshift(p.link);
    nodes.unshift(p.node);
    c = p.node;
  }
  const scores = links.map((l) => linkScore(l, reasonMap));
  const totalCost = links.reduce((sum, l) => sum + edgeCost(l, mode, reasonMap), 0);
  return {
    nodes,
    links,
    hops: links.length,
    totalScore: Number(scores.reduce((a, b) => a + b, 0).toFixed(2)),
    weakest: Math.min(...scores),
    cost: totalCost,
  };
}

/**
 * Yen's k-shortest-paths algorithm for loopless paths.
 * Finds up to `max` distinct paths from `from` to `to`, respecting `avoidNodes`.
 */
export function alternativePaths(
  adj: Adj,
  from: string,
  to: string,
  mode: "shortest" | "strongest",
  reasonMap: Record<string, ReasonMeta> = DEFAULT_REASON_META,
  max = 4,
  avoidNodes: Set<string> = new Set()
): PathResult[] {
  const sanitizedAvoid = new Set(avoidNodes);
  sanitizedAvoid.delete(from);
  sanitizedAvoid.delete(to);

  const first = findPath(adj, from, to, mode, reasonMap, new Set(), sanitizedAvoid);
  if (!first) return [];

  const A: PathResult[] = [first];
  const B: PathResult[] = [];
  const seenKeys = new Set<string>([first.nodes.join(">")]);

  for (let k = 1; k < max; k++) {
    const prevPath = A[k - 1];
    for (let i = 0; i < prevPath.nodes.length - 1; i++) {
      const spurNode = prevPath.nodes[i];
      const rootNodes = prevPath.nodes.slice(0, i + 1);
      const rootLinks = prevPath.links.slice(0, i);

      const bannedLinks = new Set<string>();
      for (const p of A) {
        if (
          p.nodes.length > i &&
          p.nodes.slice(0, i + 1).every((nId, idx) => nId === rootNodes[idx])
        ) {
          if (p.links[i]) bannedLinks.add(p.links[i].id);
        }
      }

      const bannedNodes = new Set<string>(sanitizedAvoid);
      for (let rIdx = 0; rIdx < i; rIdx++) {
        bannedNodes.add(rootNodes[rIdx]);
      }

      const spurPath = findPath(adj, spurNode, to, mode, reasonMap, bannedLinks, bannedNodes);
      if (spurPath) {
        const totalNodes = [...rootNodes.slice(0, -1), ...spurPath.nodes];
        const key = totalNodes.join(">");
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          const totalLinks = [...rootLinks, ...spurPath.links];
          const scores = totalLinks.map((l) => linkScore(l, reasonMap));
          const cost = totalLinks.reduce((sum, l) => sum + edgeCost(l, mode, reasonMap), 0);
          B.push({
            nodes: totalNodes,
            links: totalLinks,
            hops: totalLinks.length,
            totalScore: Number(scores.reduce((a, b) => a + b, 0).toFixed(2)),
            weakest: Math.min(...scores),
            cost,
          });
        }
      }
    }

    if (B.length === 0) break;
    B.sort((a, b) => a.cost - b.cost);
    A.push(B.shift()!);
  }

  return A;
}

/**
 * Returns suggested path pairs from dataset metadata if present,
 * otherwise picks interesting multi-hop reachable pairs automatically.
 */
export function getSuggestedPaths(data: GraphData, adj: Adj, limit = 6): [string, string][] {
  const nodeIds = new Set(data.nodes.map((n) => n.id));
  const fromMeta = (data.meta?.suggestedPaths ?? []).filter(
    ([a, b]) => nodeIds.has(a) && nodeIds.has(b) && a !== b
  );
  if (fromMeta.length > 0) return fromMeta;

  if (data.nodes.length < 2) return [];
  const ranked = [...data.nodes]
    .sort((a, b) => (adj.get(b.id)?.length ?? 0) - (adj.get(a.id)?.length ?? 0))
    .slice(0, 24);

  const used = new Set<string>();
  const pairs: [string, string][] = [];

  for (const targetHops of [4, 3, 5, 2]) {
    for (const start of ranked) {
      if (pairs.length >= limit) return pairs;
      if (used.has(start.id)) continue;
      const dists = bfsDistances(adj, start.id);
      const candidate = ranked.find(
        (other) => other.id !== start.id && !used.has(other.id) && dists.get(other.id) === targetHops
      );
      if (candidate) {
        pairs.push([start.id, candidate.id]);
        used.add(start.id);
        used.add(candidate.id);
      }
    }
  }
  return pairs;
}

/* ---------------- Year & Timeline utilities ---------------- */

/**
 * Parses a human-readable year or year span (e.g. "1984", "1979–1984", "1981–82", "early 1980s", "1990s")
 * into [startYear, endYear]. Returns null if no year can be extracted.
 */
/** Open-ended spans ("1982–") run up to this year. */
export const CURRENT_YEAR = new Date().getFullYear();

export function parseYearRange(yearStr?: string): [number, number] | null {
  if (!yearStr) return null;
  const s = yearStr.trim();
  if (!s) return null;

  // Match decade expressions like "early 1980s", "mid-1980s", "late 1970s", "1990s"
  const decadeMatch = s.match(/(early|mid|late)?[\s-]*((?:19|20)\d0)s/i);
  if (decadeMatch && !/(?:19|20)\d\d.*[-–].*(?:19|20)\d\d/.test(s)) {
    const base = parseInt(decadeMatch[2], 10);
    const mod = (decadeMatch[1] ?? "").toLowerCase();
    if (mod === "early") return [base, base + 3];
    if (mod === "mid") return [base + 4, base + 6];
    if (mod === "late") return [base + 7, base + 9];
    return [base, base + 9];
  }

  // Match explicit 4-digit years
  const fourDigit = [...s.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => parseInt(m[1], 10));
  if (fourDigit.length === 0) return null;

  const first = fourDigit[0];
  // Check for shorthand range like "1981–82" or "1976-79"
  const shortRange = s.match(/\b((?:19|20)\d{2})\s*[-–—]\s*(\d{2})\b/);
  if (shortRange && fourDigit.length === 1) {
    const century = Math.floor(first / 100) * 100;
    const second = century + parseInt(shortRange[2], 10);
    return [Math.min(first, second), Math.max(first, second)];
  }

  // Check for open-ended range like "1982–"
  if (/((?:19|20)\d{2})\s*[-–—]\s*$/.test(s)) {
    return [first, Math.max(first, CURRENT_YEAR)];
  }

  const minY = Math.min(...fourDigit);
  const maxY = Math.max(...fourDigit);
  return [minY, maxY];
}

export function reasonMatchesYearRange(
  reason: Reason,
  minYear: number,
  maxYear: number,
  includeUndated = true
): boolean {
  const parsed = parseYearRange(reason.year);
  if (!parsed) return includeUndated;
  const [start, end] = parsed;
  return start <= maxYear && end >= minYear;
}

export function datasetYearBounds(data: GraphData): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const l of data.links) {
    for (const r of l.reasons) {
      const range = parseYearRange(r.year);
      if (range) {
        if (range[0] < min) min = range[0];
        if (range[1] > max) max = range[1];
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [1970, CURRENT_YEAR];
  return [Math.min(min, 1970), Math.min(CURRENT_YEAR, Math.max(max, min + 5))];
}

/**
 * Estimates each node's characteristic year (earliest/median of its dated links or note)
 * for positioning along the Timeline axis.
 */
export function computeNodeYears(data: GraphData): Map<string, number> {
  const [minBound, maxBound] = datasetYearBounds(data);
  const midBound = Math.round((minBound + maxBound) / 2);
  const byNode = new Map<string, number[]>();
  for (const n of data.nodes) {
    const noteRange = parseYearRange(n.note);
    byNode.set(n.id, noteRange ? [noteRange[0]] : []);
  }
  for (const l of data.links) {
    for (const r of l.reasons) {
      const range = parseYearRange(r.year);
      if (range) {
        byNode.get(l.source)?.push(range[0]);
        byNode.get(l.target)?.push(range[0]);
      }
    }
  }
  const result = new Map<string, number>();
  for (const n of data.nodes) {
    const yrs = (byNode.get(n.id) ?? []).sort((a, b) => a - b);
    if (yrs.length === 0) {
      result.set(n.id, midBound);
    } else {
      // Use the 25th percentile (early formative year) for intuitive chronological placement
      const idx = Math.floor((yrs.length - 1) * 0.25);
      result.set(n.id, Math.max(minBound, Math.min(maxBound, yrs[idx])));
    }
  }
  return result;
}

/**
 * Groups single-connection nodes ("leaves", e.g. band members with no other
 * links) by the hub they hang off. Only hubs with at least `minGroup` leaves
 * are returned, so small groups stay visible. Paths and distances are
 * unaffected by folding these: a leaf can only ever be a path's endpoint.
 */
export function findFoldableLeaves(
  nodes: { id: string }[],
  links: { source: string; target: string }[],
  minGroup = 3
): Map<string, string[]> {
  const ids = new Set(nodes.map((n) => n.id));
  const neighbors = new Map<string, string[]>();
  for (const l of links) {
    if (!ids.has(l.source) || !ids.has(l.target)) continue;
    (neighbors.get(l.source) ?? neighbors.set(l.source, []).get(l.source)!).push(l.target);
    (neighbors.get(l.target) ?? neighbors.set(l.target, []).get(l.target)!).push(l.source);
  }
  const groups = new Map<string, string[]>();
  for (const n of nodes) {
    const nb = neighbors.get(n.id);
    if (!nb || nb.length !== 1) continue;
    const hub = nb[0];
    // Two nodes linked only to each other: neither is a hub.
    if ((neighbors.get(hub)?.length ?? 0) <= 1) continue;
    (groups.get(hub) ?? groups.set(hub, []).get(hub)!).push(n.id);
  }
  for (const [hub, leaves] of groups) if (leaves.length < minGroup) groups.delete(hub);
  return groups;
}
