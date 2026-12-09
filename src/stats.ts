import { CURRENT_YEAR, parseYearRange } from "./graph";
import type { GraphData, Link, Reason } from "./types";

/**
 * Whole-dataset statistics: hubs, bridges, scene crossings, time and sourcing.
 * Used by the Insights tab and by `npm run stats`. Pure and synchronous; on
 * ~1k nodes it runs in well under 100 ms.
 */

export interface Counted {
  id: string;
  count: number;
}

export interface GraphStats {
  totals: {
    nodes: number;
    links: number;
    reasons: number;
    sources: number;
    byKind: Record<string, number>;
    byType: Record<string, number>;
    verified: number;
    dated: number;
    /** Nodes with exactly one connection */
    leaves: number;
    meanDegree: number;
  };
  /** Connected components, largest first, as node id lists */
  components: string[][];
  /** Shortest-path figures within the largest component */
  distances: {
    averageHops: number;
    diameter: number;
    longest: [string, string];
    /** histogram[h] = unordered pairs h hops apart */
    histogram: number[];
  } | null;
  /** Most direct connections */
  hubs: Counted[];
  /** Share (0..1) of shortest routes in the main component passing through a node */
  crossroads: { id: string; share: number }[];
  /** Few connections, many routes through them */
  hiddenBridges: { id: string; degree: number; share: number }[];
  /** Nodes whose removal strands others: cutOff = nodes split from the rest */
  loadBearingNodes: Counted[];
  /** Links whose removal strands others */
  loadBearingLinks: Counted[];
  scenes: { id: string; nodes: number; links: number; outward: number }[];
  sceneCrossings: { a: string; b: string; count: number }[];
  /** Share of links that stay inside one scene */
  intraSceneShare: number;
  /** Nodes whose neighbours span the most scenes */
  sceneHoppers: Counted[];
  influences: Counted[];
  influenced: Counted[];
  producers: Counted[];
  multiBand: Counted[];
  labels: Counted[];
  decades: { decade: number; count: number; byType: Record<string, number> }[];
  longestTies: { linkId: string; reasonId: string; year: string; type: string; span: number }[];
  domains: Counted[];
  wikipediaOnly: number;
  /** Nodes whose every reason is unverified */
  unverifiedOnly: string[];
}

const topN = (m: Map<string, number>, n: number): Counted[] =>
  [...m.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
    .slice(0, n);

const bump = (m: Map<string, number>, k: string, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

export function sourceDomain(url?: string): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return /(^|\.)wikipedia\.org$/.test(host) ? "wikipedia.org" : host;
  } catch {
    return null;
  }
}

export function computeStats(data: GraphData, top = 10): GraphStats {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const links = data.links.filter((l) => byId.has(l.source) && byId.has(l.target));
  const adj = new Map<string, { to: string; link: Link }[]>(data.nodes.map((n) => [n.id, []]));
  for (const l of links) {
    adj.get(l.source)!.push({ to: l.target, link: l });
    adj.get(l.target)!.push({ to: l.source, link: l });
  }
  const deg = (id: string) => new Set(adj.get(id)!.map((e) => e.to)).size;
  const reasons: { r: Reason; l: Link }[] = links.flatMap((l) => l.reasons.map((r) => ({ r, l })));

  /* ---- totals ---- */
  const byKind: Record<string, number> = {};
  for (const n of data.nodes) byKind[n.kind] = (byKind[n.kind] ?? 0) + 1;
  const byType: Record<string, number> = {};
  for (const { r } of reasons) byType[r.type] = (byType[r.type] ?? 0) + 1;
  const totals = {
    nodes: data.nodes.length,
    links: links.length,
    reasons: reasons.length,
    sources: reasons.reduce((s, { r }) => s + (r.sources?.length ?? 0), 0),
    byKind,
    byType,
    verified: reasons.filter(({ r }) => r.verified !== false).length,
    dated: reasons.filter(({ r }) => parseYearRange(r.year)).length,
    leaves: data.nodes.filter((n) => deg(n.id) === 1).length,
    meanDegree: data.nodes.length ? (2 * links.length) / data.nodes.length : 0,
  };

  /* ---- components ---- */
  const compOf = new Map<string, number>();
  const components: string[][] = [];
  for (const n of data.nodes) {
    if (compOf.has(n.id)) continue;
    const members = [n.id];
    compOf.set(n.id, components.length);
    for (let i = 0; i < members.length; i++) {
      for (const { to } of adj.get(members[i])!) {
        if (!compOf.has(to)) {
          compOf.set(to, components.length);
          members.push(to);
        }
      }
    }
    components.push(members);
  }
  components.sort((a, b) => b.length - a.length);
  const main = components[0] ?? [];

  /* ---- distances and betweenness (Brandes) over the main component ---- */
  const between = new Map<string, number>(main.map((id) => [id, 0]));
  let distances: GraphStats["distances"] = null;
  if (main.length > 1) {
    const histogram: number[] = [];
    let total = 0;
    let pairs = 0;
    let diameter = 0;
    let longest: [string, string] = [main[0], main[0]];
    for (const s of main) {
      const dist = new Map<string, number>([[s, 0]]);
      const sigma = new Map<string, number>([[s, 1]]);
      const preds = new Map<string, string[]>();
      const order = [s];
      for (let i = 0; i < order.length; i++) {
        const v = order[i];
        const dv = dist.get(v)!;
        for (const { to: w } of adj.get(v)!) {
          if (!dist.has(w)) {
            dist.set(w, dv + 1);
            order.push(w);
          }
          if (dist.get(w) === dv + 1) {
            sigma.set(w, (sigma.get(w) ?? 0) + sigma.get(v)!);
            (preds.get(w) ?? preds.set(w, []).get(w)!).push(v);
          }
        }
      }
      for (const [t, d] of dist) {
        if (t <= s) continue; // count each unordered pair once
        histogram[d] = (histogram[d] ?? 0) + 1;
        total += d;
        pairs++;
        if (d > diameter) {
          diameter = d;
          longest = [s, t];
        }
      }
      const delta = new Map<string, number>();
      for (let i = order.length - 1; i > 0; i--) {
        const w = order[i];
        const dw = delta.get(w) ?? 0;
        for (const v of preds.get(w) ?? []) {
          delta.set(v, (delta.get(v) ?? 0) + (sigma.get(v)! / sigma.get(w)!) * (1 + dw));
        }
        between.set(w, between.get(w)! + dw);
      }
    }
    for (let i = 0; i < histogram.length; i++) histogram[i] ??= 0;
    distances = { averageHops: total / pairs, diameter, longest, histogram };
  }
  // Each unordered pair was counted from both ends.
  const pairCount = (main.length * (main.length - 1)) || 1;
  const crossroadsAll = [...between.entries()]
    .map(([id, b]) => ({ id, share: b / pairCount }))
    .sort((a, b) => b.share - a.share);
  const crossroads = crossroadsAll.slice(0, top);
  const hiddenBridges = crossroadsAll
    .map((c) => ({ ...c, degree: deg(c.id) }))
    .filter((c) => c.degree <= 4 && c.share >= 0.01)
    .slice(0, top);

  /* ---- load-bearing nodes and links (Tarjan, per component) ---- */
  const cutNodes = new Map<string, number>();
  const cutLinks = new Map<string, number>();
  for (const comp of components) {
    if (comp.length < 3) continue;
    const size = comp.length;
    const disc = new Map<string, number>();
    const low = new Map<string, number>();
    const sub = new Map<string, number>();
    let time = 0;
    const dfs = (u: string, viaLink: string | null) => {
      disc.set(u, time);
      low.set(u, time++);
      sub.set(u, 1);
      const pieces: number[] = [];
      for (const { to: v, link } of adj.get(u)!) {
        if (link.id === viaLink) continue;
        if (disc.has(v)) {
          low.set(u, Math.min(low.get(u)!, disc.get(v)!));
          continue;
        }
        dfs(v, link.id);
        sub.set(u, sub.get(u)! + sub.get(v)!);
        low.set(u, Math.min(low.get(u)!, low.get(v)!));
        if (low.get(v)! >= disc.get(u)!) pieces.push(sub.get(v)!);
        if (low.get(v)! > disc.get(u)!) {
          const strand = Math.min(sub.get(v)!, size - sub.get(v)!);
          if (strand >= 2) cutLinks.set(link.id, strand);
        }
      }
      // Removing u splits the component into `pieces` plus everything else, which
      // stays joined to u's parent (or, at the root, there is no such piece).
      const rest = size - 1 - pieces.reduce((a, b) => a + b, 0);
      const all = rest > 0 ? [...pieces, rest] : pieces;
      if (all.length >= 2) {
        const stranded = size - 1 - Math.max(...all);
        if (stranded >= 2) cutNodes.set(u, stranded);
      }
    };
    dfs(comp[0], null);
  }

  /* ---- scenes ---- */
  const sceneOf = (id: string) => byId.get(id)?.scene ?? "";
  const sceneNodes = new Map<string, number>();
  for (const n of data.nodes) if (n.scene) bump(sceneNodes, n.scene);
  const sceneIn = new Map<string, number>();
  const sceneOut = new Map<string, number>();
  const crossings = new Map<string, number>();
  let intra = 0;
  for (const l of links) {
    const a = sceneOf(l.source);
    const b = sceneOf(l.target);
    if (!a || !b) continue;
    if (a === b) {
      intra++;
      bump(sceneIn, a);
    } else {
      bump(sceneOut, a);
      bump(sceneOut, b);
      bump(crossings, [a, b].sort().join("\0"));
    }
  }
  const scenes = [...sceneNodes.keys()]
    .map((id) => {
      const inside = sceneIn.get(id) ?? 0;
      const out = sceneOut.get(id) ?? 0;
      return { id, nodes: sceneNodes.get(id)!, links: inside + out, outward: inside + out ? out / (inside + out) : 0 };
    })
    .sort((a, b) => b.nodes - a.nodes);
  const sceneCrossings = topN(crossings, top).map(({ id, count }) => {
    const [a, b] = id.split("\0");
    return { a, b, count };
  });
  const hops = new Map<string, number>();
  for (const n of data.nodes) {
    const s = new Set(adj.get(n.id)!.map((e) => sceneOf(e.to)).filter(Boolean));
    if (n.scene) s.add(n.scene);
    if (s.size >= 3) hops.set(n.id, s.size);
  }

  /* ---- roles ---- */
  const influences = new Map<string, number>();
  const influenced = new Map<string, number>();
  const producers = new Map<string, number>();
  const multiBand = new Map<string, number>();
  const labels = new Map<string, number>();
  const kindOf = (id: string) => byId.get(id)?.kind;
  for (const { r, l } of reasons) {
    if (r.type === "influence") {
      bump(influences, l.target);
      bump(influenced, l.source);
    } else if (r.type === "production") {
      for (const id of [l.source, l.target]) if (kindOf(id) === "person") bump(producers, id);
    } else if (r.type === "member") {
      const [p, b] = kindOf(l.source) === "person" ? [l.source, l.target] : [l.target, l.source];
      if (kindOf(p) === "person" && kindOf(b) === "band") bump(multiBand, p);
    } else if (r.type === "label") {
      for (const id of [l.source, l.target]) if (kindOf(id) === "label") bump(labels, id);
    }
  }

  /* ---- time ---- */
  const decadeMap = new Map<number, { count: number; byType: Record<string, number> }>();
  const ties: GraphStats["longestTies"] = [];
  for (const { r, l } of reasons) {
    const range = parseYearRange(r.year);
    if (!range) continue;
    const decade = Math.floor(range[0] / 10) * 10;
    const d = decadeMap.get(decade) ?? decadeMap.set(decade, { count: 0, byType: {} }).get(decade)!;
    d.count++;
    d.byType[r.type] = (d.byType[r.type] ?? 0) + 1;
    // Decade-only years ("1990s") are vague; keep them out of the span ranking.
    if (/\d{4}s/.test(r.year!)) continue;
    ties.push({ linkId: l.id, reasonId: r.id, year: r.year!, type: r.type, span: Math.min(range[1], CURRENT_YEAR) - range[0] });
  }
  const decades = [...decadeMap.entries()].map(([decade, v]) => ({ decade, ...v })).sort((a, b) => a.decade - b.decade);
  const longestTies = ties.sort((a, b) => b.span - a.span).slice(0, top);

  /* ---- sourcing ---- */
  const domainMap = new Map<string, number>();
  let wikipediaOnly = 0;
  for (const { r } of reasons) {
    const doms = (r.sources ?? []).map((s) => sourceDomain(s.url));
    for (const d of doms) if (d) bump(domainMap, d);
    if (doms.length && doms.every((d) => d === "wikipedia.org")) wikipediaOnly++;
  }
  const unverifiedOnly = data.nodes
    .filter((n) => {
      const rs = adj.get(n.id)!.flatMap((e) => e.link.reasons);
      return rs.length > 0 && rs.every((r) => r.verified === false);
    })
    .map((n) => n.id);

  return {
    totals,
    components,
    distances,
    hubs: topN(new Map(data.nodes.map((n) => [n.id, deg(n.id)])), top),
    crossroads,
    hiddenBridges,
    loadBearingNodes: topN(cutNodes, top),
    loadBearingLinks: topN(cutLinks, top),
    scenes,
    sceneCrossings,
    intraSceneShare: links.length ? intra / links.length : 0,
    sceneHoppers: topN(hops, top),
    influences: topN(influences, top),
    influenced: topN(influenced, top),
    producers: topN(producers, top),
    multiBand: topN(multiBand, top),
    labels: topN(labels, top),
    decades,
    longestTies,
    domains: topN(domainMap, top),
    wikipediaOnly,
    unverifiedOnly,
  };
}
