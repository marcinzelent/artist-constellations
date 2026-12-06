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

export interface DataSourceInfo {
  kind: "url" | "file" | "blank" | "inline";
  label: string;
  url?: string;
  modified: boolean;
  upstreamHash?: string;
}

export const DEFAULT_REASON_META: Record<string, ReasonMeta> = {
  member: { label: "Band membership", weight: 5, color: "#f43f5e", pattern: "solid" },
  collaboration: { label: "Collaboration", weight: 4, color: "#f59e0b", pattern: "solid" },
  personal: { label: "Personal relationship", weight: 4, color: "#ec4899", pattern: "longdash" },
  production: { label: "Production / engineering", weight: 3, color: "#a855f7", pattern: "dashdot" },
  label: { label: "Record label", weight: 2, color: "#06b6d4", pattern: "shortdash" },
  touring: { label: "Touring / shared scene", weight: 1.5, color: "#22c55e", pattern: "dotted" },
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

export const uid = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function emptyGraphData(): GraphData {
  return {
    version: 1,
    meta: {
      title: "Constellations",
      subtitle: "Interactive relationship graph",
    },
    nodeKinds: { ...DEFAULT_KIND_META },
    reasonTypes: { ...DEFAULT_REASON_META },
    nodes: [],
    links: [],
  };
}

/** Fast deterministic fingerprint of a GraphData payload for conflict detection */
export function fingerprintGraph(data: GraphData): string {
  const canonical = JSON.stringify({
    nodes: data.nodes.map((n) => [n.id, n.name, n.kind, n.scene ?? ""]),
    links: data.links.map((l) => [l.source, l.target, l.reasons.map((r) => [r.type, r.text, r.year ?? ""])]),
  });
  let h = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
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

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/** Exports all connections & reasons as a flat CSV table for spreadsheet editing */
export function exportGraphToCsv(data: GraphData): string {
  const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
  const header = [
    "source_id",
    "source_name",
    "source_kind",
    "source_scene",
    "target_id",
    "target_name",
    "target_kind",
    "target_scene",
    "reason_type",
    "reason_text",
    "year",
    "verified",
    "source_url",
  ];
  const lines = [header.join(",")];
  for (const l of data.links) {
    const s = nodeById.get(l.source);
    const t = nodeById.get(l.target);
    if (!s || !t) continue;
    for (const r of l.reasons) {
      const cells = [
        s.id,
        s.name,
        s.kind,
        s.scene ?? "",
        t.id,
        t.name,
        t.kind,
        t.scene ?? "",
        r.type,
        r.text,
        r.year ?? "",
        r.verified === false ? "false" : "true",
        r.sources?.[0]?.url ?? r.sources?.[0]?.label ?? "",
      ];
      lines.push(cells.map(escapeCsvCell).join(","));
    }
  }
  return lines.join("\n") + "\n";
}

function slugId(name: string): string {
  const base = normalizeSearchKey(name).replace(/\s+/g, "-");
  return base || uid("node_");
}

/** Imports CSV rows into an existing or blank GraphData */
export function importGraphFromCsv(csvText: string, baseData?: GraphData): GraphData {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error("CSV must have a header row and at least one data row.");
  }
  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, "_"));
  const col = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const iSourceId = col(["source_id", "from_id"]);
  const iSourceName = col(["source_name", "source", "from", "artist_a"]);
  const iSourceKind = col(["source_kind", "from_kind"]);
  const iSourceScene = col(["source_scene", "from_scene", "scene"]);
  const iTargetId = col(["target_id", "to_id"]);
  const iTargetName = col(["target_name", "target", "to", "artist_b"]);
  const iTargetKind = col(["target_kind", "to_kind"]);
  const iTargetScene = col(["target_scene", "to_scene"]);
  const iType = col(["reason_type", "type", "relation"]);
  const iText = col(["reason_text", "text", "reason", "description"]);
  const iYear = col(["year", "date"]);
  const iVerified = col(["verified"]);
  const iSourceUrl = col(["source_url", "citation", "source_ref"]);

  if (iSourceName === -1 && iSourceId === -1) {
    throw new Error("CSV must include a `source` / `source_name` column.");
  }
  if (iTargetName === -1 && iTargetId === -1) {
    throw new Error("CSV must include a `target` / `target_name` column.");
  }
  if (iText === -1) {
    throw new Error("CSV must include a `reason_text` / `text` / `reason` column.");
  }

  const nodes = [...(baseData?.nodes ?? [])];
  const rawLinks = [...(baseData?.links ?? [])];

  const ensureNode = (idVal: string, nameVal: string, kindVal: string, sceneVal: string): string => {
    const cleanName = nameVal || idVal;
    const cleanId = idVal || slugId(cleanName);
    const existing =
      nodes.find((n) => n.id === cleanId) ||
      nodes.find((n) => normalizeSearchKey(n.name) === normalizeSearchKey(cleanName));
    if (existing) {
      if (sceneVal && !existing.scene) existing.scene = sceneVal;
      return existing.id;
    }
    nodes.push({
      id: cleanId,
      name: cleanName,
      kind: kindVal || "person",
      scene: sceneVal || undefined,
    });
    return cleanId;
  };

  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx];
    const sName = iSourceName >= 0 ? r[iSourceName] ?? "" : "";
    const sId = iSourceId >= 0 ? r[iSourceId] ?? "" : "";
    const tName = iTargetName >= 0 ? r[iTargetName] ?? "" : "";
    const tId = iTargetId >= 0 ? r[iTargetId] ?? "" : "";
    const reasonText = r[iText] ?? "";
    if ((!sName && !sId) || (!tName && !tId) || !reasonText) continue;

    const src = ensureNode(
      sId,
      sName,
      iSourceKind >= 0 ? r[iSourceKind] ?? "" : "",
      iSourceScene >= 0 ? r[iSourceScene] ?? "" : ""
    );
    const tgt = ensureNode(
      tId,
      tName,
      iTargetKind >= 0 ? r[iTargetKind] ?? "" : "",
      iTargetScene >= 0 ? r[iTargetScene] ?? "" : ""
    );
    if (src === tgt) continue;

    const rType = (iType >= 0 && r[iType] ? r[iType] : "collaboration").toLowerCase();
    const year = iYear >= 0 && r[iYear] ? r[iYear] : undefined;
    const verRaw = iVerified >= 0 ? (r[iVerified] ?? "").toLowerCase() : "";
    const verified = verRaw === "false" || verRaw === "0" || verRaw === "no" ? false : true;
    const citation = iSourceUrl >= 0 && r[iSourceUrl] ? r[iSourceUrl] : "";

    rawLinks.push({
      id: uid("l_csv_"),
      source: src,
      target: tgt,
      reasons: [
        {
          id: uid("r_csv_"),
          type: rType,
          text: reasonText,
          year,
          verified,
          directed: rType === "influence",
          sources: citation
            ? [/^https?:\/\//i.test(citation) ? { url: citation, label: citation } : { label: citation }]
            : undefined,
        },
      ],
    });
  }

  return normalizeGraphData({
    ...(baseData ?? emptyGraphData()),
    nodes,
    links: rawLinks,
  });
}
