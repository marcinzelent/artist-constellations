import { useEffect, useMemo, useState } from "react";
import { buildShareUrl, DEFAULT_DATA_URL, readGraphFromFile } from "../dataSource";
import {
  exportGraphToCsv,
  importGraphFromCsv,
  normalizeGraphData,
  validateGraphSchema,
  type DataSourceInfo,
  type GraphData,
} from "../types";
import { Btn, Section, inputCls } from "./ui";

export function DataPanel({
  data,
  source,
  loading,
  error,
  upstreamConflict,
  onResolveConflict,
  onLoadUrl,
  onImportFile,
  onApplyRawJson,
  onExportImage,
  onStartBlank,
}: {
  data: GraphData;
  source: DataSourceInfo;
  loading: boolean;
  error: string | null;
  upstreamConflict?: GraphData | null;
  onResolveConflict?: (action: "reload" | "merge" | "keep") => void;
  onLoadUrl: (url: string) => Promise<void>;
  onImportFile: (d: GraphData, filename: string) => void;
  onApplyRawJson: (d: GraphData) => void;
  onExportImage: (format: "svg" | "png") => void;
  onStartBlank: () => void;
}) {
  const [urlInput, setUrlInput] = useState(source.url ?? DEFAULT_DATA_URL);
  const [copied, setCopied] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [csvMode, setCsvMode] = useState<"merge" | "replace">("merge");
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [jsonErrors, setJsonErrors] = useState<string[]>([]);

  useEffect(() => {
    if (source.url) setUrlInput(source.url);
  }, [source.url]);

  const stats = useMemo(() => {
    let reasons = 0;
    let verified = 0;
    let cited = 0;
    for (const l of data.links) {
      for (const r of l.reasons) {
        reasons++;
        if (r.verified !== false) verified++;
        if (r.sources && r.sources.length > 0) cited++;
      }
    }
    return { reasons, verified, unverified: reasons - verified, cited };
  }, [data.links]);

  const exportJson = () => {
    const clean = JSON.stringify(data, null, 2) + "\n";
    const blob = new Blob([clean], { type: "application/json" });
    const u = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = u;
    el.download = "graph.json";
    el.click();
    URL.revokeObjectURL(u);
  };

  const exportCsv = () => {
    const csv = exportGraphToCsv(data);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const u = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = u;
    el.download = "graph-connections.csv";
    el.click();
    URL.revokeObjectURL(u);
  };

  const openRawEditor = () => {
    setJsonText(JSON.stringify(data, null, 2));
    setJsonErrors([]);
    setJsonOpen(true);
  };

  const applyRawEditor = () => {
    try {
      const parsed = JSON.parse(jsonText);
      const schemaIssues = validateGraphSchema(parsed);
      if (schemaIssues.length > 0) {
        setJsonErrors(schemaIssues.slice(0, 6));
        return;
      }
      const normalized = normalizeGraphData(parsed);
      onApplyRawJson(normalized);
      setJsonOpen(false);
      setJsonErrors([]);
    } catch (e) {
      setJsonErrors([e instanceof Error ? e.message : "Invalid JSON"]);
    }
  };

  return (
    <div>
      {upstreamConflict && onResolveConflict && (
        <div className="border-b border-amber-400/20 bg-amber-400/10 px-5 py-4 text-xs text-amber-200">
          <div className="font-bold text-amber-300">Upstream dataset changed</div>
          <p className="mt-1 leading-relaxed text-amber-100/80">
            <code className="text-amber-200">{source.label}</code> was updated since your local browser edits started (
            {upstreamConflict.nodes.length} nodes, {upstreamConflict.links.length} links).
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Btn variant="primary" onClick={() => onResolveConflict("merge")}>
              Merge upstream + local
            </Btn>
            <Btn onClick={() => onResolveConflict("reload")}>Use upstream</Btn>
            <Btn onClick={() => onResolveConflict("keep")}>Keep local</Btn>
          </div>
        </div>
      )}

      <Section title="Active dataset">
        <div className="rounded-lg bg-white/[0.03] p-3 ring-1 ring-white/5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate font-mono text-xs font-semibold text-zinc-100" title={source.url ?? source.label}>
                {source.label}
              </div>
              <div className="mt-1 text-[11px] text-zinc-400">
                {data.nodes.length} nodes · {data.links.length} connections · {stats.reasons} reasons
              </div>
              <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-zinc-500">
                <span className="text-emerald-400">✓ {stats.verified} verified</span>
                {stats.unverified > 0 && <span className="text-amber-300">? {stats.unverified} unverified</span>}
                <span>📖 {stats.cited} cited</span>
              </div>
            </div>
            {source.modified && (
              <span className="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                edited
              </span>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {source.url && (
              <Btn
                disabled={loading}
                onClick={() => {
                  if (!source.modified || confirm("Reload from source? Unexported local edits will be replaced.")) {
                    void onLoadUrl(source.url!);
                  }
                }}
              >
                {loading ? "Loading…" : "↻ Reload source"}
              </Btn>
            )}
            {source.url !== DEFAULT_DATA_URL && (
              <Btn
                disabled={loading}
                onClick={() => {
                  if (!source.modified || confirm("Load data/graph.json? Unexported local edits will be replaced.")) {
                    void onLoadUrl(DEFAULT_DATA_URL);
                  }
                }}
              >
                Load data/graph.json
              </Btn>
            )}
            <Btn
              variant="danger"
              onClick={() => {
                if (data.nodes.length === 0 || confirm("Clear the graph and start blank?")) {
                  onStartBlank();
                }
              }}
            >
              Blank graph
            </Btn>
          </div>
          {error && (
            <p className="mt-2.5 rounded-md bg-rose-500/10 px-2.5 py-2 text-xs leading-relaxed text-rose-300 ring-1 ring-rose-500/20">
              {error}
            </p>
          )}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
          Graph data lives outside the app code in <code className="text-zinc-300">public/data/graph.json</code>. Browser
          edits auto-save locally; export to save them back to the file.
        </p>
      </Section>

      <Section title="Load from JSON URL">
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = urlInput.trim();
            if (!trimmed) return;
            if (!source.modified || confirm("Replace current graph with data from this URL?")) {
              void onLoadUrl(trimmed);
            }
          }}
        >
          <input
            className={`${inputCls} font-mono text-xs`}
            placeholder="./data/graph.json or https://…"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Btn type="submit" variant="primary" disabled={loading || !urlInput.trim()}>
              {loading ? "Fetching…" : "Load URL"}
            </Btn>
            {source.url && (
              <Btn
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(buildShareUrl(source.url!));
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  } catch {
                    prompt("Shareable link:", buildShareUrl(source.url!));
                  }
                }}
              >
                {copied ? "Copied link" : "Copy ?data= link"}
              </Btn>
            )}
          </div>
        </form>
      </Section>

      <Section title="JSON, CSV & raw editor">
        <div className="flex flex-wrap gap-2">
          <label className="cursor-pointer rounded-lg bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:bg-white/10">
            Upload .json
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setFileError(null);
                try {
                  const parsed = await readGraphFromFile(f);
                  onImportFile(parsed, f.name);
                } catch (err) {
                  setFileError(err instanceof Error ? err.message : "Could not read JSON file.");
                }
              }}
            />
          </label>
          <Btn onClick={exportJson}>Export .json</Btn>
          <Btn onClick={openRawEditor}>Edit raw JSON</Btn>
        </div>

        <div className="mt-3 border-t border-white/5 pt-3">
          <div className="mb-2 flex items-center justify-between text-xs text-zinc-400">
            <span>Spreadsheet CSV import / export</span>
            <select
              value={csvMode}
              onChange={(e) => setCsvMode(e.target.value as "merge" | "replace")}
              className="rounded border border-white/10 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300"
            >
              <option value="merge">Merge into graph</option>
              <option value="replace">Replace graph</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="cursor-pointer rounded-lg bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:bg-white/10">
              Import .csv
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setFileError(null);
                  try {
                    const text = await f.text();
                    const next = importGraphFromCsv(text, csvMode === "merge" ? data : undefined);
                    onImportFile(next, f.name);
                  } catch (err) {
                    setFileError(err instanceof Error ? err.message : "Could not import CSV file.");
                  }
                }}
              />
            </label>
            <Btn onClick={exportCsv}>Export .csv</Btn>
          </div>
        </div>

        {fileError && <p className="mt-2 text-xs text-rose-300">{fileError}</p>}
      </Section>

      <Section title="Export graph image">
        <div className="flex flex-wrap gap-2">
          <Btn variant="primary" onClick={() => onExportImage("png")}>
            🖼 Export PNG (2×)
          </Btn>
          <Btn onClick={() => onExportImage("svg")}>Export SVG vector</Btn>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
          Exports the current viewport, active layout mode (Force or Timeline), and highlighted path.
        </p>
      </Section>

      {jsonOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0e0e17] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-white">Raw dataset JSON</h3>
                <p className="text-[11px] text-zinc-500">
                  Validated against <code className="text-zinc-300">public/data/schema.json</code> structure on apply
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJsonOpen(false)}
                className="rounded-lg px-2.5 py-1 text-sm text-zinc-400 hover:bg-white/5 hover:text-white"
              >
                ✕
              </button>
            </div>
            <textarea
              spellCheck={false}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              className="min-h-0 flex-1 resize-none bg-[#09090f] p-4 font-mono text-xs leading-relaxed text-zinc-200 outline-none"
            />
            {jsonErrors.length > 0 && (
              <div className="space-y-0.5 border-t border-rose-500/20 bg-rose-500/10 px-5 py-2 text-xs text-rose-300">
                {jsonErrors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between border-t border-white/10 px-5 py-3">
              <span className="text-[11px] text-zinc-500">
                Required: <code className="text-zinc-300">nodes[].id/name</code>,{" "}
                <code className="text-zinc-300">links[].source/target/reasons[].text</code>
              </span>
              <div className="flex gap-2">
                <Btn onClick={() => setJsonOpen(false)}>Cancel</Btn>
                <Btn variant="primary" onClick={applyRawEditor}>
                  Validate &amp; Apply
                </Btn>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
