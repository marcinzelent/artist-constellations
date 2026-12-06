import { fingerprintGraph, normalizeGraphData, type DataSourceInfo, type GraphData } from "./types";

export const DEFAULT_DATA_URL = "./data/graph.json";
const STORAGE_KEY = "constellations-state-v1";

export interface StoredState {
  data: GraphData;
  source: DataSourceInfo;
}

export interface UrlPathParams {
  from?: string;
  to?: string;
  mode?: "shortest" | "strongest";
  avoid?: string[];
}

export function getQueryDataUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const val = params.get("data")?.trim();
    return val || null;
  } catch {
    return null;
  }
}

export function getQueryPathParams(): UrlPathParams {
  try {
    const params = new URLSearchParams(window.location.search);
    const from = params.get("from")?.trim() || undefined;
    const to = params.get("to")?.trim() || undefined;
    const rawMode = params.get("mode")?.trim();
    const mode = rawMode === "strongest" || rawMode === "shortest" ? rawMode : undefined;
    const rawAvoid = params.get("avoid")?.trim();
    const avoid = rawAvoid ? rawAvoid.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    return { from, to, mode, avoid };
  } catch {
    return {};
  }
}

export function syncPathParamsToUrl(params: UrlPathParams): void {
  try {
    const u = new URL(window.location.href);
    if (params.from) u.searchParams.set("from", params.from);
    else u.searchParams.delete("from");
    if (params.to) u.searchParams.set("to", params.to);
    else u.searchParams.delete("to");
    if (params.from && params.to && params.mode && params.mode !== "shortest") {
      u.searchParams.set("mode", params.mode);
    } else {
      u.searchParams.delete("mode");
    }
    if (params.avoid && params.avoid.length > 0) {
      u.searchParams.set("avoid", params.avoid.join(","));
    } else {
      u.searchParams.delete("avoid");
    }
    window.history.replaceState(null, "", u.toString());
  } catch {
    /* ignore history errors */
  }
}

export function buildPathShareUrl(params: UrlPathParams): string {
  const u = new URL(window.location.href);
  if (params.from) u.searchParams.set("from", params.from);
  if (params.to) u.searchParams.set("to", params.to);
  if (params.mode && params.mode !== "shortest") u.searchParams.set("mode", params.mode);
  else u.searchParams.delete("mode");
  if (params.avoid && params.avoid.length > 0) u.searchParams.set("avoid", params.avoid.join(","));
  else u.searchParams.delete("avoid");
  return u.toString();
}

export function loadStoredState(): StoredState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    if (!parsed || !parsed.data || !parsed.source) return null;
    const data = normalizeGraphData(parsed.data);
    return {
      data,
      source: {
        kind: parsed.source.kind ?? "file",
        label: typeof parsed.source.label === "string" ? parsed.source.label : "Saved dataset",
        url: typeof parsed.source.url === "string" ? parsed.source.url : undefined,
        modified: Boolean(parsed.source.modified),
        upstreamHash: typeof parsed.source.upstreamHash === "string" ? parsed.source.upstreamHash : undefined,
      },
    };
  } catch {
    return null;
  }
}

export function saveStoredState(state: StoredState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage quota errors */
  }
}

export function clearStoredState(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function labelForUrl(url: string): string {
  if (url === DEFAULT_DATA_URL || url === "/data/graph.json") return "data/graph.json";
  try {
    const u = new URL(url, window.location.href);
    const tail = u.pathname.split("/").filter(Boolean).slice(-2).join("/");
    if (u.origin === window.location.origin) return tail || u.pathname;
    return `${u.hostname}/${tail}`;
  } catch {
    return url;
  }
}

export async function fetchGraphFromUrl(url: string, signal?: AbortSignal): Promise<GraphData> {
  const candidates = url === DEFAULT_DATA_URL ? [DEFAULT_DATA_URL, "/data/graph.json"] : [url];
  const unique = [...new Set(candidates)];
  let lastError: Error | null = null;

  for (const candidate of unique) {
    try {
      const res = await fetch(candidate, {
        cache: "no-cache",
        headers: { Accept: "application/json" },
        signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${res.statusText || "failed to fetch"})`);
      }
      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error("Response was not valid JSON.");
      }
      return normalizeGraphData(parsed);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  const hint =
    window.location.protocol === "file:"
      ? " Browsers block fetching local files over file:// — serve over HTTP or upload the JSON file directly."
      : url !== DEFAULT_DATA_URL
        ? " Check the URL and confirm the server allows cross-origin (CORS) requests."
        : "";
  throw new Error(`Could not load ${url}: ${lastError?.message ?? "unknown error"}.${hint}`);
}

/**
 * Checks whether the upstream JSON file has changed since the user's local edits started.
 */
export async function checkUpstreamChange(
  source: DataSourceInfo
): Promise<{ changed: boolean; upstreamData?: GraphData; newHash?: string }> {
  if (!source.modified || !source.url || !source.upstreamHash) {
    return { changed: false };
  }
  try {
    const upstream = await fetchGraphFromUrl(source.url);
    const hash = fingerprintGraph(upstream);
    if (hash !== source.upstreamHash) {
      return { changed: true, upstreamData: upstream, newHash: hash };
    }
    return { changed: false };
  } catch {
    return { changed: false };
  }
}

export async function readGraphFromFile(file: File): Promise<GraphData> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`"${file.name}" is not valid JSON.`);
  }
  return normalizeGraphData(parsed);
}

export function buildShareUrl(dataUrl: string): string {
  const u = new URL(window.location.href);
  u.searchParams.set("data", dataUrl);
  return u.toString();
}
