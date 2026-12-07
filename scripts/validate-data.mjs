#!/usr/bin/env node
// Checks an Artist Constellations dataset for problems the app would silently hide
// (dangling links, duplicate IDs, unknown kinds/scenes/types) and for data
// quality issues worth fixing (disconnected clusters, missing years).
//
// Usage: node scripts/validate-data.mjs [path/to/graph.json] [--verbose]
// Exits 1 if there are errors. Warnings are reported but don't fail.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NODE_KEYS = new Set(["id", "name", "kind", "note", "scene", "tags", "aliases"]);
const LINK_KEYS = new Set(["id", "source", "target", "reasons"]);
const REASON_KEYS = new Set(["id", "type", "text", "year", "verified", "directed", "sources"]);
const SOURCE_KEYS = new Set(["label", "url"]);
const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const MIN_YEAR = 1900;
const MAX_YEAR = new Date().getFullYear() + 1;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.trim() !== "";
const normName = (s) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Returns null if the year string is fine, otherwise a description of the problem. */
function checkYear(year) {
  const years = [...year.matchAll(/\b(\d{4})s?\b/g)].map((m) => +m[1]);
  if (years.length === 0) return "has no four-digit year";
  const out = years.find((y) => y < MIN_YEAR || y > MAX_YEAR);
  if (out !== undefined) return `has implausible year ${out}`;
  return null;
}

export function validateDataset(raw) {
  const errors = [];
  const warnings = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  const warn = (category, msg) => warnings.push({ category, msg });

  if (!isObj(raw)) return { errors: ["root: must be a JSON object"], warnings, stats: null };
  if (!Array.isArray(raw.nodes)) err("root", "`nodes` must be an array");
  if (!Array.isArray(raw.links)) err("root", "`links` must be an array");
  if (errors.length) return { errors, warnings, stats: null };

  // ---- Registries (nodeKinds, scenes, reasonTypes) ----
  const registry = {};
  for (const key of ["nodeKinds", "scenes", "reasonTypes"]) {
    const reg = raw[key];
    registry[key] = new Set();
    if (reg === undefined) continue;
    if (!isObj(reg)) {
      err(key, "must be an object");
      continue;
    }
    for (const [id, meta] of Object.entries(reg)) {
      registry[key].add(id);
      if (!isObj(meta)) {
        err(`${key}.${id}`, "must be an object");
        continue;
      }
      if (!isStr(meta.label)) err(`${key}.${id}`, "missing `label`");
      if (!isStr(meta.color)) err(`${key}.${id}`, "missing `color`");
      if (key === "reasonTypes" && !(typeof meta.weight === "number" && meta.weight >= 0)) {
        err(`${key}.${id}`, "`weight` must be a non-negative number");
      }
    }
  }

  // ---- Nodes ----
  const nodes = new Map();
  raw.nodes.forEach((n, i) => {
    const where = `nodes[${i}]${isObj(n) && isStr(n.id) ? ` (${n.id})` : ""}`;
    if (!isObj(n)) return err(where, "must be an object");
    for (const k of Object.keys(n)) if (!NODE_KEYS.has(k)) err(where, `unknown field \`${k}\``);
    if (!isStr(n.id)) return err(where, "`id` must be a non-empty string");
    if (!ID_RE.test(n.id)) err(where, "`id` must be lowercase letters, digits, `-` or `_`");
    if (nodes.has(n.id)) return err(where, `duplicate id (also nodes[${nodes.get(n.id).index}])`);
    if (!isStr(n.name)) err(where, "`name` must be a non-empty string");
    if (n.name !== undefined && isStr(n.name) && n.name !== n.name.trim()) err(where, "`name` has surrounding whitespace");
    if (!isStr(n.kind)) err(where, "`kind` is required");
    else if (registry.nodeKinds.size && !registry.nodeKinds.has(n.kind)) err(where, `unknown kind \`${n.kind}\``);
    if (n.scene !== undefined) {
      if (!isStr(n.scene)) err(where, "`scene` must be a non-empty string");
      else if (registry.scenes.size && !registry.scenes.has(n.scene)) err(where, `unknown scene \`${n.scene}\``);
    } else {
      warn("node without scene", `${n.id} (${n.name})`);
    }
    for (const k of ["tags", "aliases"]) {
      if (n[k] !== undefined && !(Array.isArray(n[k]) && n[k].every(isStr))) {
        err(where, `\`${k}\` must be an array of non-empty strings`);
      }
    }
    if (n.note !== undefined && !isStr(n.note)) err(where, "`note` must be a non-empty string");
    nodes.set(n.id, { index: i, node: n });
  });

  // Same name or alias on two nodes usually means a duplicate entry.
  const nameOwners = new Map();
  for (const { node } of nodes.values()) {
    const keys = new Set([node.name, ...(Array.isArray(node.aliases) ? node.aliases : [])].filter(isStr).map(normName));
    for (const key of keys) {
      if (!key) continue;
      if (!nameOwners.has(key)) nameOwners.set(key, []);
      nameOwners.get(key).push(node.id);
    }
  }
  for (const [key, ids] of nameOwners) {
    if (ids.length > 1) warn("possible duplicate nodes", `"${key}" is the name or alias of ${ids.join(", ")}`);
  }

  // ---- Links & reasons ----
  const linkIds = new Map();
  const reasonIds = new Map();
  const pairs = new Map();
  const adj = new Map([...nodes.keys()].map((id) => [id, new Set()]));
  let reasonCount = 0;

  raw.links.forEach((l, i) => {
    const where = `links[${i}]${isObj(l) && isStr(l.id) ? ` (${l.id})` : ""}`;
    if (!isObj(l)) return err(where, "must be an object");
    for (const k of Object.keys(l)) if (!LINK_KEYS.has(k)) err(where, `unknown field \`${k}\``);
    if (l.id !== undefined) {
      if (!isStr(l.id)) err(where, "`id` must be a non-empty string");
      else if (linkIds.has(l.id)) err(where, `duplicate link id (also links[${linkIds.get(l.id)}])`);
      else linkIds.set(l.id, i);
    }
    let endpointsOk = true;
    for (const end of ["source", "target"]) {
      if (!isStr(l[end])) {
        err(where, `\`${end}\` must be a non-empty string`);
        endpointsOk = false;
      } else if (!nodes.has(l[end])) {
        err(where, `\`${end}\` refers to missing node \`${l[end]}\``);
        endpointsOk = false;
      }
    }
    if (endpointsOk) {
      if (l.source === l.target) err(where, "links a node to itself");
      const pair = [l.source, l.target].sort().join(" <-> ");
      if (pairs.has(pair)) err(where, `second link for ${pair} (also links[${pairs.get(pair)}]); add a reason to that link instead`);
      else pairs.set(pair, i);
      adj.get(l.source).add(l.target);
      adj.get(l.target).add(l.source);
    }

    if (!Array.isArray(l.reasons) || l.reasons.length === 0) return err(where, "`reasons` must be a non-empty array");
    l.reasons.forEach((r, j) => {
      reasonCount++;
      const rw = `${where}.reasons[${j}]${isObj(r) && isStr(r.id) ? ` (${r.id})` : ""}`;
      if (!isObj(r)) return err(rw, "must be an object");
      for (const k of Object.keys(r)) if (!REASON_KEYS.has(k)) err(rw, `unknown field \`${k}\``);
      if (r.id !== undefined) {
        if (!isStr(r.id)) err(rw, "`id` must be a non-empty string");
        else if (reasonIds.has(r.id)) err(rw, `duplicate reason id (also ${reasonIds.get(r.id)})`);
        else reasonIds.set(r.id, rw);
      }
      if (!isStr(r.text)) err(rw, "`text` must be a non-empty string");
      if (!isStr(r.type)) err(rw, "`type` is required");
      else if (registry.reasonTypes.size && !registry.reasonTypes.has(r.type)) err(rw, `unknown reason type \`${r.type}\``);
      if (typeof r.verified !== "boolean") err(rw, "`verified` must be true or false");
      if (r.directed !== undefined && typeof r.directed !== "boolean") err(rw, "`directed` must be a boolean");
      if (r.year === undefined) {
        warn("reason without year", `${rw}: ${r.text}`);
      } else if (!isStr(r.year)) {
        err(rw, "`year` must be a non-empty string");
      } else {
        const problem = checkYear(r.year);
        if (problem) err(rw, `year "${r.year}" ${problem}`);
      }
      if (!Array.isArray(r.sources) || r.sources.length === 0) {
        err(rw, "needs at least one source");
      } else {
        const seenUrls = new Set();
        r.sources.forEach((s, k) => {
          const sw = `${rw}.sources[${k}]`;
          if (!isObj(s)) return err(sw, "must be an object with `label` and `url`");
          for (const key of Object.keys(s)) if (!SOURCE_KEYS.has(key)) err(sw, `unknown field \`${key}\``);
          if (!isStr(s.label)) err(sw, "missing `label`");
          if (!isStr(s.url)) return err(sw, "missing `url`");
          let u;
          try {
            u = new URL(s.url);
          } catch {
            return err(sw, `invalid url "${s.url}"`);
          }
          if (u.protocol !== "https:" && u.protocol !== "http:") err(sw, `url must be http(s): "${s.url}"`);
          if (seenUrls.has(s.url)) warn("duplicate source", `${sw}: ${s.url}`);
          seenUrls.add(s.url);
        });
      }
    });
  });

  // ---- Graph shape ----
  for (const [id, nb] of adj) {
    if (nb.size === 0) err(`node ${id}`, "has no connections");
  }
  const seen = new Set();
  const components = [];
  for (const id of adj.keys()) {
    if (seen.has(id) || adj.get(id).size === 0) continue;
    const comp = [];
    const stack = [id];
    seen.add(id);
    while (stack.length) {
      const v = stack.pop();
      comp.push(v);
      for (const w of adj.get(v)) {
        if (!seen.has(w)) {
          seen.add(w);
          stack.push(w);
        }
      }
    }
    components.push(comp);
  }
  components.sort((a, b) => b.length - a.length);
  for (const comp of components.slice(1)) {
    const hubs = [...comp]
      .sort((a, b) => adj.get(b).size - adj.get(a).size)
      .slice(0, 3)
      .map((id) => `${nodes.get(id).node.name} (${id})`);
    warn(
      "cluster cut off from the main graph",
      `${comp.length} nodes, e.g. ${hubs.join(", ")}: no path from these to the rest of the graph`
    );
  }

  // ---- Meta ----
  const suggested = raw.meta?.suggestedPaths;
  if (suggested !== undefined) {
    if (!Array.isArray(suggested)) err("meta.suggestedPaths", "must be an array of [from, to] pairs");
    else
      suggested.forEach((pair, i) => {
        const where = `meta.suggestedPaths[${i}]`;
        if (!Array.isArray(pair) || pair.length !== 2) return err(where, "must be a [from, to] pair");
        for (const id of pair) if (!nodes.has(id)) err(where, `refers to missing node \`${id}\``);
        if (pair[0] === pair[1]) err(where, "from and to are the same node");
        if (nodes.has(pair[0]) && nodes.has(pair[1]) && !components.some((c) => c.includes(pair[0]) && c.includes(pair[1]))) {
          err(where, `no path exists between ${pair[0]} and ${pair[1]}`);
        }
      });
  }

  // ---- Registry usage ----
  const used = { nodeKinds: new Set(), scenes: new Map(), reasonTypes: new Set() };
  for (const { node } of nodes.values()) {
    used.nodeKinds.add(node.kind);
    if (node.scene) used.scenes.set(node.scene, (used.scenes.get(node.scene) ?? 0) + 1);
  }
  for (const l of raw.links) for (const r of l?.reasons ?? []) used.reasonTypes.add(r?.type);
  for (const key of ["nodeKinds", "reasonTypes"]) {
    for (const id of registry[key]) if (!used[key].has(id)) warn("unused registry entry", `${key}.${id} is never used`);
  }
  for (const id of registry.scenes) {
    const count = used.scenes.get(id) ?? 0;
    if (count === 0) warn("unused registry entry", `scenes.${id} has no nodes`);
    else if (count < 5) warn("thin scene", `scenes.${id} has only ${count} node${count === 1 ? "" : "s"}`);
  }

  return {
    errors,
    warnings,
    stats: {
      nodes: nodes.size,
      links: raw.links.length,
      reasons: reasonCount,
      components: components.length,
    },
  };
}

function main() {
  const args = process.argv.slice(2);
  const verbose = args.includes("--verbose");
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = args.find((a) => !a.startsWith("--")) ?? path.join(here, "../public/data/graph.json");

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    console.error(`Could not read ${file}: ${e.message}`);
    process.exit(1);
  }

  const { errors, warnings, stats } = validateDataset(raw);
  const rel = path.relative(process.cwd(), file) || file;
  if (stats) {
    console.log(
      `${rel}: ${stats.nodes} nodes, ${stats.links} links, ${stats.reasons} reasons, ${stats.components} connected cluster${stats.components === 1 ? "" : "s"}`
    );
  }

  if (warnings.length) {
    const byCat = new Map();
    for (const w of warnings) {
      if (!byCat.has(w.category)) byCat.set(w.category, []);
      byCat.get(w.category).push(w.msg);
    }
    console.log(`\n${warnings.length} warning${warnings.length === 1 ? "" : "s"}:`);
    const limit = verbose ? Infinity : 5;
    for (const [cat, msgs] of byCat) {
      console.log(`  ${cat} (${msgs.length})`);
      for (const m of msgs.slice(0, limit)) console.log(`    - ${m}`);
      if (msgs.length > limit) console.log(`    … ${msgs.length - limit} more (--verbose to list all)`);
    }
  }

  if (errors.length) {
    console.log(`\n${errors.length} error${errors.length === 1 ? "" : "s"}:`);
    for (const e of errors) console.log(`  - ${e}`);
    process.exit(1);
  }
  console.log("\nNo errors.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
