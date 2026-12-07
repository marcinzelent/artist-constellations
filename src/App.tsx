import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DataPanel } from "./components/DataPanel";
import GraphCanvas, { type ColorMode, type LayoutMode } from "./components/GraphCanvas";
import { EditPanel, LinkPanel, NodePanel, PathPanel } from "./components/Panels";
import { Btn, KindIcon, SceneChip, Section } from "./components/ui";
import {
  checkUpstreamChange,
  clearStoredState,
  DEFAULT_DATA_URL,
  fetchGraphFromUrl,
  getQueryDataUrl,
  getQueryPathParams,
  labelForUrl,
  loadStoredState,
  readGraphFromFile,
  saveStoredState,
  syncPathParamsToUrl,
} from "./dataSource";
import {
  alternativePaths,
  bfsDistances,
  buildAdj,
  datasetYearBounds,
  getSuggestedPaths,
  linkScore,
  reasonMatchesYearRange,
  strengthLevel,
  STRENGTH_LABELS,
} from "./graph";
import {
  emptyGraphData,
  fingerprintGraph,
  matchesNodeQuery,
  normalizeGraphData,
  resolveKindMap,
  resolveReasonMap,
  resolveSceneMap,
  strokeDashForPattern,
  uid,
  type DataSourceInfo,
  type GraphData,
  type KindMeta,
  type SceneMeta,
} from "./types";

type Tab = "explore" | "path" | "edit" | "data";

export default function App() {
  const [data, setData] = useState<GraphData>(() => emptyGraphData());
  const [past, setPast] = useState<GraphData[]>([]);
  const [future, setFuture] = useState<GraphData[]>([]);
  const [source, setSource] = useState<DataSourceInfo>({
    kind: "url",
    label: labelForUrl(DEFAULT_DATA_URL),
    url: DEFAULT_DATA_URL,
    modified: false,
  });
  const [upstreamConflict, setUpstreamConflict] = useState<GraphData | null>(null);
  const [datasetKey, setDatasetKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [readyToPersist, setReadyToPersist] = useState(false);

  const initialPathParams = useMemo(() => getQueryPathParams(), []);
  const [tab, setTab] = useState<Tab>(() => (initialPathParams.from && initialPathParams.to ? "path" : "explore"));
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [selectedLink, setSelectedLink] = useState<string | null>(null);
  const [from, setFrom] = useState(initialPathParams.from ?? "");
  const [to, setTo] = useState(initialPathParams.to ?? "");
  const [mode, setMode] = useState<"shortest" | "strongest">(initialPathParams.mode ?? "shortest");
  const [avoidNodes, setAvoidNodes] = useState<string[]>(initialPathParams.avoid ?? []);
  const [pathIndex, setPathIndex] = useState(0);

  // Filters & view state
  const [minStrength, setMinStrength] = useState(1);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [backboneOnly, setBackboneOnly] = useState(false);
  const [disabledTypes, setDisabledTypes] = useState<Set<string>>(new Set());
  const [disabledScenes, setDisabledScenes] = useState<Set<string>>(new Set());
  const [yearBounds, setYearBounds] = useState<[number, number]>([1970, 2025]);
  const [yearFilter, setYearFilter] = useState<[number, number]>([1970, 2025]);
  const [includeUndated, setIncludeUndated] = useState(true);

  const [layoutMode, setLayoutMode] = useState<LayoutMode>("force");
  const [colorMode, setColorMode] = useState<ColorMode>("kind");
  const [search, setSearch] = useState("");
  const [focusRequest, setFocusRequest] = useState<{ id: string; n: number } | null>(null);
  const [exportTrigger, setExportTrigger] = useState<{ format: "svg" | "png"; n: number } | null>(null);
  const [zoomCommand, setZoomCommand] = useState<{ action: "in" | "out" | "fit"; n: number } | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [draggingFile, setDraggingFile] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const applyDatasetBounds = useCallback((loaded: GraphData) => {
    const bounds = datasetYearBounds(loaded);
    setYearBounds(bounds);
    setYearFilter(bounds);
  }, []);

  const resetSelection = useCallback((keepUrlPath = false) => {
    setSelectedNode(null);
    setSelectedLink(null);
    if (!keepUrlPath) {
      setFrom("");
      setTo("");
      setAvoidNodes([]);
    }
    setPathIndex(0);
    setDisabledTypes(new Set());
    setDisabledScenes(new Set());
    setVerifiedOnly(false);
    setBackboneOnly(false);
    setMinStrength(1);
    setPast([]);
    setFuture([]);
  }, []);

  const loadFromUrl = useCallback(
    async (url: string, opts?: { updateQuery?: boolean; keepUrlPath?: boolean }) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      setLoadError(null);
      setUpstreamConflict(null);
      try {
        const loaded = await fetchGraphFromUrl(url, ctrl.signal);
        const hash = fingerprintGraph(loaded);
        setData(loaded);
        applyDatasetBounds(loaded);
        setSource({
          kind: "url",
          label: labelForUrl(url),
          url,
          modified: false,
          upstreamHash: hash,
        });
        setDatasetKey((k) => k + 1);
        resetSelection(opts?.keepUrlPath);
        clearStoredState();
        if (opts?.updateQuery) {
          try {
            const u = new URL(window.location.href);
            if (url === DEFAULT_DATA_URL) u.searchParams.delete("data");
            else u.searchParams.set("data", url);
            window.history.replaceState(null, "", u.toString());
          } catch {
            /* ignore history errors */
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setLoadError(err instanceof Error ? err.message : "Failed to load dataset.");
      } finally {
        setLoading(false);
        setReadyToPersist(true);
      }
    },
    [applyDatasetBounds, resetSelection]
  );

  // Initial load: ?data=<url> -> localStorage (if modified or local file/blank) -> fetch ./data/graph.json
  useEffect(() => {
    const hasUrlPath = Boolean(initialPathParams.from || initialPathParams.to);
    const queryUrl = getQueryDataUrl();
    if (queryUrl) {
      void loadFromUrl(queryUrl, { keepUrlPath: hasUrlPath });
      return;
    }
    const stored = loadStoredState();
    if (stored && (stored.source.modified || stored.source.kind !== "url")) {
      setData(stored.data);
      applyDatasetBounds(stored.data);
      setSource(stored.source);
      setDatasetKey((k) => k + 1);
      setLoading(false);
      setReadyToPersist(true);
      // Check if upstream graph.json has changed since local edits started
      void checkUpstreamChange(stored.source).then((res) => {
        if (res.changed && res.upstreamData) {
          setUpstreamConflict(res.upstreamData);
        }
      });
      return;
    }
    const initialUrl = stored?.source.url ?? DEFAULT_DATA_URL;
    void loadFromUrl(initialUrl, { keepUrlPath: hasUrlPath });
    return () => abortRef.current?.abort();
  }, [loadFromUrl, applyDatasetBounds, initialPathParams.from, initialPathParams.to]);

  // Persist local edits & imported files
  useEffect(() => {
    if (!readyToPersist) return;
    if (source.kind === "url" && !source.modified) {
      if (source.url && source.url !== DEFAULT_DATA_URL) {
        saveStoredState({ data, source });
      } else {
        clearStoredState();
      }
      return;
    }
    saveStoredState({ data, source });
  }, [data, source, readyToPersist]);

  // Sync path parameters to URL so traced paths can be shared
  useEffect(() => {
    if (!readyToPersist) return;
    syncPathParamsToUrl({
      from: from || undefined,
      to: to || undefined,
      mode,
      avoid: avoidNodes.length ? avoidNodes : undefined,
    });
  }, [from, to, mode, avoidNodes, readyToPersist]);

  // Helper for user mutations with Undo/Redo history
  const mutateData = useCallback((updater: (prev: GraphData) => GraphData) => {
    setData((prev) => {
      const next = updater(prev);
      setPast((h) => [...h.slice(-29), prev]);
      setFuture([]);
      return next;
    });
    setSource((prev) => (prev.modified ? prev : { ...prev, modified: true }));
  }, []);

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setData((cur) => {
        setFuture((f) => [cur, ...f.slice(0, 29)]);
        return previous;
      });
      showToast("Undid last change");
      return prevPast.slice(0, -1);
    });
  }, [showToast]);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setData((cur) => {
        setPast((p) => [...p.slice(-29), cur]);
        return next;
      });
      showToast("Redid change");
      return prevFuture.slice(1);
    });
  }, [showToast]);

  const resolveUpstreamConflict = useCallback(
    (action: "reload" | "merge" | "keep") => {
      if (!upstreamConflict) return;
      if (action === "reload") {
        setData(upstreamConflict);
        applyDatasetBounds(upstreamConflict);
        setSource((prev) => ({
          ...prev,
          modified: false,
          upstreamHash: fingerprintGraph(upstreamConflict),
        }));
        setDatasetKey((k) => k + 1);
        setUpstreamConflict(null);
        showToast("Loaded updated upstream dataset");
      } else if (action === "merge") {
        const merged = normalizeGraphData({
          ...upstreamConflict,
          nodes: [...upstreamConflict.nodes, ...data.nodes],
          links: [...upstreamConflict.links, ...data.links],
        });
        mutateData(() => merged);
        setSource((prev) => ({
          ...prev,
          modified: true,
          upstreamHash: fingerprintGraph(upstreamConflict),
        }));
        setUpstreamConflict(null);
        showToast("Merged upstream dataset with your local edits");
      } else {
        setSource((prev) => ({
          ...prev,
          upstreamHash: fingerprintGraph(upstreamConflict),
        }));
        setUpstreamConflict(null);
      }
    },
    [upstreamConflict, data, applyDatasetBounds, mutateData, showToast]
  );

  const importFileData = useCallback(
    (loaded: GraphData, filename: string) => {
      setData(loaded);
      applyDatasetBounds(loaded);
      setSource({ kind: "file", label: filename, modified: false });
      setDatasetKey((k) => k + 1);
      setLoadError(null);
      resetSelection();
      showToast(`Loaded ${filename} (${loaded.nodes.length} nodes)`);
    },
    [applyDatasetBounds, resetSelection, showToast]
  );

  // Window-wide drag and drop for .json files
  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        dragDepth.current++;
        setDraggingFile(true);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    const onDragLeave = () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDraggingFile(false);
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDraggingFile(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      try {
        const parsed = await readGraphFromFile(file);
        importFileData(parsed, file.name);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Could not read dropped file.");
        setTab("data");
      }
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [importFileData]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (isInput) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        if (isInput) return;
        e.preventDefault();
        redo();
        return;
      }

      if (isInput) {
        if (e.key === "Escape") target.blur();
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "?") {
        e.preventDefault();
        setShowHelp((s) => !s);
      } else if (e.key === "Escape") {
        if (showHelp) setShowHelp(false);
        else if (showFilters) setShowFilters(false);
        else {
          setSelectedNode(null);
          setSelectedLink(null);
        }
      } else if (e.key === "t" || e.key === "T") {
        setLayoutMode((m) => (m === "force" ? "timeline" : "force"));
      } else if (e.key === "+" || e.key === "=") {
        setZoomCommand({ action: "in", n: Date.now() });
      } else if (e.key === "-" || e.key === "_") {
        setZoomCommand({ action: "out", n: Date.now() });
      } else if (e.key === "0" || e.key === "f" || e.key === "F") {
        setZoomCommand({ action: "fit", n: Date.now() });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo, showHelp, showFilters]);

  // Dynamic schema resolved from active dataset
  const kindMap = useMemo(() => resolveKindMap(data), [data]);
  const sceneMap = useMemo(() => resolveSceneMap(data), [data]);
  const reasonMap = useMemo(() => resolveReasonMap(data), [data]);
  const reasonKeys = useMemo(() => Object.keys(reasonMap), [reasonMap]);
  const sceneKeys = useMemo(() => Object.keys(sceneMap), [sceneMap]);

  const title = data.meta?.title || "Constellations";
  const subtitle = data.meta?.subtitle || "Interactive relationship graph";

  useEffect(() => {
    document.title = data.meta?.subtitle ? `${title} — ${data.meta.subtitle}` : title;
  }, [title, data.meta?.subtitle]);

  // Visible nodes (respecting scene & backbone filters) & visible links (respecting type, strength, verified, and year range)
  const sceneFilteredNodes = useMemo(
    () => data.nodes.filter((n) => !n.scene || !disabledScenes.has(n.scene)),
    [data.nodes, disabledScenes]
  );
  const sceneNodeIdSet = useMemo(() => new Set(sceneFilteredNodes.map((n) => n.id)), [sceneFilteredNodes]);

  const isYearFiltered = yearFilter[0] > yearBounds[0] || yearFilter[1] < yearBounds[1] || !includeUndated;

  const baseVisibleLinks = useMemo(
    () =>
      data.links
        .filter((l) => sceneNodeIdSet.has(l.source) && sceneNodeIdSet.has(l.target))
        .map((l) => ({
          ...l,
          reasons: l.reasons.filter((r) => {
            if (disabledTypes.has(r.type)) return false;
            if (verifiedOnly && r.verified === false) return false;
            if (isYearFiltered && !reasonMatchesYearRange(r, yearFilter[0], yearFilter[1], includeUndated)) {
              return false;
            }
            return true;
          }),
        }))
        .filter((l) => l.reasons.length > 0 && strengthLevel(linkScore(l, reasonMap)) >= minStrength),
    [
      data.links,
      sceneNodeIdSet,
      disabledTypes,
      verifiedOnly,
      isYearFiltered,
      yearFilter,
      includeUndated,
      minStrength,
      reasonMap,
    ]
  );

  const visibleNodes = useMemo(() => {
    if (!backboneOnly) return sceneFilteredNodes;
    const deg = new Map<string, number>();
    for (const l of baseVisibleLinks) {
      deg.set(l.source, (deg.get(l.source) ?? 0) + 1);
      deg.set(l.target, (deg.get(l.target) ?? 0) + 1);
    }
    return sceneFilteredNodes.filter((n) => (deg.get(n.id) ?? 0) >= 2);
  }, [backboneOnly, sceneFilteredNodes, baseVisibleLinks]);

  const visibleNodeIdSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleLinks = useMemo(() => {
    if (!backboneOnly) return baseVisibleLinks;
    return baseVisibleLinks.filter((l) => visibleNodeIdSet.has(l.source) && visibleNodeIdSet.has(l.target));
  }, [backboneOnly, baseVisibleLinks, visibleNodeIdSet]);

  const filteredData = useMemo(() => ({ ...data, nodes: visibleNodes, links: visibleLinks }), [data, visibleNodes, visibleLinks]);
  const adj = useMemo(() => buildAdj(filteredData), [filteredData]);
  const fullAdj = useMemo(() => buildAdj(data), [data]);

  const distances = useMemo(() => (selectedNode ? bfsDistances(adj, selectedNode) : null), [adj, selectedNode]);
  const avoidSet = useMemo(() => new Set(avoidNodes), [avoidNodes]);
  const paths = useMemo(
    () => (from && to && from !== to ? alternativePaths(adj, from, to, mode, reasonMap, 4, avoidSet) : []),
    [adj, from, to, mode, reasonMap, avoidSet]
  );
  useEffect(() => setPathIndex(0), [from, to, mode, avoidNodes]);
  const activePath = tab === "path" ? paths[pathIndex] : undefined;

  const suggestedPaths = useMemo(() => getSuggestedPaths(data, fullAdj, 8), [data, fullAdj]);

  const selectNode = (id: string | null, focus = false) => {
    setSelectedNode(id);
    setSelectedLink(null);
    if (!id && colorMode === "distance") setColorMode("kind");
    if (id) {
      if (backboneOnly && !visibleNodeIdSet.has(id) && sceneNodeIdSet.has(id)) {
        setBackboneOnly(false);
        showToast("Disabled backbone filter to reveal single-connection node");
      }
      if (tab === "edit" || tab === "data") setTab("explore");
      setSidebarOpen(true);
      if (focus) setFocusRequest({ id, n: Date.now() });
    }
  };

  const selectLink = (id: string | null) => {
    setSelectedLink(id);
    if (id) {
      setSelectedNode(null);
      setSidebarOpen(true);
      if (tab !== "explore") setTab("explore");
    }
  };

  const handleCanvasNode = (id: string | null) => {
    if (tab === "path" && id) {
      if (!from || (from && to)) {
        setFrom(id);
        if (from && to) setTo("");
      } else {
        setTo(id);
      }
      setSelectedNode(id);
      return;
    }
    selectNode(id);
  };

  // Search matching names, aliases, scenes, and tags
  const searchResults = useMemo(() => {
    const q = search.trim();
    if (!q) return [];
    const out: { node: GraphData["nodes"][number]; matchedAlias?: string }[] = [];
    for (const n of data.nodes) {
      const m = matchesNodeQuery(n, q, sceneMap);
      if (m.matched) {
        out.push({ node: n, matchedAlias: m.matchedAlias });
        if (out.length >= 8) break;
      }
    }
    return out;
  }, [search, data.nodes, sceneMap]);

  const topConnected = useMemo(() => {
    const deg = new Map<string, number>();
    for (const l of visibleLinks) {
      const s = linkScore(l, reasonMap);
      deg.set(l.source, (deg.get(l.source) ?? 0) + s);
      deg.set(l.target, (deg.get(l.target) ?? 0) + s);
    }
    const hasPersons = visibleNodes.some((n) => n.kind === "person");
    const pool = hasPersons ? visibleNodes.filter((n) => n.kind === "person") : visibleNodes;
    return {
      label: hasPersons ? "Most connected people" : "Most connected nodes",
      items: pool
        .map((n) => ({ n, s: Number((deg.get(n.id) ?? 0).toFixed(1)) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 8),
    };
  }, [visibleNodes, visibleLinks, reasonMap]);

  const selLinkObj = selectedLink ? data.links.find((l) => l.id === selectedLink) : undefined;
  const activeFilterCount =
    (minStrength > 1 ? 1 : 0) +
    (verifiedOnly ? 1 : 0) +
    (backboneOnly ? 1 : 0) +
    (isYearFiltered ? 1 : 0) +
    reasonKeys.filter((k) => disabledTypes.has(k)).length +
    sceneKeys.filter((k) => disabledScenes.has(k)).length;

  const resetAllFilters = () => {
    setMinStrength(1);
    setVerifiedOnly(false);
    setBackboneOnly(false);
    setDisabledTypes(new Set());
    setDisabledScenes(new Set());
    setYearFilter(yearBounds);
    setIncludeUndated(true);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0b0b12] text-zinc-100">
      {/* Header */}
      <header className="z-20 flex items-center gap-2 border-b border-white/5 bg-[#0e0e17]/90 px-3 py-2.5 backdrop-blur sm:gap-3 sm:px-5">
        <button
          type="button"
          onClick={() => setSidebarOpen((s) => !s)}
          title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/10 bg-zinc-900 text-sm text-zinc-300 hover:bg-zinc-800"
          aria-label="Toggle sidebar"
        >
          ☰
        </button>

        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-amber-300 via-rose-400 to-fuchsia-500 text-lg font-black text-zinc-950">
            ⌁
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-black leading-tight tracking-tight sm:text-base">{title}</h1>
            <p className="hidden truncate text-[11px] text-zinc-500 sm:block">{subtitle}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setTab("data");
            setSidebarOpen(true);
          }}
          title="Manage external data source"
          className="ml-1 hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200 lg:inline-flex"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              loading
                ? "animate-pulse bg-sky-400"
                : loadError
                  ? "bg-rose-400"
                  : upstreamConflict
                    ? "bg-amber-400"
                    : source.modified
                      ? "bg-amber-400"
                      : "bg-emerald-400"
            }`}
          />
          <span className="max-w-[160px] truncate">{loading ? "loading…" : source.label}</span>
          {source.modified && <span className="text-[10px] text-amber-300">*</span>}
        </button>

        {/* Undo / Redo buttons */}
        <div className="hidden items-center gap-1 sm:flex">
          <button
            type="button"
            disabled={past.length === 0}
            onClick={undo}
            title="Undo (Ctrl/Cmd+Z)"
            className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-35"
          >
            ↶
          </button>
          <button
            type="button"
            disabled={future.length === 0}
            onClick={redo}
            title="Redo (Ctrl/Cmd+Shift+Z)"
            className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-35"
          >
            ↷
          </button>
        </div>

        {/* Search box */}
        <div className="relative ml-auto w-44 sm:w-64 md:w-72">
          <input
            ref={searchInputRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchResults[0]) {
                selectNode(searchResults[0].node.id, true);
                setSearch("");
              }
            }}
            placeholder="Search names, aliases, scenes… (/)"
            className="w-full rounded-lg border border-white/10 bg-zinc-900 px-3 py-1.5 pl-8 text-xs outline-none focus:border-amber-400/60 sm:py-2 sm:text-sm"
          />
          <span className="pointer-events-none absolute left-2.5 top-1.5 text-zinc-500 sm:top-2">⌕</span>
          {searchResults.length > 0 && (
            <ul className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-white/10 bg-zinc-900 shadow-2xl">
              {searchResults.map(({ node: n, matchedAlias }) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      selectNode(n.id, true);
                      setSearch("");
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-white/5"
                  >
                    <KindIcon kind={n.kind} kindMap={kindMap} />
                    <span className="truncate">{n.name}</span>
                    {matchedAlias && (
                      <span className="ml-auto shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-400">
                        aka {matchedAlias}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowFilters((s) => !s)}
          className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-semibold sm:px-3 sm:py-2 ${
            showFilters || activeFilterCount > 0
              ? "border-amber-400/50 bg-amber-400/10 text-amber-300"
              : "border-white/10 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
          }`}
        >
          Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ""}
        </button>

        <button
          type="button"
          onClick={() => setShowHelp((s) => !s)}
          title="Keyboard shortcuts (?)"
          className="hidden h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 bg-zinc-900 text-xs font-bold text-zinc-400 hover:bg-zinc-800 hover:text-white sm:grid"
        >
          ?
        </button>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Collapsible Sidebar (desktop left pane / mobile bottom drawer) */}
        {sidebarOpen && (
          <aside className="z-20 flex max-h-[48vh] w-full shrink-0 flex-col border-b border-white/5 bg-[#0e0e17] md:max-h-none md:w-[385px] md:border-b-0 md:border-r">
            <nav className="grid grid-cols-4 gap-1 border-b border-white/5 p-2">
              {(
                [
                  ["explore", "Explore"],
                  ["path", "Trace"],
                  ["edit", "Edit"],
                  ["data", "Data"],
                ] as [Tab, string][]
              ).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`relative rounded-lg py-2 text-xs font-bold transition ${
                    tab === t ? "bg-white/10 text-white" : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  {label}
                  {t === "data" && (source.modified || loadError || upstreamConflict) && (
                    <span
                      className={`ml-1 inline-block h-1.5 w-1.5 rounded-full align-middle ${
                        loadError ? "bg-rose-400" : "bg-amber-400"
                      }`}
                    />
                  )}
                </button>
              ))}
            </nav>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {tab === "explore" &&
                (selLinkObj ? (
                  <LinkPanel
                    data={data}
                    kindMap={kindMap}
                    reasonMap={reasonMap}
                    link={selLinkObj}
                    onSelectNode={(id) => selectNode(id, true)}
                    onUpdateLink={(nl) => {
                      mutateData((d) => ({
                        ...d,
                        links: d.links.map((l) => (l.id === nl.id ? nl : l)).filter((l) => l.reasons.length > 0),
                      }));
                      if (nl.reasons.length === 0) setSelectedLink(null);
                    }}
                    onDeleteLink={(id) => {
                      mutateData((d) => ({ ...d, links: d.links.filter((l) => l.id !== id) }));
                      setSelectedLink(null);
                    }}
                  />
                ) : selectedNode && data.nodes.some((n) => n.id === selectedNode) ? (
                  <NodePanel
                    key={selectedNode}
                    data={data}
                    kindMap={kindMap}
                    sceneMap={sceneMap}
                    reasonMap={reasonMap}
                    nodeId={selectedNode}
                    distances={distances}
                    colorByDistance={colorMode === "distance"}
                    onToggleColorByDistance={(b) => setColorMode(b ? "distance" : "kind")}
                    onFilterScene={(sc) => {
                      setColorMode("scene");
                      setDisabledScenes((prev) => {
                        const allOther = sceneKeys.filter((k) => k !== sc);
                        const alreadySolo = allOther.every((k) => prev.has(k)) && !prev.has(sc);
                        return alreadySolo ? new Set() : new Set(allOther);
                      });
                    }}
                    onSelectNode={(id) => selectNode(id, true)}
                    onSelectLink={selectLink}
                    onTraceFrom={() => {
                      setFrom(selectedNode);
                      if (to === selectedNode) setTo("");
                      setTab("path");
                    }}
                    onTraceTo={() => {
                      setTo(selectedNode);
                      if (from === selectedNode) setFrom("");
                      setTab("path");
                    }}
                    onUpdateNode={(nn) =>
                      mutateData((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === nn.id ? nn : n)) }))
                    }
                    onDeleteNode={(id) => {
                      mutateData((d) => ({
                        ...d,
                        nodes: d.nodes.filter((n) => n.id !== id),
                        links: d.links.filter((l) => l.source !== id && l.target !== id),
                      }));
                      setSelectedNode(null);
                    }}
                  />
                ) : (
                  <Overview
                    data={data}
                    visibleNodeCount={visibleNodes.length}
                    visibleLinkCount={visibleLinks.length}
                    kindMap={kindMap}
                    sceneMap={sceneMap}
                    loading={loading}
                    suggestions={suggestedPaths}
                    top={topConnected}
                    disabledScenes={disabledScenes}
                    onToggleScene={(sc) => {
                      setColorMode("scene");
                      setDisabledScenes((prev) => {
                        const next = new Set(prev);
                        if (next.has(sc)) next.delete(sc);
                        else next.add(sc);
                        return next;
                      });
                    }}
                    onSelect={(id) => selectNode(id, true)}
                    onSuggest={(a, b) => {
                      setFrom(a);
                      setTo(b);
                      setTab("path");
                    }}
                    onOpenData={() => setTab("data")}
                    onOpenEdit={() => setTab("edit")}
                  />
                ))}

              {tab === "path" && (
                <PathPanel
                  data={data}
                  kindMap={kindMap}
                  reasonMap={reasonMap}
                  from={from}
                  to={to}
                  setFrom={setFrom}
                  setTo={setTo}
                  mode={mode}
                  setMode={setMode}
                  avoidNodes={avoidNodes}
                  onToggleAvoidNode={(id) =>
                    setAvoidNodes((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
                  }
                  onClearAvoidNodes={() => setAvoidNodes([])}
                  paths={paths}
                  pathIndex={pathIndex}
                  setPathIndex={setPathIndex}
                  onSelectNode={(id) => setFocusRequest({ id, n: Date.now() })}
                />
              )}

              {tab === "edit" && (
                <EditPanel
                  data={data}
                  kindMap={kindMap}
                  sceneMap={sceneMap}
                  reasonMap={reasonMap}
                  onAddNode={(n) => {
                    mutateData((d) => ({ ...d, nodes: [...d.nodes, n] }));
                    setTimeout(() => setFocusRequest({ id: n.id, n: Date.now() }), 350);
                  }}
                  onAddReason={(a, b, r) =>
                    mutateData((d) => {
                      const ex = d.links.find(
                        (l) => (l.source === a && l.target === b) || (l.source === b && l.target === a)
                      );
                      if (ex) {
                        return {
                          ...d,
                          links: d.links.map((l) => (l === ex ? { ...l, reasons: [...l.reasons, r] } : l)),
                        };
                      }
                      return { ...d, links: [...d.links, { id: uid("l"), source: a, target: b, reasons: [r] }] };
                    })
                  }
                  onSelectNode={(id) => selectNode(id, true)}
                  onOpenData={() => setTab("data")}
                />
              )}

              {tab === "data" && (
                <DataPanel
                  data={data}
                  source={source}
                  loading={loading}
                  error={loadError}
                  upstreamConflict={upstreamConflict}
                  onResolveConflict={resolveUpstreamConflict}
                  onLoadUrl={(u) => loadFromUrl(u, { updateQuery: true })}
                  onImportFile={importFileData}
                  onApplyRawJson={(next) => {
                    mutateData(() => next);
                    applyDatasetBounds(next);
                    setDatasetKey((k) => k + 1);
                    setLoadError(null);
                    showToast(`Applied JSON (${next.nodes.length} nodes)`);
                  }}
                  onExportImage={(format) => setExportTrigger({ format, n: Date.now() })}
                  onStartBlank={() => {
                    setData(emptyGraphData());
                    setSource({ kind: "blank", label: "Blank graph", modified: false });
                    setDatasetKey((k) => k + 1);
                    setLoadError(null);
                    resetSelection();
                  }}
                />
              )}
            </div>
          </aside>
        )}

        {/* Graph Canvas */}
        <main className="relative min-h-[300px] min-w-0 flex-1">
          <GraphCanvas
            data={filteredData}
            datasetKey={datasetKey}
            kindMap={kindMap}
            sceneMap={sceneMap}
            reasonMap={reasonMap}
            visibleLinks={visibleLinks}
            selectedNode={selectedNode}
            selectedLink={selectedLink}
            pathNodes={activePath?.nodes ?? []}
            pathLinks={activePath?.links.map((l) => l.id) ?? []}
            distances={distances}
            colorMode={colorMode}
            layoutMode={layoutMode}
            onChangeLayoutMode={setLayoutMode}
            onChangeColorMode={setColorMode}
            onSelectNode={handleCanvasNode}
            onSelectLink={selectLink}
            focusRequest={focusRequest}
            exportTrigger={exportTrigger}
            zoomCommand={zoomCommand}
          />

          {/* Loading overlay */}
          {loading && data.nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-zinc-900/90 px-5 py-3.5 text-sm text-zinc-200 shadow-2xl backdrop-blur">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
                Loading external graph data…
              </div>
            </div>
          )}

          {/* Empty / Error state overlay */}
          {!loading && data.nodes.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <div className="max-w-md rounded-2xl border border-white/10 bg-[#0e0e17]/95 p-6 text-center shadow-2xl backdrop-blur">
                <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-xl bg-white/5 text-xl text-amber-300">
                  ⌁
                </div>
                <h2 className="text-lg font-bold text-white">
                  {loadError ? "Could not load external dataset" : "No nodes in this graph yet"}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  {loadError ? loadError : "Drop a .json dataset here, load one from a URL, or add nodes manually."}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {loadError && (
                    <Btn variant="primary" onClick={() => void loadFromUrl(source.url ?? DEFAULT_DATA_URL)}>
                      Retry fetch
                    </Btn>
                  )}
                  <label className="cursor-pointer rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-white/15">
                    Upload .json
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (!f) return;
                        try {
                          importFileData(await readGraphFromFile(f), f.name);
                        } catch (err) {
                          setLoadError(err instanceof Error ? err.message : "Invalid JSON file.");
                        }
                      }}
                    />
                  </label>
                  <Btn variant={loadError ? "ghost" : "primary"} onClick={() => setTab("data")}>
                    Load JSON URL
                  </Btn>
                  <Btn onClick={() => setTab("edit")}>+ Add node</Btn>
                </div>
              </div>
            </div>
          )}

          {tab === "path" && data.nodes.length > 0 && (
            <div className="pointer-events-none absolute left-4 top-14 rounded-lg bg-zinc-900/80 px-3 py-1.5 text-xs text-zinc-400 ring-1 ring-white/10 backdrop-blur">
              Tip: click two nodes on the graph to set <b className="text-amber-300">from</b> and{" "}
              <b className="text-amber-300">to</b>.
            </div>
          )}

          {toast && (
            <div className="pointer-events-none absolute bottom-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/10 bg-zinc-900/95 px-4 py-1.5 text-xs font-medium text-zinc-100 shadow-2xl backdrop-blur">
              {toast}
            </div>
          )}

          {/* Filters popover */}
          {showFilters && (
            <div className="absolute right-4 top-4 z-20 max-h-[82vh] w-80 overflow-y-auto rounded-xl border border-white/10 bg-zinc-900/95 p-4 shadow-2xl backdrop-blur">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-widest text-zinc-400">Filters</span>
                {activeFilterCount > 0 && (
                  <button type="button" onClick={resetAllFilters} className="text-xs text-amber-300 hover:underline">
                    Reset all ({activeFilterCount})
                  </button>
                )}
              </div>

              {/* Minimum strength */}
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-400">Min. strength</span>
                <span className="text-amber-300">{STRENGTH_LABELS[minStrength]}</span>
              </div>
              <input
                type="range"
                min={1}
                max={5}
                value={minStrength}
                onChange={(e) => setMinStrength(+e.target.value)}
                className="w-full accent-amber-400"
              />

              {/* Verification filter */}
              <div className="mt-3 border-t border-white/5 pt-3">
                <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-300">
                  <span>Verified reasons only</span>
                  <input
                    type="checkbox"
                    checked={verifiedOnly}
                    onChange={(e) => setVerifiedOnly(e.target.checked)}
                    className="accent-amber-400"
                  />
                </label>
              </div>

              {/* Backbone / hide single-link leaves */}
              <div className="mt-2.5 border-t border-white/5 pt-2.5">
                <label
                  className="flex cursor-pointer items-center justify-between text-xs text-zinc-300"
                  title="Hide nodes with only one connection to see the core network"
                >
                  <span>Backbone only (hide leaves)</span>
                  <input
                    type="checkbox"
                    checked={backboneOnly}
                    onChange={(e) => setBackboneOnly(e.target.checked)}
                    className="accent-amber-400"
                  />
                </label>
              </div>

              {/* Year range filter */}
              <div className="mt-3 border-t border-white/5 pt-3">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-400">Year span</span>
                  <span className="font-mono text-amber-300">
                    {yearFilter[0]} – {yearFilter[1]}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-[10px] text-zinc-500">From</span>
                    <input
                      type="range"
                      min={yearBounds[0]}
                      max={yearBounds[1]}
                      value={yearFilter[0]}
                      onChange={(e) => {
                        const v = +e.target.value;
                        setYearFilter(([, hi]) => [Math.min(v, hi), hi]);
                      }}
                      className="w-full accent-amber-400"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-zinc-500">To</span>
                    <input
                      type="range"
                      min={yearBounds[0]}
                      max={yearBounds[1]}
                      value={yearFilter[1]}
                      onChange={(e) => {
                        const v = +e.target.value;
                        setYearFilter(([lo]) => [lo, Math.max(v, lo)]);
                      }}
                      className="w-full accent-amber-400"
                    />
                  </div>
                </div>
                <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
                  <input
                    type="checkbox"
                    checked={includeUndated}
                    onChange={(e) => setIncludeUndated(e.target.checked)}
                    className="accent-amber-400"
                  />
                  Include undated links
                </label>
              </div>

              {/* Connection types */}
              <div className="mt-3 border-t border-white/5 pt-3">
                <div className="mb-2 text-xs font-semibold text-zinc-400">Connection types</div>
                <div className="space-y-1">
                  {reasonKeys.map((t) => {
                    const rm = reasonMap[t];
                    const dash = strokeDashForPattern(rm.pattern);
                    return (
                      <label key={t} className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                        <input
                          type="checkbox"
                          className="accent-amber-400"
                          checked={!disabledTypes.has(t)}
                          onChange={() =>
                            setDisabledTypes((s) => {
                              const n = new Set(s);
                              if (n.has(t)) n.delete(t);
                              else n.add(t);
                              return n;
                            })
                          }
                        />
                        <svg width="16" height="6" className="shrink-0">
                          <line
                            x1="0"
                            y1="3"
                            x2="16"
                            y2="3"
                            stroke={rm.color}
                            strokeWidth="2.2"
                            strokeDasharray={dash}
                            strokeLinecap="round"
                          />
                        </svg>
                        <span className="flex-1 truncate">{rm.label}</span>
                        <span className="font-mono text-[10px] text-zinc-500">+{rm.weight}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Scenes filter */}
              {sceneKeys.length > 0 && (
                <div className="mt-3 border-t border-white/5 pt-3">
                  <div className="mb-2 text-xs font-semibold text-zinc-400">Scenes / clusters</div>
                  <div className="space-y-1">
                    {sceneKeys.map((sk) => (
                      <label key={sk} className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                        <input
                          type="checkbox"
                          className="accent-amber-400"
                          checked={!disabledScenes.has(sk)}
                          onChange={() =>
                            setDisabledScenes((s) => {
                              const n = new Set(s);
                              if (n.has(sk)) n.delete(sk);
                              else n.add(sk);
                              return n;
                            })
                          }
                        />
                        <span className="h-2 w-2 rounded-full" style={{ background: sceneMap[sk].color }} />
                        <span className="truncate">{sceneMap[sk].label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <p className="mt-3 text-[11px] text-zinc-500">
                Filters apply to the graph, path tracing, and degrees of separation.
              </p>
            </div>
          )}

          {/* Legend */}
          <div className="pointer-events-none absolute bottom-4 left-4 hidden rounded-xl bg-zinc-900/85 px-4 py-3 text-[11px] text-zinc-400 ring-1 ring-white/10 backdrop-blur sm:block">
            <div className="mb-1.5 flex flex-wrap gap-3">
              {Object.keys(kindMap).map((k) => (
                <span key={k} className="flex items-center gap-1.5">
                  <KindIcon kind={k} kindMap={kindMap} /> {kindMap[k].label}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span>Strength</span>
              <svg width="120" height="14">
                {[1, 2, 3, 4, 5].map((lvl, i) => (
                  <line
                    key={lvl}
                    x1={i * 24 + 2}
                    x2={i * 24 + 20}
                    y1={7}
                    y2={7}
                    stroke="#e4e4e7"
                    strokeOpacity={0.3 + lvl * 0.12}
                    strokeWidth={0.8 + lvl * 1.15}
                    strokeDasharray={lvl === 1 ? "3 3" : undefined}
                    strokeLinecap="round"
                  />
                ))}
              </svg>
              <span>faint → very strong</span>
            </div>
            <div className="mt-1 text-zinc-500">
              Line colour &amp; dash = strongest reason type · → = directed influence
            </div>
          </div>
        </main>
      </div>

      {/* Keyboard shortcuts modal */}
      {showHelp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setShowHelp(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0e0e17] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Keyboard shortcuts &amp; navigation</h3>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="rounded px-2 py-0.5 text-zinc-400 hover:bg-white/5 hover:text-white"
              >
                ✕
              </button>
            </div>
            <ul className="space-y-2 text-xs text-zinc-300">
              {[
                ["/", "Focus search box"],
                ["t", "Toggle Force / Timeline layout"],
                ["+ / -", "Zoom in / out"],
                ["0 or f", "Fit entire graph in viewport"],
                ["Ctrl/Cmd + Z", "Undo last edit"],
                ["Ctrl/Cmd + Shift + Z", "Redo edit"],
                ["Tab / Arrow keys", "Focus nodes & hop to connected neighbors"],
                ["Enter / Space", "Select focused node"],
                ["Escape", "Clear selection or close dialogs"],
              ].map(([key, desc]) => (
                <li key={key} className="flex items-center justify-between gap-4 border-b border-white/5 pb-1.5">
                  <span className="text-zinc-400">{desc}</span>
                  <kbd className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-amber-300">{key}</kbd>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Drag & drop overlay */}
      {draggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-amber-400 bg-[#0e0e17] px-10 py-8 text-center shadow-2xl">
            <div className="text-lg font-bold text-amber-300">Drop JSON file to load graph</div>
            <div className="mt-1 text-xs text-zinc-400">Replaces the active dataset (export first to keep edits)</div>
          </div>
        </div>
      )}
    </div>
  );
}

function Overview({
  data,
  visibleNodeCount,
  visibleLinkCount,
  kindMap,
  sceneMap,
  loading,
  suggestions,
  top,
  disabledScenes,
  onToggleScene,
  onSelect,
  onSuggest,
  onOpenData,
  onOpenEdit,
}: {
  data: GraphData;
  visibleNodeCount: number;
  visibleLinkCount: number;
  kindMap: Record<string, KindMeta>;
  sceneMap: Record<string, SceneMeta>;
  loading: boolean;
  suggestions: [string, string][];
  top: { label: string; items: { n: GraphData["nodes"][number]; s: number }[] };
  disabledScenes: Set<string>;
  onToggleScene: (sc: string) => void;
  onSelect: (id: string) => void;
  onSuggest: (a: string, b: string) => void;
  onOpenData: () => void;
  onOpenEdit: () => void;
}) {
  const [showAllNodes, setShowAllNodes] = useState(false);
  const name = (id: string) => data.nodes.find((n) => n.id === id)?.name;
  const reasons = data.links.reduce((s, l) => s + l.reasons.length, 0);
  const headline = data.meta?.headline || "Explore the network";
  const description =
    data.meta?.description ||
    "Click any node to see its connections and how far everyone else is. Hover or click a line to read why two nodes are linked — each connection can carry multiple reasons, and stronger reasons draw a thicker line.";
  const sceneKeys = Object.keys(sceneMap);
  const sortedNodes = useMemo(() => [...data.nodes].sort((a, b) => a.name.localeCompare(b.name)), [data.nodes]);

  return (
    <div>
      <div className="border-b border-white/5 px-5 py-5">
        <h2 className="text-xl font-black tracking-tight">{headline}</h2>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">{description}</p>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            [visibleNodeCount, "nodes"],
            [visibleLinkCount, "connections"],
            [reasons, "reasons"],
          ].map(([v, l]) => (
            <div key={l} className="rounded-lg bg-white/[0.03] p-3 text-center ring-1 ring-white/5">
              <div className="text-xl font-black text-amber-300">{loading && data.nodes.length === 0 ? "…" : v}</div>
              <div className="text-[10px] uppercase tracking-widest text-zinc-500">{l}</div>
            </div>
          ))}
        </div>
      </div>

      {data.nodes.length === 0 && !loading ? (
        <Section title="Get started">
          <p className="mb-3 text-sm text-zinc-400">Load an external JSON dataset or create nodes manually.</p>
          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" onClick={onOpenData}>
              Open Data tab
            </Btn>
            <Btn onClick={onOpenEdit}>+ Add node</Btn>
          </div>
        </Section>
      ) : (
        <>
          {sceneKeys.length > 0 && (
            <Section title="Scenes & clusters">
              <div className="flex flex-wrap gap-1.5">
                {sceneKeys.map((sk) => {
                  const active = !disabledScenes.has(sk);
                  return (
                    <div key={sk} className={active ? "" : "opacity-35"}>
                      <SceneChip scene={sk} sceneMap={sceneMap} onClick={() => onToggleScene(sk)} />
                    </div>
                  );
                })}
              </div>
            </Section>
          )}

          {suggestions.length > 0 && (
            <Section title="Try tracing">
              <div className="space-y-1.5">
                {suggestions.map(([a, b]) => (
                  <button
                    key={`${a}-${b}`}
                    type="button"
                    onClick={() => onSuggest(a, b)}
                    className="flex w-full items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2 text-left text-sm ring-1 ring-white/5 hover:bg-white/[0.06]"
                  >
                    <span className="truncate">
                      {name(a)} <span className="text-amber-400">⟶</span> {name(b)}
                    </span>
                    <span className="ml-2 shrink-0 text-xs text-zinc-500">trace</span>
                  </button>
                ))}
              </div>
            </Section>
          )}

          {top.items.length > 0 && (
            <Section title={top.label}>
              <ul className="space-y-1">
                {top.items.map(({ n, s }, i) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(n.id)}
                      className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-white/5"
                    >
                      <span className="w-4 text-right text-xs text-zinc-600">{i + 1}</span>
                      <KindIcon kind={n.kind} kindMap={kindMap} />
                      <span className="flex-1 truncate text-sm">{n.name}</span>
                      <span className="font-mono text-xs text-zinc-500">{s}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* Accessible alphabetical node directory */}
          <Section
            title={`All nodes · ${sortedNodes.length}`}
            right={
              <button
                type="button"
                onClick={() => setShowAllNodes((s) => !s)}
                className="text-xs text-amber-300 hover:underline"
              >
                {showAllNodes ? "Hide list" : "Browse list"}
              </button>
            }
          >
            {showAllNodes ? (
              <ul className="max-h-64 space-y-1 overflow-y-auto pr-1">
                {sortedNodes.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(n.id)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-white/5"
                    >
                      <KindIcon kind={n.kind} kindMap={kindMap} />
                      <span className="flex-1 truncate text-zinc-200">{n.name}</span>
                      {n.aliases && n.aliases.length > 0 && (
                        <span className="truncate text-[10px] text-zinc-500">{n.aliases[0]}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-zinc-500">
                Use <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">/</kbd> to
                search or open the full alphabetical directory.
              </p>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
