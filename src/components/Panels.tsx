import { useMemo, useState } from "react";
import { buildPathShareUrl } from "../dataSource";
import { getKindMeta, type GraphData, type KindMeta, type Link, type ReasonMeta, type SceneMeta } from "../types";
import { linkScore, strengthLevel, type PathResult } from "../graph";
import {
  Btn,
  KindIcon,
  NodeSelect,
  SceneChip,
  Section,
  SourceLinks,
  StrengthMeter,
  TypeChip,
  VerifiedBadge,
} from "./ui";

const nameOf = (data: GraphData, id: string) => data.nodes.find((n) => n.id === id)?.name ?? id;

/* ---------------- Node panel ---------------- */
export function NodePanel({
  data,
  kindMap,
  sceneMap,
  reasonMap,
  nodeId,
  distances,
  colorByDistance,
  onToggleColorByDistance,
  onFilterScene,
  onSelectNode,
  onSelectLink,
  onTraceFrom,
  onTraceTo,
}: {
  data: GraphData;
  kindMap: Record<string, KindMeta>;
  sceneMap: Record<string, SceneMeta>;
  reasonMap: Record<string, ReasonMeta>;
  nodeId: string;
  distances: Map<string, number> | null;
  colorByDistance: boolean;
  onToggleColorByDistance: (b: boolean) => void;
  onFilterScene?: (scene: string) => void;
  onSelectNode: (id: string) => void;
  onSelectLink: (id: string) => void;
  onTraceFrom: () => void;
  onTraceTo: () => void;
}) {
  const node = data.nodes.find((n) => n.id === nodeId);
  const [expanded, setExpanded] = useState<string | null>(null);
  const conns = useMemo(
    () =>
      data.links
        .filter((l) => l.source === nodeId || l.target === nodeId)
        .map((l) => ({ link: l, other: l.source === nodeId ? l.target : l.source, score: linkScore(l, reasonMap) }))
        .sort((a, b) => b.score - a.score),
    [data.links, nodeId, reasonMap]
  );

  const rings = useMemo(() => {
    if (!distances) return [];
    const m = new Map<number, string[]>();
    for (const [id, d] of distances) {
      if (d === 0) continue;
      m.set(d, [...(m.get(d) ?? []), id]);
    }
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [distances]);

  if (!node) return null;
  const unreachable = data.nodes.length - (distances?.size ?? 0);
  const km = getKindMeta(kindMap, node.kind);

  return (
    <div>
      <div className="border-b border-white/5 px-5 py-5">
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span
            className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest"
            style={{ color: km.color }}
          >
            <KindIcon kind={node.kind} kindMap={kindMap} /> {km.label}
          </span>
          {node.scene && (
            <SceneChip
              scene={node.scene}
              sceneMap={sceneMap}
              onClick={onFilterScene ? () => onFilterScene(node.scene!) : undefined}
            />
          )}
        </div>
        <h2 className="text-2xl font-black tracking-tight text-white">{node.name}</h2>
        {node.aliases && node.aliases.length > 0 && (
          <div className="mt-0.5 text-xs text-zinc-400">
            Also known as: <span className="text-zinc-300">{node.aliases.join(", ")}</span>
          </div>
        )}
        {node.note && <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{node.note}</p>}
        {node.tags && node.tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {node.tags.map((t) => (
              <span key={t} className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-zinc-400">
                #{t}
              </span>
            ))}
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <Btn variant="primary" onClick={onTraceFrom}>
            ⟶ Trace path from
          </Btn>
          <Btn onClick={onTraceTo}>Set as destination</Btn>
        </div>
      </div>

      <Section title={`Direct connections · ${conns.length}`}>
        <ul className="space-y-1.5">
          {conns.map(({ link, other, score }) => {
            const o = data.nodes.find((n) => n.id === other);
            if (!o) return null;
            const open = expanded === link.id;
            return (
              <li key={link.id} className="rounded-lg bg-white/[0.03] ring-1 ring-white/5">
                <div className="flex items-center gap-2 px-3 py-2">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => setExpanded(open ? null : link.id)}
                  >
                    <KindIcon kind={o.kind} kindMap={kindMap} />
                    <span className="truncate text-sm font-medium text-zinc-100">{o.name}</span>
                    <span className="text-[10px] text-zinc-500">{link.reasons.length}×</span>
                  </button>
                  <StrengthMeter level={strengthLevel(score)} score={score} />
                </div>
                {open && (
                  <div className="space-y-2 border-t border-white/5 px-3 py-2.5">
                    {link.reasons.map((r) => (
                      <div key={r.id} className="space-y-1 text-xs text-zinc-300">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <TypeChip type={r.type} reasonMap={reasonMap} directed={r.directed} />
                          <VerifiedBadge verified={r.verified} />
                          {r.year && <span className="text-zinc-500">{r.year}</span>}
                        </div>
                        <div>{r.text}</div>
                        <SourceLinks sources={r.sources} />
                      </div>
                    ))}
                    <div className="flex gap-2 pt-1">
                      <Btn onClick={() => onSelectNode(o.id)}>Go to {o.name.split(" ")[0]}</Btn>
                      <Btn onClick={() => onSelectLink(link.id)}>Connection details</Btn>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
          {!conns.length && <p className="text-sm text-zinc-500">No connections yet.</p>}
        </ul>
      </Section>

      <Section
        title="Degrees of separation"
        right={
          <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={colorByDistance}
              onChange={(e) => onToggleColorByDistance(e.target.checked)}
              className="accent-amber-400"
            />
            Color graph
          </label>
        }
      >
        <div className="space-y-2.5">
          {rings.map(([d, ids]) => (
            <div key={d}>
              <div className="mb-1 text-xs font-semibold text-zinc-300">
                {d} step{d > 1 ? "s" : ""} away <span className="text-zinc-500">· {ids.length}</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {ids
                  .map((id) => data.nodes.find((n) => n.id === id)!)
                  .filter(Boolean)
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => onSelectNode(n.id)}
                      className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/10"
                    >
                      {n.name}
                    </button>
                  ))}
              </div>
            </div>
          ))}
          {unreachable > 0 && <p className="text-xs text-zinc-500">{unreachable} not reachable with current filters.</p>}
        </div>
      </Section>
    </div>
  );
}

/* ---------------- Link panel ---------------- */
export function LinkPanel({
  data,
  kindMap,
  reasonMap,
  link,
  onSelectNode,
}: {
  data: GraphData;
  kindMap: Record<string, KindMeta>;
  reasonMap: Record<string, ReasonMeta>;
  link: Link;
  onSelectNode: (id: string) => void;
}) {
  const a = data.nodes.find((n) => n.id === link.source);
  const b = data.nodes.find((n) => n.id === link.target);
  if (!a || !b) return null;

  const score = linkScore(link, reasonMap);
  const lvl = strengthLevel(score);
  const hasDirected = link.reasons.some((r) => r.directed || r.type === "influence");

  return (
    <div>
      <div className="border-b border-white/5 px-5 py-5">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-zinc-500">Connection</div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSelectNode(a.id)}
            className="flex items-center gap-1.5 text-lg font-bold text-white hover:text-amber-300"
          >
            <KindIcon kind={a.kind} kindMap={kindMap} /> {a.name}
          </button>
          <span className="text-zinc-600">{hasDirected ? "→" : "↔"}</span>
          <button
            type="button"
            onClick={() => onSelectNode(b.id)}
            className="flex items-center gap-1.5 text-lg font-bold text-white hover:text-amber-300"
          >
            <KindIcon kind={b.kind} kindMap={kindMap} /> {b.name}
          </button>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <StrengthMeter level={lvl} score={score} />
          <span className="text-xs text-zinc-500">
            score {score} from {link.reasons.length} reason{link.reasons.length !== 1 ? "s" : ""}
          </span>
        </div>
      </div>

      <Section title="Why they're connected">
        <ul className="space-y-2.5">
          {link.reasons.map((r) => (
            <li key={r.id} className="rounded-lg bg-white/[0.03] p-3 ring-1 ring-white/5">
              <div className="flex flex-wrap items-center gap-1.5">
                <TypeChip type={r.type} reasonMap={reasonMap} directed={r.directed} />
                <VerifiedBadge verified={r.verified} />
                {r.year && <span className="text-xs text-zinc-400">{r.year}</span>}
              </div>
              <div className="mt-1.5 text-sm text-zinc-200">{r.text}</div>
              <SourceLinks sources={r.sources} />
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

/* ---------------- Path panel ---------------- */
export function PathPanel({
  data,
  kindMap,
  reasonMap,
  from,
  to,
  setFrom,
  setTo,
  mode,
  setMode,
  avoidNodes,
  onToggleAvoidNode,
  onClearAvoidNodes,
  paths,
  pathIndex,
  setPathIndex,
  onSelectNode,
}: {
  data: GraphData;
  kindMap: Record<string, KindMeta>;
  reasonMap: Record<string, ReasonMeta>;
  from: string;
  to: string;
  setFrom: (s: string) => void;
  setTo: (s: string) => void;
  mode: "shortest" | "strongest";
  setMode: (m: "shortest" | "strongest") => void;
  avoidNodes: string[];
  onToggleAvoidNode: (id: string) => void;
  onClearAvoidNodes: () => void;
  paths: PathResult[];
  pathIndex: number;
  setPathIndex: (i: number) => void;
  onSelectNode: (id: string) => void;
}) {
  const [copiedPath, setCopiedPath] = useState(false);
  const path = paths[pathIndex];

  const sharePath = async () => {
    const url = buildPathShareUrl({ from, to, mode, avoid: avoidNodes });
    try {
      await navigator.clipboard.writeText(url);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      prompt("Shareable path link:", url);
    }
  };

  return (
    <div>
      <Section title="Trace a path">
        <div className="space-y-2">
          <NodeSelect nodes={data.nodes} kindMap={kindMap} value={from} onChange={setFrom} placeholder="From…" />
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                setFrom(to);
                setTo(from);
              }}
              className="rounded-full bg-white/5 px-3 py-0.5 text-xs text-zinc-400 hover:bg-white/10"
              title="Swap"
            >
              ⇅ swap
            </button>
          </div>
          <NodeSelect nodes={data.nodes} kindMap={kindMap} value={to} onChange={setTo} placeholder="To…" />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-white/5 p-1">
          {(["shortest", "strongest"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-md px-2 py-1.5 text-xs font-semibold transition ${
                mode === m ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-white"
              }`}
            >
              {m === "shortest" ? "Fewest steps" : "Strongest ties"}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
          {mode === "shortest"
            ? "Yen's k-shortest paths by minimum hops (ties broken by stronger connections)."
            : "Prefers chains of strong connections, even if it takes more steps."}
        </p>

        {/* Avoid nodes selector */}
        <div className="mt-3 border-t border-white/5 pt-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-zinc-400">Avoid nodes (optional)</span>
            {avoidNodes.length > 0 && (
              <button
                type="button"
                onClick={onClearAvoidNodes}
                className="text-[11px] text-amber-300 hover:underline"
              >
                Clear ({avoidNodes.length})
              </button>
            )}
          </div>
          <NodeSelect
            nodes={data.nodes.filter((n) => n.id !== from && n.id !== to && !avoidNodes.includes(n.id))}
            kindMap={kindMap}
            value=""
            onChange={(id) => id && onToggleAvoidNode(id)}
            placeholder="+ Exclude a node from route…"
          />
          {avoidNodes.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {avoidNodes.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onToggleAvoidNode(id)}
                  className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25"
                >
                  <span>🚫 {nameOf(data, id)}</span>
                  <span className="text-rose-400">✕</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </Section>

      {from && to && from !== to && (
        <Section
          title="Result"
          right={
            <button
              type="button"
              onClick={() => void sharePath()}
              className="rounded-md bg-white/5 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-white/10"
            >
              {copiedPath ? "✓ Copied URL" : "🔗 Copy path link"}
            </button>
          }
        >
          {!path ? (
            <p className="text-sm text-zinc-400">No path found between these two with the current filters and exclusions.</p>
          ) : (
            <>
              <div className="mb-4 flex items-end gap-4">
                <div>
                  <div className="text-5xl font-black leading-none text-amber-300">{path.hops}</div>
                  <div className="mt-1 text-[11px] uppercase tracking-widest text-zinc-500">
                    degree{path.hops > 1 ? "s" : ""} apart
                  </div>
                </div>
                <div className="space-y-1 pb-1 text-xs text-zinc-400">
                  <div>
                    Weakest link: <StrengthInline level={strengthLevel(path.weakest)} />
                  </div>
                  <div>Total score: {path.totalScore}</div>
                </div>
              </div>
              {paths.length > 1 && (
                <div className="mb-4 flex flex-wrap gap-1">
                  {paths.map((p, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setPathIndex(i)}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                        i === pathIndex
                          ? "bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40"
                          : "bg-white/5 text-zinc-400 hover:bg-white/10"
                      }`}
                    >
                      Route {i + 1} · {p.hops} step{p.hops > 1 ? "s" : ""}
                    </button>
                  ))}
                </div>
              )}
              <ol className="relative">
                {path.nodes.map((id, i) => {
                  const n = data.nodes.find((x) => x.id === id);
                  if (!n) return null;
                  const l = path.links[i];
                  const lScore = l ? linkScore(l, reasonMap) : 0;
                  const isIntermediate = i > 0 && i < path.nodes.length - 1;
                  return (
                    <li key={id + i} className="relative pl-7">
                      <span className="absolute left-0 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[10px] font-black text-zinc-950">
                        {i}
                      </span>
                      {l && (
                        <span className="absolute bottom-0 left-[9px] top-6 w-0.5 bg-gradient-to-b from-amber-400/60 to-amber-400/10" />
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectNode(id)}
                          className="flex items-center gap-1.5 text-sm font-bold text-white hover:text-amber-300"
                        >
                          <KindIcon kind={n.kind} kindMap={kindMap} /> {n.name}
                        </button>
                        {isIntermediate && (
                          <button
                            type="button"
                            onClick={() => onToggleAvoidNode(id)}
                            title={`Find route avoiding ${n.name}`}
                            className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            avoid
                          </button>
                        )}
                      </div>
                      {l && (
                        <div className="mb-3 mt-1.5 rounded-lg bg-white/[0.03] p-2.5 ring-1 ring-white/5">
                          <div className="mb-1.5">
                            <StrengthMeter level={strengthLevel(lScore)} score={lScore} />
                          </div>
                          <ul className="space-y-1.5">
                            {l.reasons.map((r) => (
                              <li key={r.id} className="space-y-1 text-xs text-zinc-300">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <TypeChip type={r.type} reasonMap={reasonMap} directed={r.directed} />
                                  <VerifiedBadge verified={r.verified} />
                                  {r.year && <span className="text-zinc-500">{r.year}</span>}
                                </div>
                                <div>{r.text}</div>
                                <SourceLinks sources={r.sources} />
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-2 text-xs italic text-zinc-500">{path.nodes.map((id) => nameOf(data, id)).join(" → ")}</p>
            </>
          )}
        </Section>
      )}
    </div>
  );
}

function StrengthInline({ level }: { level: number }) {
  return (
    <span className="inline-block align-middle">
      <StrengthMeter level={level} />
    </span>
  );
}
