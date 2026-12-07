import { normalizeGraphData, type GraphData } from "./types";

export const DEFAULT_DATA_URL = "./data/graph.json";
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
      ? " Browsers block fetching local files over file:// — serve the app over HTTP."
      : url !== DEFAULT_DATA_URL
        ? " Check the URL and confirm the server allows cross-origin (CORS) requests."
        : "";
  throw new Error(`Could not load ${url}: ${lastError?.message ?? "unknown error"}.${hint}`);
}
