export type NodeKind = string;
export type ReasonType = string;

export interface KindMeta {
  label: string;
  color: string;
}

export interface SceneMeta {
  label: string;
  color: string;
}

export interface ReasonMeta {
  label: string;
  weight: number;
  color: string;
  pattern?: string;
}

export interface SourceCitation {
  label?: string;
  url?: string;
}

export interface ArtistNode {
  id: string;
  name: string;
  kind: NodeKind;
  note?: string;
  scene?: string;
  tags?: string[];
  aliases?: string[];
}

export interface Reason {
  id: string;
  type: ReasonType;
  text: string;
  year?: string;
  verified?: boolean;
  directed?: boolean;
  sources?: SourceCitation[];
}

export interface Link {
  id: string;
  source: string;
  target: string;
  reasons: Reason[];
}

export interface GraphMeta {
  title?: string;
  subtitle?: string;
  headline?: string;
  description?: string;
  suggestedPaths?: [string, string][];
}

export interface GraphData {
  $schema?: string;
  version?: number;
  meta?: GraphMeta;
  nodeKinds?: Record<string, KindMeta>;
  scenes?: Record<string, SceneMeta>;
  reasonTypes?: Record<string, ReasonMeta>;
  nodes: ArtistNode[];
  links: Link[];
}

export const DEFAULT_REASON_META: Record<string, ReasonMeta> = {
  member: { label: "Band membership", weight: 5, color: "#f43f5e", pattern: "solid" },
  collaboration: { label: "Collaboration", weight: 4, color: "#f59e0b", pattern: "solid" },
  personal: { label: "Personal relationship", weight: 4, color: "#ec4899", pattern: "longdash" },
  production: { label: "Production / engineering", weight: 3, color: "#a855f7", pattern: "dashdot" },
  label: { label: "Record label", weight: 2, color: "#06b6d4", pattern: "shortdash" },
  touring: { label: "Touring / live band", weight: 1.5, color: "#22c55e", pattern: "dotted" },
  influence: { label: "Influence / cover", weight: 1, color: "#94a3b8", pattern: "faintdash" },
};

export const DEFAULT_KIND_META: Record<string, KindMeta> = {
  person: { label: "Person", color: "#fbbf24" },
  band: { label: "Band / project", color: "#fb7185" },
  label: { label: "Label", color: "#22d3ee" },
};

const FALLBACK_COLORS = ["#60a5fa", "#34d399", "#c084fc", "#fb923c", "#f472b6", "#a3e635", "#38bdf8", "#facc15"];

export function hashColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return FALLBACK_COLORS[h % FALLBACK_COLORS.length];
}

export function titleCase(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function resolveKindMap(data: GraphData): Record<string, KindMeta> {
  const map: Record<string, KindMeta> = {
    ...(data.nodeKinds ? data.nodeKinds : DEFAULT_KIND_META),
  };
  for (const n of data.nodes) {
    if (!map[n.kind]) {
      map[n.kind] = DEFAULT_KIND_META[n.kind] ?? { label: titleCase(n.kind), color: hashColor(n.kind) };
    }
  }
  return map;
}

export function resolveSceneMap(data: GraphData): Record<string, SceneMeta> {
  const map: Record<string, SceneMeta> = { ...(data.scenes ?? {}) };
  for (const n of data.nodes) {
    if (n.scene && !map[n.scene]) {
      map[n.scene] = { label: titleCase(n.scene), color: hashColor(n.scene) };
    }
  }
  return map;
}

export function resolveReasonMap(data: GraphData): Record<string, ReasonMeta> {
  const map: Record<string, ReasonMeta> = {
    ...(data.reasonTypes ? data.reasonTypes : DEFAULT_REASON_META),
  };
  for (const [k, v] of Object.entries(map)) {
    if (!v.pattern && DEFAULT_REASON_META[k]?.pattern) {
      map[k] = { ...v, pattern: DEFAULT_REASON_META[k].pattern };
    }
  }
  for (const l of data.links) {
    for (const r of l.reasons) {
      if (!map[r.type]) {
        map[r.type] = DEFAULT_REASON_META[r.type] ?? {
          label: titleCase(r.type),
          weight: 2,
          color: hashColor(r.type),
          pattern: "solid",
        };
      }
    }
  }
  return map;
}

export function getKindMeta(map: Record<string, KindMeta>, kind: string): KindMeta {
  return map[kind] ?? DEFAULT_KIND_META[kind] ?? { label: titleCase(kind), color: hashColor(kind) };
}

export function getSceneMeta(map: Record<string, SceneMeta>, scene?: string): SceneMeta | null {
  if (!scene) return null;
  return map[scene] ?? { label: titleCase(scene), color: hashColor(scene) };
}

export function getReasonMeta(map: Record<string, ReasonMeta>, type: string): ReasonMeta {
  return map[type] ?? DEFAULT_REASON_META[type] ?? { label: titleCase(type), weight: 2, color: hashColor(type) };
}

export function strokeDashForPattern(pattern?: string, level?: number): string | undefined {
  if (pattern === "dotted") return "2 5";
  if (pattern === "shortdash") return "5 4";
  if (pattern === "longdash") return "10 4";
  if (pattern === "dashdot") return "8 3 2 3";
  if (pattern === "faintdash" || level === 1) return "4 4";
  return undefined;
}

export function emptyGraphData(): GraphData {
  return {
    version: 1,
    meta: {
      title: "Artist Constellations",
      subtitle: "Interactive relationship graph",
    },
    nodeKinds: { ...DEFAULT_KIND_META },
    reasonTypes: { ...DEFAULT_REASON_META },
    nodes: [],
    links: [],
  };
}

/** Normalize a name for duplicate and alias matching */
export function normalizeSearchKey(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function findDuplicateNodes(
  nodes: ArtistNode[],
  candidateName: string,
  excludeId?: string
): ArtistNode[] {
  const key = normalizeSearchKey(candidateName);
  if (!key || key.length < 2) return [];
  return nodes.filter((n) => {
    if (excludeId && n.id === excludeId) return false;
    const nKey = normalizeSearchKey(n.name);
    if (nKey === key) return true;
    if ((n.aliases ?? []).some((a) => normalizeSearchKey(a) === key)) return true;
    // Also check if one name is contained in parentheses, e.g. "JG Thirlwell (Foetus)"
    if (nKey.length >= 4 && key.length >= 4 && (nKey.includes(key) || key.includes(nKey))) return true;
    return false;
  });
}

export function matchesNodeQuery(
  node: ArtistNode,
  query: string,
  sceneMap?: Record<string, SceneMeta>
): { matched: boolean; matchedAlias?: string } {
  const q = normalizeSearchKey(query);
  if (!q) return { matched: false };
  if (normalizeSearchKey(node.name).includes(q)) return { matched: true };
  for (const alias of node.aliases ?? []) {
    if (normalizeSearchKey(alias).includes(q)) return { matched: true, matchedAlias: alias };
  }
  if (node.scene) {
    const sceneLabel = sceneMap?.[node.scene]?.label ?? node.scene;
    if (normalizeSearchKey(sceneLabel).includes(q) || normalizeSearchKey(node.scene).includes(q)) {
      return { matched: true };
    }
  }
  for (const tag of node.tags ?? []) {
    if (normalizeSearchKey(tag).includes(q)) return { matched: true };
  }
  return { matched: false };
}

/** Schema validation returning path-specific errors */
export function validateGraphSchema(raw: unknown): string[] {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return ["Root value must be a JSON object."];
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.nodes)) errors.push("`nodes` must be an array.");
  if (!Array.isArray(obj.links)) errors.push("`links` must be an array.");
  if (errors.length) return errors;

  const nodes = obj.nodes as unknown[];
  const links = obj.links as unknown[];

  nodes.forEach((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`nodes[${idx}] must be an object.`);
      return;
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || !rec.id.trim()) errors.push(`nodes[${idx}].id must be a non-empty string.`);
    if (typeof rec.name !== "string" || !rec.name.trim()) errors.push(`nodes[${idx}].name must be a non-empty string.`);
    if (rec.tags !== undefined && (!Array.isArray(rec.tags) || !rec.tags.every((t) => typeof t === "string"))) {
      errors.push(`nodes[${idx}].tags must be an array of strings.`);
    }
    if (rec.aliases !== undefined && (!Array.isArray(rec.aliases) || !rec.aliases.every((a) => typeof a === "string"))) {
      errors.push(`nodes[${idx}].aliases must be an array of strings.`);
    }
  });

  links.forEach((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`links[${idx}] must be an object.`);
      return;
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.source !== "string" || !rec.source.trim()) errors.push(`links[${idx}].source must be a non-empty string.`);
    if (typeof rec.target !== "string" || !rec.target.trim()) errors.push(`links[${idx}].target must be a non-empty string.`);
    if (!Array.isArray(rec.reasons) || rec.reasons.length === 0) {
      errors.push(`links[${idx}].reasons must be a non-empty array.`);
    } else {
      rec.reasons.forEach((r, rIdx) => {
        if (!r || typeof r !== "object" || Array.isArray(r)) {
          errors.push(`links[${idx}].reasons[${rIdx}] must be an object.`);
          return;
        }
        const rrec = r as Record<string, unknown>;
        if (typeof rrec.text !== "string" || !rrec.text.trim()) {
          errors.push(`links[${idx}].reasons[${rIdx}].text must be a non-empty string.`);
        }
      });
    }
  });

  return errors;
}

/**
 * Validates and normalizes an external JSON dataset.
 * Allows minimal hand-authored JSON: link.id, reason.id, node.kind, meta, scenes, nodeKinds, and reasonTypes are all optional.
 */
export function normalizeGraphData(raw: unknown): GraphData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Dataset must be a JSON object with `nodes` and `links` arrays.");
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.nodes) || !Array.isArray(obj.links)) {
    throw new Error("Dataset is missing required `nodes` or `links` arrays.");
  }

  let nodeKinds: Record<string, KindMeta> | undefined;
  if (obj.nodeKinds && typeof obj.nodeKinds === "object" && !Array.isArray(obj.nodeKinds)) {
    nodeKinds = {};
    for (const [k, v] of Object.entries(obj.nodeKinds as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const kv = v as Record<string, unknown>;
        nodeKinds[k] = {
          label: typeof kv.label === "string" && kv.label.trim() ? kv.label.trim() : titleCase(k),
          color: typeof kv.color === "string" && kv.color.trim() ? kv.color.trim() : hashColor(k),
        };
      }
    }
  }

  let scenes: Record<string, SceneMeta> | undefined;
  if (obj.scenes && typeof obj.scenes === "object" && !Array.isArray(obj.scenes)) {
    scenes = {};
    for (const [k, v] of Object.entries(obj.scenes as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const sv = v as Record<string, unknown>;
        scenes[k] = {
          label: typeof sv.label === "string" && sv.label.trim() ? sv.label.trim() : titleCase(k),
          color: typeof sv.color === "string" && sv.color.trim() ? sv.color.trim() : hashColor(k),
        };
      }
    }
  }

  let reasonTypes: Record<string, ReasonMeta> | undefined;
  if (obj.reasonTypes && typeof obj.reasonTypes === "object" && !Array.isArray(obj.reasonTypes)) {
    reasonTypes = {};
    for (const [k, v] of Object.entries(obj.reasonTypes as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const rv = v as Record<string, unknown>;
        const weight = typeof rv.weight === "number" && Number.isFinite(rv.weight) && rv.weight >= 0 ? rv.weight : 2;
        reasonTypes[k] = {
          label: typeof rv.label === "string" && rv.label.trim() ? rv.label.trim() : titleCase(k),
          weight,
          color: typeof rv.color === "string" && rv.color.trim() ? rv.color.trim() : hashColor(k),
          pattern: typeof rv.pattern === "string" && rv.pattern.trim() ? rv.pattern.trim() : DEFAULT_REASON_META[k]?.pattern,
        };
      }
    }
  }

  const defaultKind = nodeKinds ? Object.keys(nodeKinds)[0] ?? "person" : "person";
  const defaultReason = reasonTypes ? Object.keys(reasonTypes)[0] ?? "collaboration" : "collaboration";

  const seenNodeIds = new Set<string>();
  const nodes: ArtistNode[] = [];
  for (let i = 0; i < obj.nodes.length; i++) {
    const item = obj.nodes[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!id || !name || seenNodeIds.has(id)) continue;
    seenNodeIds.add(id);
    const kind = typeof rec.kind === "string" && rec.kind.trim() ? rec.kind.trim() : defaultKind;
    const node: ArtistNode = { id, name, kind };
    if (typeof rec.note === "string" && rec.note.trim()) node.note = rec.note.trim();
    if (typeof rec.scene === "string" && rec.scene.trim()) node.scene = rec.scene.trim();
    if (Array.isArray(rec.tags)) {
      const tags = rec.tags.filter((t): t is string => typeof t === "string" && Boolean(t.trim())).map((t) => t.trim());
      if (tags.length) node.tags = tags;
    }
    if (Array.isArray(rec.aliases)) {
      const aliases = rec.aliases
        .filter((a): a is string => typeof a === "string" && Boolean(a.trim()))
        .map((a) => a.trim());
      if (aliases.length) node.aliases = aliases;
    }
    nodes.push(node);
  }

  const linkMap = new Map<string, Link>();
  let autoLink = 0;
  let autoReason = 0;

  for (let i = 0; i < obj.links.length; i++) {
    const item = obj.links[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const source = typeof rec.source === "string" ? rec.source.trim() : "";
    const target = typeof rec.target === "string" ? rec.target.trim() : "";
    if (!source || !target || source === target) continue;
    if (!seenNodeIds.has(source) || !seenNodeIds.has(target)) continue;

    const rawReasons = Array.isArray(rec.reasons) ? rec.reasons : [];
    const reasons: Reason[] = [];
    for (const rr of rawReasons) {
      if (!rr || typeof rr !== "object") continue;
      const rrec = rr as Record<string, unknown>;
      const text = typeof rrec.text === "string" ? rrec.text.trim() : "";
      if (!text) continue;
      const type = typeof rrec.type === "string" && rrec.type.trim() ? rrec.type.trim() : defaultReason;
      const rid = typeof rrec.id === "string" && rrec.id.trim() ? rrec.id.trim() : `r_auto_${++autoReason}`;
      const reason: Reason = { id: rid, type, text };
      if (typeof rrec.year === "string" && rrec.year.trim()) reason.year = rrec.year.trim();
      else if (typeof rrec.year === "number" && Number.isFinite(rrec.year)) reason.year = String(rrec.year);
      if (typeof rrec.verified === "boolean") reason.verified = rrec.verified;
      if (typeof rrec.directed === "boolean") reason.directed = rrec.directed;
      if (Array.isArray(rrec.sources)) {
        const sources: SourceCitation[] = [];
        for (const s of rrec.sources) {
          if (typeof s === "string" && s.trim()) {
            const val = s.trim();
            sources.push(/^https?:\/\//i.test(val) ? { url: val, label: val } : { label: val });
          } else if (s && typeof s === "object") {
            const srec = s as Record<string, unknown>;
            const label = typeof srec.label === "string" && srec.label.trim() ? srec.label.trim() : undefined;
            const url = typeof srec.url === "string" && srec.url.trim() ? srec.url.trim() : undefined;
            if (label || url) sources.push({ label, url });
          }
        }
        if (sources.length) reason.sources = sources;
      }
      reasons.push(reason);
    }
    if (!reasons.length) continue;

    const pairKey = source < target ? `${source}\0${target}` : `${target}\0${source}`;
    const existing = linkMap.get(pairKey);
    if (existing) {
      existing.reasons.push(...reasons);
    } else {
      const lid = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `l_auto_${++autoLink}`;
      linkMap.set(pairKey, { id: lid, source, target, reasons });
    }
  }

  let meta: GraphMeta | undefined;
  if (obj.meta && typeof obj.meta === "object" && !Array.isArray(obj.meta)) {
    const m = obj.meta as Record<string, unknown>;
    meta = {};
    if (typeof m.title === "string" && m.title.trim()) meta.title = m.title.trim();
    if (typeof m.subtitle === "string" && m.subtitle.trim()) meta.subtitle = m.subtitle.trim();
    if (typeof m.headline === "string" && m.headline.trim()) meta.headline = m.headline.trim();
    if (typeof m.description === "string" && m.description.trim()) meta.description = m.description.trim();
    if (Array.isArray(m.suggestedPaths)) {
      meta.suggestedPaths = m.suggestedPaths.filter(
        (pair): pair is [string, string] =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          typeof pair[0] === "string" &&
          typeof pair[1] === "string" &&
          seenNodeIds.has(pair[0]) &&
          seenNodeIds.has(pair[1]) &&
          pair[0] !== pair[1]
      );
    }
  }

  return {
    $schema: typeof obj.$schema === "string" ? obj.$schema : undefined,
    version: typeof obj.version === "number" ? obj.version : 1,
    meta,
    nodeKinds,
    scenes,
    reasonTypes,
    nodes,
    links: [...linkMap.values()],
  };
}
