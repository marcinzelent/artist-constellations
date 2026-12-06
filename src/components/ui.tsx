import type { ReactNode } from "react";
import {
  DEFAULT_KIND_META,
  DEFAULT_REASON_META,
  getKindMeta,
  getReasonMeta,
  getSceneMeta,
  strokeDashForPattern,
  type ArtistNode,
  type KindMeta,
  type ReasonMeta,
  type ReasonType,
  type SceneMeta,
  type SourceCitation,
} from "../types";
import { STRENGTH_LABELS } from "../graph";

export function StrengthMeter({ level, score }: { level: number; score?: number }) {
  return (
    <div
      className="flex items-center gap-2"
      title={`Strength ${level}/5${score !== undefined ? ` (score ${score})` : ""}`}
      aria-label={`Strength ${level} of 5 (${STRENGTH_LABELS[level]})`}
    >
      <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className="h-3 w-1.5 rounded-sm"
            style={{ background: i <= level ? `hsl(${40 - level * 8} 95% ${45 + i * 3}%)` : "rgba(255,255,255,0.1)" }}
          />
        ))}
      </div>
      <span className="text-[11px] text-zinc-400">
        {STRENGTH_LABELS[level]} <span className="text-zinc-600">({level}/5)</span>
      </span>
    </div>
  );
}

export function KindIcon({
  kind,
  kindMap = DEFAULT_KIND_META,
  size = 12,
}: {
  kind: ArtistNode["kind"];
  kindMap?: Record<string, KindMeta>;
  size?: number;
}) {
  const c = getKindMeta(kindMap, kind).color;
  return (
    <svg width={size} height={size} viewBox="-6 -6 12 12" className="shrink-0" aria-hidden="true">
      {kind === "person" ? (
        <circle r={5} fill={c} />
      ) : kind === "band" ? (
        <rect x={-5} y={-5} width={10} height={10} rx={2} fill={c} />
      ) : kind === "label" ? (
        <polygon points="0,-6 6,0 0,6 -6,0" fill={c} />
      ) : (
        <polygon points="0,-5.5 4.8,-2.8 4.8,2.8 0,5.5 -4.8,2.8 -4.8,-2.8" fill={c} />
      )}
    </svg>
  );
}

export function TypeChip({
  type,
  reasonMap = DEFAULT_REASON_META,
  directed,
}: {
  type: ReasonType;
  reasonMap?: Record<string, ReasonMeta>;
  directed?: boolean;
}) {
  const m = getReasonMeta(reasonMap, type);
  const dash = strokeDashForPattern(m.pattern);
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
      style={{ background: m.color + "26", color: m.color }}
      title={`${m.label} (weight +${m.weight})`}
    >
      <svg width="12" height="6" className="shrink-0" aria-hidden="true">
        <line
          x1="0"
          y1="3"
          x2="12"
          y2="3"
          stroke={m.color}
          strokeWidth="2"
          strokeDasharray={dash}
          strokeLinecap="round"
        />
      </svg>
      {m.label.split(" ")[0]}
      {directed && <span title="Directed influence (source → target)">→</span>}
    </span>
  );
}

export function SceneChip({
  scene,
  sceneMap,
  onClick,
}: {
  scene?: string;
  sceneMap: Record<string, SceneMeta>;
  onClick?: () => void;
}) {
  const meta = getSceneMeta(sceneMap, scene);
  if (!meta) return null;
  const Comp = onClick ? "button" : "span";
  return (
    <Comp
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset transition ${
        onClick ? "cursor-pointer hover:brightness-125" : ""
      }`}
      style={{
        background: meta.color + "1c",
        color: meta.color,
        borderColor: meta.color + "40",
      }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
      {meta.label}
    </Comp>
  );
}

export function VerifiedBadge({
  verified,
  onToggle,
}: {
  verified?: boolean;
  onToggle?: () => void;
}) {
  const isVerified = verified !== false;
  const cls = isVerified
    ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30"
    : "bg-amber-500/15 text-amber-300 ring-amber-500/30";
  const label = isVerified ? "✓ verified" : "? unverified";
  if (onToggle) {
    return (
      <button
        type="button"
        onClick={onToggle}
        title="Click to toggle verification status"
        className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset transition hover:brightness-125 ${cls}`}
      >
        {label}
      </button>
    );
  }
  return (
    <span className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${cls}`}>
      {label}
    </span>
  );
}

export function SourceLinks({ sources }: { sources?: SourceCitation[] }) {
  if (!sources || sources.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {sources.map((s, idx) => {
        const text = s.label || s.url || "Source";
        return s.url ? (
          <a
            key={idx}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-sky-300 ring-1 ring-white/10 hover:bg-white/10 hover:underline"
          >
            <span>↗</span>
            <span className="max-w-[220px] truncate">{text}</span>
          </a>
        ) : (
          <span
            key={idx}
            className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-400 ring-1 ring-white/10"
          >
            <span>📖</span>
            <span className="max-w-[220px] truncate">{text}</span>
          </span>
        );
      })}
    </div>
  );
}

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <div className="border-b border-white/5 px-5 py-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-bold uppercase tracking-[0.15em] text-zinc-500">{title}</h3>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Btn({
  children,
  onClick,
  variant = "ghost",
  className = "",
  type = "button",
  disabled,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "ghost" | "primary" | "danger";
  className?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  title?: string;
}) {
  const v =
    variant === "primary"
      ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
      : variant === "danger"
        ? "bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
        : "bg-white/5 text-zinc-200 hover:bg-white/10";
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${v} ${className}`}
    >
      {children}
    </button>
  );
}

export const inputCls =
  "w-full rounded-lg border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-amber-400/60";

export function NodeSelect({
  nodes,
  kindMap = DEFAULT_KIND_META,
  value,
  onChange,
  placeholder,
}: {
  nodes: ArtistNode[];
  kindMap?: Record<string, KindMeta>;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  const sorted = [...nodes].sort((a, b) => a.name.localeCompare(b.name));
  const kinds = [...new Set([...Object.keys(kindMap), ...nodes.map((n) => n.kind)])].filter((k) =>
    sorted.some((n) => n.kind === k)
  );

  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {kinds.map((k) => (
        <optgroup key={k} label={getKindMeta(kindMap, k).label}>
          {sorted
            .filter((n) => n.kind === k)
            .map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
                {n.aliases && n.aliases.length > 0 ? ` (${n.aliases[0]})` : ""}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}
