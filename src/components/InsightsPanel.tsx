import { useMemo, useState, type ReactNode } from "react";
import { computeStats, type Counted } from "../stats";
import { getReasonMeta, getSceneMeta, type GraphData, type KindMeta, type ReasonMeta, type SceneMeta } from "../types";
import { KindIcon, Section } from "./ui";

const pct = (x: number, digits = 0) => `${(100 * x).toFixed(digits)}%`;

export function InsightsPanel({
  data,
  kindMap,
  sceneMap,
  reasonMap,
  onSelectNode,
  onSelectLink,
  onTrace,
}: {
  data: GraphData;
  kindMap: Record<string, KindMeta>;
  sceneMap: Record<string, SceneMeta>;
  reasonMap: Record<string, ReasonMeta>;
  onSelectNode: (id: string) => void;
  onSelectLink: (id: string) => void;
  onTrace: (from: string, to: string) => void;
}) {
  const stats = useMemo(() => computeStats(data, 8), [data]);
  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes]);
  const linkById = useMemo(() => new Map(data.links.map((l) => [l.id, l])), [data.links]);
  const [hoverDecade, setHoverDecade] = useState<number | null>(null);

  if (!data.nodes.length) return null;
  const t = stats.totals;
  const d = stats.distances;

  const NodeBtn = ({ id }: { id: string }) => {
    const n = byId.get(id);
    if (!n) return <span>{id}</span>;
    return (
      <button
        type="button"
        onClick={() => onSelectNode(id)}
        className="inline-flex min-w-0 items-center gap-1.5 text-left hover:text-amber-300"
      >
        <KindIcon kind={n.kind} kindMap={kindMap} />
        <span className="truncate">{n.name}</span>
      </button>
    );
  };

  const Ranked = ({ items, value }: { items: Counted[]; value?: (c: Counted) => ReactNode }) => (
    <ul className="space-y-0.5">
      {items.map((c, i) => (
        <li key={c.id} className="flex items-center gap-2 rounded-md px-1 py-1 text-sm">
          <span className="w-4 shrink-0 text-right text-xs text-zinc-600">{i + 1}</span>
          <span className="flex min-w-0 flex-1">
            <NodeBtn id={c.id} />
          </span>
          <span className="shrink-0 font-mono text-xs text-zinc-500">{value ? value(c) : c.count}</span>
        </li>
      ))}
    </ul>
  );

  const Sub = ({ children }: { children: ReactNode }) => (
    <h4 className="mb-1.5 mt-4 text-xs font-semibold text-zinc-300 first:mt-0">{children}</h4>
  );
  const Hint = ({ children }: { children: ReactNode }) => (
    <p className="mb-2 text-[12px] leading-relaxed text-zinc-500">{children}</p>
  );

  const maxDecade = Math.max(...stats.decades.map((x) => x.count), 1);
  const topScenes = stats.scenes.filter((s) => s.links >= 10);
  const typeEntries = Object.entries(t.byType).sort((a, b) => b[1] - a[1]);

  return (
    <div>
      <div className="border-b border-white/5 px-5 py-5">
        <h2 className="text-xl font-black tracking-tight">Insights</h2>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          What the whole map looks like as a network: who holds it together, where scenes meet, and how well it's
          sourced. Filters don't apply here.
        </p>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {[
            [d ? d.averageHops.toFixed(1) : "–", "avg. steps"],
            [d ? d.diameter : "–", "longest route"],
            [t.meanDegree.toFixed(1), "links / node"],
            [pct(t.verified / Math.max(t.reasons, 1)), "verified"],
            [pct(t.dated / Math.max(t.reasons, 1)), "dated"],
            [stats.components.length, stats.components.length === 1 ? "cluster" : "clusters"],
          ].map(([v, l]) => (
            <div key={l} className="rounded-lg bg-white/[0.03] p-3 text-center ring-1 ring-white/5">
              <div className="text-xl font-black text-amber-300">{v}</div>
              <div className="text-[11px] uppercase tracking-widest text-zinc-500">{l}</div>
            </div>
          ))}
        </div>
        {d && (
          <button
            type="button"
            onClick={() => onTrace(d.longest[0], d.longest[1])}
            className="mt-3 flex w-full items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2 text-left text-sm ring-1 ring-white/5 hover:bg-white/[0.06]"
          >
            <span className="truncate">
              <span className="text-zinc-500">Farthest apart: </span>
              {byId.get(d.longest[0])?.name} <span className="text-amber-400">⟶</span> {byId.get(d.longest[1])?.name}
            </span>
            <span className="ml-2 shrink-0 text-xs text-zinc-500">trace</span>
          </button>
        )}
      </div>

      <Section title="Who holds it together">
        <Sub>Crossroads</Sub>
        <Hint>Share of all shortest routes between two nodes that pass through them.</Hint>
        <Ranked items={stats.crossroads.map((c) => ({ id: c.id, count: c.share }))} value={(c) => pct(c.count, 1)} />

        {stats.hiddenBridges.length > 0 && (
          <>
            <Sub>Hidden bridges</Sub>
            <Hint>Only a few connections, yet many routes run through them.</Hint>
            <Ranked
              items={stats.hiddenBridges.map((c) => ({ id: c.id, count: c.share }))}
              value={(c) => {
                const h = stats.hiddenBridges.find((x) => x.id === c.id)!;
                return `${h.degree} links · ${pct(h.share, 1)}`;
              }}
            />
          </>
        )}

        <Sub>Most direct connections</Sub>
        <Ranked items={stats.hubs} />

        {stats.loadBearingLinks.length > 0 && (
          <>
            <Sub>Load-bearing connections</Sub>
            <Hint>Remove one of these and the nodes on the far side are cut off from the map.</Hint>
            <ul className="space-y-1">
              {stats.loadBearingLinks.map((c) => {
                const l = linkById.get(c.id);
                if (!l) return null;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onSelectLink(c.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-white/5"
                    >
                      <span className="truncate">
                        {byId.get(l.source)?.name} <span className="text-zinc-600">–</span> {byId.get(l.target)?.name}
                      </span>
                      <span className="shrink-0 font-mono text-xs text-zinc-500">{c.count} cut off</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Section>

      <Section title="Scenes">
        <Hint>
          {pct(stats.intraSceneShare)} of connections stay inside one scene. Bars show the share of each scene's
          connections that lead to another scene.
        </Hint>
        <ul className="space-y-1.5">
          {[...topScenes]
            .sort((a, b) => b.outward - a.outward)
            .map((s) => {
              const meta = getSceneMeta(sceneMap, s.id)!;
              return (
                <li key={s.id} title={`${meta.label}: ${s.nodes} nodes, ${s.links} connections, ${pct(s.outward)} lead outside`}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate text-zinc-300">{meta.label}</span>
                    <span className="shrink-0 font-mono text-zinc-500">{pct(s.outward)}</span>
                  </div>
                  <div className="mt-0.5 h-1.5 rounded-full bg-white/5">
                    <div className="h-full rounded-full" style={{ width: pct(s.outward), background: meta.color }} />
                  </div>
                </li>
              );
            })}
        </ul>

        <Sub>Busiest crossings</Sub>
        <ul className="space-y-1 text-xs text-zinc-300">
          {stats.sceneCrossings.map((c) => (
            <li key={c.a + c.b} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                {getSceneMeta(sceneMap, c.a)?.label} <span className="text-zinc-600">×</span>{" "}
                {getSceneMeta(sceneMap, c.b)?.label}
              </span>
              <span className="shrink-0 font-mono text-zinc-500">{c.count}</span>
            </li>
          ))}
        </ul>

        <Sub>Scene-hoppers</Sub>
        <Hint>Connected to the most different scenes.</Hint>
        <Ranked items={stats.sceneHoppers} value={(c) => `${c.count} scenes`} />
      </Section>

      <Section title="Roles">
        <Sub>Most-cited influences</Sub>
        <Ranked items={stats.influences} />
        <Sub>Busiest producers</Sub>
        <Ranked items={stats.producers} />
        <Sub>In the most bands</Sub>
        <Ranked items={stats.multiBand} />
        <Sub>Labels with the most artists here</Sub>
        <Ranked items={stats.labels} />
      </Section>

      <Section title="Through the decades">
        <Hint>Connections by the decade they started.</Hint>
        <div className="flex h-28 items-end gap-0.5" onMouseLeave={() => setHoverDecade(null)}>
          {stats.decades.map((x) => (
            <div
              key={x.decade}
              className="flex h-full flex-1 cursor-default flex-col justify-end"
              onMouseEnter={() => setHoverDecade(x.decade)}
              role="img"
              aria-label={`${x.decade}s: ${x.count} connections`}
            >
              <div
                className={`rounded-t-[4px] transition-colors ${hoverDecade === x.decade ? "bg-amber-300" : "bg-amber-400/70"}`}
                style={{ height: `${(100 * x.count) / maxDecade}%`, minHeight: 2 }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex gap-0.5 border-t border-white/10 pt-1">
          {stats.decades.map((x) => (
            <span key={x.decade} className="flex-1 text-center text-[11px] text-zinc-500">
              {`'${String(x.decade).slice(2)}`}
            </span>
          ))}
        </div>
        <div className="mt-2 min-h-[2.5rem] text-xs text-zinc-400">
          {(() => {
            const x = stats.decades.find((y) => y.decade === hoverDecade);
            if (!x) return <span className="text-zinc-500">Hover a bar for the breakdown.</span>;
            return (
              <>
                <span className="font-semibold text-zinc-200">
                  {x.decade}s · {x.count}
                </span>{" "}
                {Object.entries(x.byType)
                  .sort((a, b) => b[1] - a[1])
                  .map(([k, n]) => `${getReasonMeta(reasonMap, k).label.toLowerCase()} ${n}`)
                  .join(", ")}
              </>
            );
          })()}
        </div>

        <Sub>Longest-running ties</Sub>
        <ul className="space-y-1">
          {stats.longestTies.map((x) => {
            const l = linkById.get(x.linkId);
            if (!l) return null;
            return (
              <li key={x.reasonId}>
                <button
                  type="button"
                  onClick={() => onSelectLink(x.linkId)}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-white/5"
                  title={x.year}
                >
                  <span className="truncate">
                    {byId.get(l.source)?.name} <span className="text-zinc-600">–</span> {byId.get(l.target)?.name}
                  </span>
                  <span className="shrink-0 font-mono text-xs text-zinc-500">{x.span} yrs</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="The data">
        <ul className="space-y-1 text-xs text-zinc-300">
          {typeEntries.map(([k, n]) => {
            const m = getReasonMeta(reasonMap, k);
            return (
              <li key={k} className="flex items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: m.color }} />
                <span className="flex-1">{m.label}</span>
                <span className="font-mono text-zinc-500">
                  {n} · {pct(n / t.reasons)}
                </span>
              </li>
            );
          })}
        </ul>
        <Sub>Most-cited sources</Sub>
        <ul className="space-y-1 text-xs text-zinc-300">
          {stats.domains.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2">
              <span className="truncate">{x.id}</span>
              <span className="font-mono text-zinc-500">{x.count}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">
          {t.sources} citations across {t.reasons} reasons; {pct(stats.wikipediaOnly / Math.max(t.reasons, 1))} of
          reasons cite only Wikipedia. {t.leaves} of {t.nodes} nodes ({pct(t.leaves / t.nodes)}) have a single
          connection, mostly band members.
        </p>
        {stats.components.length > 1 && (
          <>
            <Sub>Separate clusters</Sub>
            <Hint>Not connected to the main map by any documented relationship.</Hint>
            <div className="flex flex-wrap gap-1">
              {stats.components.slice(1).map((c) => (
                <button
                  key={c[0]}
                  type="button"
                  onClick={() => onSelectNode(c[0])}
                  className="rounded-md bg-white/5 px-2 py-0.5 text-[12px] text-zinc-300 hover:bg-white/10"
                >
                  {byId.get(c[0])?.name} <span className="text-zinc-500">+{c.length - 1}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </Section>
    </div>
  );
}
