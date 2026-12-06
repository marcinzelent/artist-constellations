import { useMemo, useState } from "react";
import { buildPathShareUrl } from "../dataSource";
import {
  findDuplicateNodes,
  getKindMeta,
  uid,
  type ArtistNode,
  type GraphData,
  type KindMeta,
  type Link,
  type NodeKind,
  type Reason,
  type ReasonMeta,
  type ReasonType,
  type SceneMeta,
  type SourceCitation,
} from "../types";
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
  inputCls,
} from "./ui";

const nameOf = (data: GraphData, id: string) => data.nodes.find((n) => n.id === id)?.name ?? id;

/* ---------------- Reason form (add or edit) ---------------- */
export function ReasonForm({
  reasonMap,
  initial,
  onSave,
  onCancel,
  submitLabel = "+ Add reason",
  compact,
}: {
  reasonMap: Record<string, ReasonMeta>;
  initial?: Reason;
  onSave: (r: Reason) => void;
  onCancel?: () => void;
  submitLabel?: string;
  compact?: boolean;
}) {
  const keys = Object.keys(reasonMap);
  const [type, setType] = useState<ReasonType>(
    initial?.type ?? (keys.includes("collaboration") ? "collaboration" : keys[0] ?? "collaboration")
  );
  const [text, setText] = useState(initial?.text ?? "");
  const [year, setYear] = useState(initial?.year ?? "");
  const [verified, setVerified] = useState<boolean>(initial ? initial.verified !== false : true);
  const [directed, setDirected] = useState<boolean>(initial?.directed ?? initial?.type === "influence");
  const [sourceLabel, setSourceLabel] = useState(initial?.sources?.[0]?.label ?? "");
  const [sourceUrl, setSourceUrl] = useState(initial?.sources?.[0]?.url ?? "");
  const [showAdvanced, setShowAdvanced] = useState(Boolean(initial?.sources?.length));

  const activeType = reasonMap[type] ? type : keys[0] ?? type;

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        const sources: SourceCitation[] = [];
        if (sourceLabel.trim() || sourceUrl.trim()) {
          sources.push({
            label: sourceLabel.trim() || undefined,
            url: sourceUrl.trim() || undefined,
          });
        }
        onSave({
          id: initial?.id ?? uid("r"),
          type: activeType,
          text: text.trim(),
          year: year.trim() || undefined,
          verified,
          directed: directed || activeType === "influence" ? true : undefined,
          sources: sources.length ? sources : undefined,
        });
        if (!initial) {
          setText("");
          setYear("");
          setSourceLabel("");
          setSourceUrl("");
        }
      }}
    >
      <div className="flex gap-2">
        <select
          className={inputCls}
          value={activeType}
          onChange={(e) => {
            const next = e.target.value;
            setType(next);
            if (next === "influence") setDirected(true);
          }}
        >
          {keys.map((t) => (
            <option key={t} value={t}>
              {reasonMap[t].label} (+{reasonMap[t].weight})
            </option>
          ))}
        </select>
        <input
          className={`${inputCls} w-28`}
          placeholder="Year(s)"
          value={year}
          onChange={(e) => setYear(e.target.value)}
        />
      </div>
      <input
        className={inputCls}
        placeholder="Describe the connection…"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={verified}
              onChange={(e) => setVerified(e.target.checked)}
              className="accent-amber-400"
            />
            Verified
          </label>
          <label className="flex cursor-pointer items-center gap-1.5" title="Draw directional arrow from source to target">
            <input
              type="checkbox"
              checked={directed}
              onChange={(e) => setDirected(e.target.checked)}
              className="accent-amber-400"
            />
            Directed (A→B)
          </label>
        </div>
        <button
          type="button"
          onClick={() => setShowAdvanced((s) => !s)}
          className="text-[11px] text-amber-300 hover:underline"
        >
          {showAdvanced ? "Hide citation" : "+ Add source citation"}
        </button>
      </div>
      {showAdvanced && (
        <div className="space-y-1.5 rounded-lg bg-white/[0.03] p-2.5 ring-1 ring-white/10">
          <input
            className={`${inputCls} text-xs`}
            placeholder="Citation label (e.g. Album liner notes, Discogs)"
            value={sourceLabel}
            onChange={(e) => setSourceLabel(e.target.value)}
          />
          <input
            className={`${inputCls} font-mono text-xs`}
            placeholder="https://… (optional source URL)"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
          />
        </div>
      )}
      <div className="flex gap-2">
        <Btn type="submit" variant="primary" className={compact || onCancel ? "flex-1" : "w-full"} disabled={!text.trim()}>
          {submitLabel}
        </Btn>
        {onCancel && <Btn onClick={onCancel}>Cancel</Btn>}
      </div>
    </form>
  );
}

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
  onUpdateNode,
  onDeleteNode,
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
  onUpdateNode: (n: ArtistNode) => void;
  onDeleteNode: (id: string) => void;
}) {
  const node = data.nodes.find((n) => n.id === nodeId);
  const [editing, setEditing] = useState(false);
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
        {editing ? (
          <EditNodeForm
            node={node}
            allNodes={data.nodes}
            kindMap={kindMap}
            sceneMap={sceneMap}
            onSave={(n) => {
              onUpdateNode(n);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <>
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
              <Btn onClick={() => setEditing(true)}>Edit</Btn>
              <Btn
                variant="danger"
                onClick={() => confirm(`Delete ${node.name} and all its connections?`) && onDeleteNode(node.id)}
              >
                Delete
              </Btn>
            </div>
          </>
        )}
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
                      <Btn onClick={() => onSelectLink(link.id)}>Edit / cite connection</Btn>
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

function EditNodeForm({
  node,
  allNodes,
  kindMap,
  sceneMap,
  onSave,
  onCancel,
}: {
  node: ArtistNode;
  allNodes: ArtistNode[];
  kindMap: Record<string, KindMeta>;
  sceneMap: Record<string, SceneMeta>;
  onSave: (n: ArtistNode) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(node.name);
  const [kind, setKind] = useState<NodeKind>(node.kind);
  const [scene, setScene] = useState(node.scene ?? "");
  const [aliases, setAliases] = useState((node.aliases ?? []).join(", "));
  const [tags, setTags] = useState((node.tags ?? []).join(", "));
  const [note, setNote] = useState(node.note ?? "");

  const duplicates = useMemo(() => findDuplicateNodes(allNodes, name, node.id), [allNodes, name, node.id]);
  const sceneKeys = Object.keys(sceneMap);

  return (
    <div className="mt-2 space-y-2">
      <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
      {duplicates.length > 0 && (
        <p className="text-xs text-amber-300">
          Similar node already exists: {duplicates.map((d) => d.name).join(", ")}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>
          {Object.keys(kindMap).map((k) => (
            <option key={k} value={k}>
              {kindMap[k].label}
            </option>
          ))}
        </select>
        <input
          list="scene-options"
          className={inputCls}
          placeholder="Scene / cluster"
          value={scene}
          onChange={(e) => setScene(e.target.value)}
        />
        <datalist id="scene-options">
          {sceneKeys.map((sk) => (
            <option key={sk} value={sk}>
              {sceneMap[sk].label}
            </option>
          ))}
        </datalist>
      </div>
      <input
        className={inputCls}
        value={aliases}
        onChange={(e) => setAliases(e.target.value)}
        placeholder="Aliases (comma-separated, e.g. Foetus, Clint Ruin)"
      />
      <input
        className={inputCls}
        value={tags}
        onChange={(e) => setTags(e.target.value)}
        placeholder="Tags (comma-separated, e.g. no-wave, nyc)"
      />
      <textarea
        className={inputCls}
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Notes"
      />
      <div className="flex gap-2">
        <Btn
          variant="primary"
          onClick={() => {
            if (!name.trim()) return;
            const parsedAliases = aliases
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            const parsedTags = tags
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            onSave({
              ...node,
              name: name.trim(),
              kind,
              scene: scene.trim() || undefined,
              aliases: parsedAliases.length ? parsedAliases : undefined,
              tags: parsedTags.length ? parsedTags : undefined,
              note: note.trim() || undefined,
            });
          }}
        >
          Save
        </Btn>
        <Btn onClick={onCancel}>Cancel</Btn>
      </div>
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
  onUpdateLink,
  onDeleteLink,
}: {
  data: GraphData;
  kindMap: Record<string, KindMeta>;
  reasonMap: Record<string, ReasonMeta>;
  link: Link;
  onSelectNode: (id: string) => void;
  onUpdateLink: (l: Link) => void;
  onDeleteLink: (id: string) => void;
}) {
  const [editingReasonId, setEditingReasonId] = useState<string | null>(null);
  const a = data.nodes.find((n) => n.id === link.source);
  const b = data.nodes.find((n) => n.id === link.target);
  if (!a || !b) return null;

  const score = linkScore(link, reasonMap);
  const lvl = strengthLevel(score);
  const hasDirected = link.reasons.some((r) => r.directed || r.type === "influence");

  return (
    <div>
      <div className="border-b border-white/5 px-5 py-5">
        <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-widest text-zinc-500">
          <span>Connection</span>
          {hasDirected && (
            <button
              type="button"
              onClick={() => onUpdateLink({ ...link, source: link.target, target: link.source })}
              className="rounded bg-white/5 px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal text-zinc-300 hover:bg-white/10"
              title="Swap source and target direction for directed arrows"
            >
              ⇄ Flip direction
            </button>
          )}
        </div>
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
          {link.reasons.map((r) => {
            if (editingReasonId === r.id) {
              return (
                <li key={r.id} className="rounded-lg bg-white/[0.05] p-3 ring-1 ring-amber-400/40">
                  <ReasonForm
                    reasonMap={reasonMap}
                    initial={r}
                    submitLabel="Save reason"
                    onCancel={() => setEditingReasonId(null)}
                    onSave={(updated) => {
                      onUpdateLink({
                        ...link,
                        reasons: link.reasons.map((x) => (x.id === r.id ? updated : x)),
                      });
                      setEditingReasonId(null);
                    }}
                  />
                </li>
              );
            }
            return (
              <li key={r.id} className="group rounded-lg bg-white/[0.03] p-3 ring-1 ring-white/5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <TypeChip type={r.type} reasonMap={reasonMap} directed={r.directed} />
                    <VerifiedBadge
                      verified={r.verified}
                      onToggle={() =>
                        onUpdateLink({
                          ...link,
                          reasons: link.reasons.map((x) =>
                            x.id === r.id ? { ...x, verified: x.verified === false ? true : false } : x
                          ),
                        })
                      }
                    />
                    {r.year && <span className="text-xs text-zinc-400">{r.year}</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      title="Edit reason"
                      className="rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-white"
                      onClick={() => setEditingReasonId(r.id)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      title="Remove reason"
                      className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-rose-500/20 hover:text-rose-300"
                      onClick={() => onUpdateLink({ ...link, reasons: link.reasons.filter((x) => x.id !== r.id) })}
                    >
                      ✕
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 text-sm text-zinc-200">{r.text}</div>
                <SourceLinks sources={r.sources} />
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Add another reason">
        <ReasonForm reasonMap={reasonMap} onSave={(r) => onUpdateLink({ ...link, reasons: [...link.reasons, r] })} />
      </Section>
      <div className="px-5 py-4">
        <Btn variant="danger" onClick={() => confirm("Delete this connection?") && onDeleteLink(link.id)}>
          Delete connection
        </Btn>
      </div>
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

/* ---------------- Edit panel ---------------- */
export function EditPanel({
  data,
  kindMap,
  sceneMap,
  reasonMap,
  onAddNode,
  onAddReason,
  onSelectNode,
  onOpenData,
}: {
  data: GraphData;
  kindMap: Record<string, KindMeta>;
  sceneMap: Record<string, SceneMeta>;
  reasonMap: Record<string, ReasonMeta>;
  onAddNode: (n: ArtistNode) => void;
  onAddReason: (a: string, b: string, r: Reason) => void;
  onSelectNode: (id: string) => void;
  onOpenData: () => void;
}) {
  const kindKeys = Object.keys(kindMap);
  const sceneKeys = Object.keys(sceneMap);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<NodeKind>(kindKeys[0] ?? "person");
  const [scene, setScene] = useState("");
  const [aliases, setAliases] = useState("");
  const [note, setNote] = useState("");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const activeKind = kindMap[kind] ? kind : kindKeys[0] ?? "person";
  const existing = data.links.find((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a));

  const duplicates = useMemo(() => findDuplicateNodes(data.nodes, name), [data.nodes, name]);

  return (
    <div>
      <Section title="Add node">
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            const parsedAliases = aliases
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            onAddNode({
              id: uid("n"),
              name: name.trim(),
              kind: activeKind,
              scene: scene.trim() || undefined,
              aliases: parsedAliases.length ? parsedAliases : undefined,
              note: note.trim() || undefined,
            });
            setName("");
            setAliases("");
            setNote("");
          }}
        >
          <input className={inputCls} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          {duplicates.length > 0 && (
            <div className="rounded-lg bg-amber-500/10 p-2.5 text-xs text-amber-200 ring-1 ring-amber-400/30">
              <div className="font-semibold">Possible duplicate found:</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {duplicates.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onSelectNode(d.id)}
                    className="rounded bg-amber-400/20 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-400/30"
                  >
                    Go to {d.name} →
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <select className={inputCls} value={activeKind} onChange={(e) => setKind(e.target.value)}>
              {kindKeys.map((k) => (
                <option key={k} value={k}>
                  {kindMap[k].label}
                </option>
              ))}
            </select>
            <input
              list="add-scene-list"
              className={inputCls}
              placeholder="Scene (optional)"
              value={scene}
              onChange={(e) => setScene(e.target.value)}
            />
            <datalist id="add-scene-list">
              {sceneKeys.map((sk) => (
                <option key={sk} value={sk}>
                  {sceneMap[sk].label}
                </option>
              ))}
            </datalist>
          </div>
          <input
            className={inputCls}
            placeholder="Aliases, comma-separated (optional)"
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
          />
          <input
            className={inputCls}
            placeholder="Short note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Btn type="submit" variant="primary" className="w-full" disabled={!name.trim()}>
            + Add to graph
          </Btn>
        </form>
      </Section>

      <Section title="Connect two nodes">
        <div className="space-y-2">
          <NodeSelect nodes={data.nodes} kindMap={kindMap} value={a} onChange={setA} placeholder="First (source)…" />
          <NodeSelect nodes={data.nodes} kindMap={kindMap} value={b} onChange={setB} placeholder="Second (target)…" />
          {a && b && a !== b && (
            <>
              <p className="text-xs text-zinc-400">
                {existing ? (
                  <>
                    Already connected with {existing.reasons.length} reason(s) — new reason will be added and strengthen
                    the link.
                  </>
                ) : (
                  <>New connection.</>
                )}
              </p>
              <ReasonForm reasonMap={reasonMap} onSave={(r) => onAddReason(a, b, r)} />
            </>
          )}
        </div>
      </Section>

      <Section title="Strength weights">
        <ul className="space-y-1">
          {Object.keys(reasonMap).map((t) => (
            <li key={t} className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 text-zinc-300">
                <span className="h-2 w-2 rounded-full" style={{ background: reasonMap[t].color }} />
                {reasonMap[t].label}
              </span>
              <span className="font-mono text-zinc-500">+{reasonMap[t].weight}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
          Each reason adds its weight (configurable via <code className="text-zinc-300">reasonTypes</code> in JSON).
          Totals map to 5 levels: ≤1.5 faint, ≤3 weak, ≤5 moderate, ≤8 strong, &gt;8 very strong.
        </p>
        <div className="mt-3">
          <Btn onClick={onOpenData}>Manage JSON / CSV / Export →</Btn>
        </div>
      </Section>
    </div>
  );
}
