// Prints a statistics report for the dataset: hubs, bridges, scenes, time,
// sourcing. Shares its code with the app's Insights tab (src/stats.ts).
//
//   npm run stats                      # report for public/data/graph.json
//   npm run stats -- path/to/graph.json
//   npm run stats -- --json            # raw numbers as JSON
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const file = args.find((a) => !a.startsWith("--")) ?? path.join(root, "public/data/graph.json");

const load = async (id) => (await runnerImport(path.join(root, id), { configFile: false, logLevel: "silent" })).module;
const { computeStats } = await load("src/stats.ts");
const { normalizeGraphData } = await load("src/types.ts");

const data = normalizeGraphData(JSON.parse(fs.readFileSync(file, "utf8")));
const s = computeStats(data, 12);

if (asJson) {
  console.log(JSON.stringify(s, null, 2));
  process.exit(0);
}

const names = new Map(data.nodes.map((n) => [n.id, n.name]));
const name = (id) => names.get(id) ?? id;
const linkById = new Map(data.links.map((l) => [l.id, l]));
const linkName = (id) => {
  const l = linkById.get(id);
  return l ? `${name(l.source)} – ${name(l.target)}` : id;
};
const scene = (id) => data.scenes?.[id]?.label ?? id;
const pct = (x, d = 0) => `${(100 * x).toFixed(d)}%`;
const list = (items, fmt) => (items.length ? items.map(fmt).join(", ") : "none");
const section = (title) => console.log(`\n${title}\n${"-".repeat(title.length)}`);
const t = s.totals;

section("Totals");
console.log(`${t.nodes} nodes, ${t.links} links, ${t.reasons} reasons, ${t.sources} sources`);
console.log(`kinds: ${list(Object.entries(t.byKind), ([k, n]) => `${k} ${n}`)}`);
console.log(`reason types: ${list(Object.entries(t.byType).sort((a, b) => b[1] - a[1]), ([k, n]) => `${k} ${n}`)}`);
console.log(`verified ${pct(t.verified / t.reasons, 1)}, dated ${pct(t.dated / t.reasons, 1)}`);
console.log(`mean degree ${t.meanDegree.toFixed(2)}; ${t.leaves} nodes (${pct(t.leaves / t.nodes)}) have one link`);

section("Shape");
console.log(`${s.components.length} components: ${s.components.map((c) => c.length).join(", ")}`);
for (const c of s.components.slice(1)) console.log(`  separate: ${c.map(name).join(", ")}`);
if (s.distances) {
  const d = s.distances;
  console.log(`average ${d.averageHops.toFixed(2)} hops; longest ${d.diameter} (${name(d.longest[0])} ↔ ${name(d.longest[1])})`);
  console.log(`pairs by hops: ${d.histogram.map((n, h) => (h ? `${h}:${n}` : "")).filter(Boolean).join(" ")}`);
}

section("Hubs and bridges");
console.log(`most connections: ${list(s.hubs, (x) => `${name(x.id)} ${x.count}`)}`);
console.log(`crossroads (share of shortest routes): ${list(s.crossroads, (x) => `${name(x.id)} ${pct(x.share, 1)}`)}`);
console.log(`hidden bridges: ${list(s.hiddenBridges, (x) => `${name(x.id)} (${x.degree} links, ${pct(x.share, 1)})`)}`);
console.log(`load-bearing nodes (would strand): ${list(s.loadBearingNodes, (x) => `${name(x.id)} ${x.count}`)}`);
console.log(`load-bearing links (would strand): ${list(s.loadBearingLinks, (x) => `${linkName(x.id)} ${x.count}`)}`);

section("Scenes");
console.log(`${pct(s.intraSceneShare)} of links stay inside one scene`);
for (const sc of s.scenes) {
  console.log(`  ${scene(sc.id).padEnd(34)} ${String(sc.nodes).padStart(4)} nodes ${String(sc.links).padStart(4)} links ${pct(sc.outward).padStart(4)} outward`);
}
console.log(`busiest crossings: ${list(s.sceneCrossings, (x) => `${scene(x.a)} × ${scene(x.b)} ${x.count}`)}`);
console.log(`scene-hoppers: ${list(s.sceneHoppers, (x) => `${name(x.id)} ${x.count}`)}`);

section("Roles");
console.log(`most-cited influences: ${list(s.influences, (x) => `${name(x.id)} ${x.count}`)}`);
console.log(`most influenced: ${list(s.influenced, (x) => `${name(x.id)} ${x.count}`)}`);
console.log(`producers: ${list(s.producers, (x) => `${name(x.id)} ${x.count}`)}`);
console.log(`in most bands: ${list(s.multiBand, (x) => `${name(x.id)} ${x.count}`)}`);
console.log(`labels by artists: ${list(s.labels, (x) => `${name(x.id)} ${x.count}`)}`);

section("Time");
for (const d of s.decades) console.log(`  ${d.decade}s ${String(d.count).padStart(4)} ${"█".repeat(Math.round(d.count / 10))}`);
console.log(`longest-running: ${list(s.longestTies, (x) => `${linkName(x.linkId)} ${x.year} (${x.span}y)`)}`);

section("Sourcing");
console.log(`top domains: ${list(s.domains, (x) => `${x.id} ${x.count}`)}`);
console.log(`${s.wikipediaOnly} reasons cite only Wikipedia (${pct(s.wikipediaOnly / t.reasons)})`);
console.log(`nodes resting only on unverified reasons: ${list(s.unverifiedOnly, name)}`);
