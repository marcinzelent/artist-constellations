import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  alternativePaths,
  bfsDistances,
  buildAdj,
  computeNodeYears,
  datasetYearBounds,
  findFoldableLeaves,
  findPath,
  linkScore,
  parseYearRange,
  reasonMatchesYearRange,
  strengthLevel,
} from "../graph";
import {
  findDuplicateNodes,
  matchesNodeQuery,
  normalizeGraphData,
  validateGraphSchema,
  type GraphData,
} from "../types";

const sampleGraph: GraphData = normalizeGraphData({
  nodes: [
    { id: "a", name: "Artist A", kind: "person", scene: "scene-1", aliases: ["Alpha"] },
    { id: "b", name: "Band B", kind: "band", scene: "scene-1" },
    { id: "c", name: "Artist C", kind: "person", scene: "scene-2" },
    { id: "d", name: "Label D", kind: "label", scene: "scene-2" },
    { id: "e", name: "Artist E", kind: "person", scene: "scene-2" },
  ],
  links: [
    // Direct weak 2-hop route A -> D -> E (label links, weight 2 each)
    { source: "a", target: "d", reasons: [{ type: "label", text: "Signed to D", year: "1982-1984", verified: true }] },
    { source: "d", target: "e", reasons: [{ type: "label", text: "Also on D", year: "1985", verified: false }] },
    // Longer 3-hop route with strong member/collaboration ties A -> B -> C -> E
    {
      source: "a",
      target: "b",
      reasons: [
        { type: "member", text: "Founder of B", year: "1979-1983", verified: true },
        { type: "production", text: "Produced debut", year: "1980", verified: true },
      ],
    },
    { source: "b", target: "c", reasons: [{ type: "member", text: "Co-member", year: "early 1980s", verified: true }] },
    { source: "c", target: "e", reasons: [{ type: "collaboration", text: "Duo LP", year: "1991-92", verified: true }] },
  ],
});

describe("strength and scoring", () => {
  it("computes linkScore and 1..5 strengthLevel accurately", () => {
    const ab = sampleGraph.links.find((l) => (l.source === "a" && l.target === "b") || (l.source === "b" && l.target === "a"))!;
    expect(linkScore(ab)).toBe(8); // member (5) + production (3)
    expect(strengthLevel(linkScore(ab))).toBe(4);
    expect(strengthLevel(1)).toBe(1);
    expect(strengthLevel(2)).toBe(2);
    expect(strengthLevel(5)).toBe(3);
    expect(strengthLevel(9)).toBe(5);
  });
});

describe("pathfinding and Yen's k-shortest paths", () => {
  const adj = buildAdj(sampleGraph);

  it("finds shortest hop path in shortest mode and strongest chain in strongest mode", () => {
    const shortest = findPath(adj, "a", "e", "shortest");
    expect(shortest?.nodes).toEqual(["a", "d", "e"]);
    expect(shortest?.hops).toBe(2);

    const strongest = findPath(adj, "a", "e", "strongest");
    expect(strongest?.nodes).toEqual(["a", "b", "c", "e"]);
    expect(strongest?.hops).toBe(3);
    expect(strongest?.weakest).toBe(4);
  });

  it("returns multiple distinct loopless routes via Yen's algorithm and respects avoidNodes", () => {
    const routes = alternativePaths(adj, "a", "e", "shortest", undefined, 4);
    expect(routes.length).toBe(2);
    expect(routes[0].nodes).toEqual(["a", "d", "e"]);
    expect(routes[1].nodes).toEqual(["a", "b", "c", "e"]);

    // Avoiding node "d" forces the route through b -> c
    const avoidingD = alternativePaths(adj, "a", "e", "shortest", undefined, 4, new Set(["d"]));
    expect(avoidingD.length).toBe(1);
    expect(avoidingD[0].nodes).toEqual(["a", "b", "c", "e"]);
  });

  it("computes BFS degrees of separation", () => {
    const dists = bfsDistances(adj, "a");
    expect(dists.get("a")).toBe(0);
    expect(dists.get("b")).toBe(1);
    expect(dists.get("d")).toBe(1);
    expect(dists.get("e")).toBe(2);
  });
});

describe("year parsing and timeline bounds", () => {
  it("parses single years, ranges, shorthand ranges, open-ended ranges, and decades", () => {
    expect(parseYearRange("1984")).toEqual([1984, 1984]);
    expect(parseYearRange("1979-1984")).toEqual([1979, 1984]);
    expect(parseYearRange("1981-82")).toEqual([1981, 1982]);
    expect(parseYearRange("early 1980s")).toEqual([1980, 1983]);
    expect(parseYearRange("mid-1980s")).toEqual([1984, 1986]);
    expect(parseYearRange("late 1970s")).toEqual([1977, 1979]);
    expect(parseYearRange("1990s")).toEqual([1990, 1999]);
    expect(parseYearRange("1982-")).toEqual([1982, new Date().getFullYear()]);
    expect(parseYearRange("1982-1997, 2010-")).toEqual([1982, new Date().getFullYear()]);
    expect(parseYearRange(undefined)).toBeNull();
  });

  it("filters reasons by year span and computes node years", () => {
    const r = { id: "r1", type: "member", text: "Test", year: "1981-82" };
    expect(reasonMatchesYearRange(r, 1980, 1985)).toBe(true);
    expect(reasonMatchesYearRange(r, 1983, 1990)).toBe(false);
    expect(datasetYearBounds(sampleGraph)).toEqual([1970, 1992]);
    const yrs = computeNodeYears(sampleGraph);
    expect(yrs.get("a")).toBeGreaterThanOrEqual(1979);
  });
});

describe("schema validation, aliases, duplicate detection, and CSV round-trip", () => {
  it("detects schema errors with exact paths", () => {
    const issues = validateGraphSchema({
      nodes: [{ id: "", name: "Bad Node" }],
      links: [{ source: "a", target: "b", reasons: [] }],
    });
    expect(issues).toContain("nodes[0].id must be a non-empty string.");
    expect(issues).toContain("links[0].reasons must be a non-empty array.");
  });

  it("matches aliases in search and detects duplicate nodes", () => {
    expect(matchesNodeQuery(sampleGraph.nodes[0], "alpha")).toEqual({
      matched: true,
      matchedAlias: "Alpha",
    });
    const dups = findDuplicateNodes(sampleGraph.nodes, "Alpha");
    expect(dups.map((d) => d.id)).toEqual(["a"]);
  });

  it("folds groups of single-connection nodes into their hub", () => {
    const nodes = ["band", "m1", "m2", "m3", "other", "o1", "o2", "x", "y"].map((id) => ({ id }));
    const links = [
      ...["m1", "m2", "m3"].map((m) => ({ source: m, target: "band" })),
      { source: "band", target: "other" },
      ...["o1", "o2"].map((m) => ({ source: "other", target: m })),
      { source: "x", target: "y" },
    ];
    const groups = findFoldableLeaves(nodes, links);
    expect([...groups.keys()]).toEqual(["band"]);
    expect(groups.get("band")).toEqual(["m1", "m2", "m3"]);
    expect(findFoldableLeaves(nodes, links, 2).get("other")).toEqual(["o1", "o2"]);
  });

  it("validates public/data/graph.json and leaves no node disconnected", () => {
    const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../public/data/graph.json"), "utf8"));
    expect(validateGraphSchema(raw)).toEqual([]);
    const data = normalizeGraphData(raw);
    expect(data.nodes.length).toBeGreaterThanOrEqual(80);
    // Scenes may form separate clusters, but no node should be left with nothing attached.
    const adj = buildAdj(data);
    for (const node of data.nodes) {
      expect(adj.get(node.id)?.length ?? 0).toBeGreaterThan(0);
    }
    // Uncertain claims may be explicitly unverified, but all reasons need sources.
    for (const link of data.links) {
      for (const reason of link.reasons) {
        expect(typeof reason.verified).toBe("boolean");
        expect(reason.sources?.length ?? 0).toBeGreaterThan(0);
      }
    }
    const byName = new Map(data.nodes.map((node) => [node.name, node.id]));
    // Representative historic label links are sourced release relationships, not current contracts.
    for (const [artist, label] of [
      ["Depeche Mode", "Mute Records"], ["Front 242", "Wax Trax! Records"],
      ["Skinny Puppy", "Nettwerk"], ["Green River", "Sub Pop"],
      ["Wire", "Harvest Records"], ["Bauhaus", "4AD"],
      ["Nirvana", "DGC Records"], ["Pearl Jam", "Epic Records"],
      ["The B-52s", "Warner Bros. Records"],
    ]) {
      const artistId = byName.get(artist);
      const labelId = byName.get(label);
      expect(data.nodes.find((node) => node.id === labelId)?.kind).toBe("label");
      const link = data.links.find((item) =>
        (item.source === artistId && item.target === labelId) ||
        (item.target === artistId && item.source === labelId));
      expect(link?.reasons.some((reason) => reason.type === "label" && reason.verified && reason.sources?.length)).toBe(true);
    }
    for (const [band, people] of [
      ["Green River", ["Mark Arm", "Steve Turner", "Alex Vincent", "Jeff Ament", "Stone Gossard", "Bruce Fairweather", "Chuck Treece"]],
      ["Temple of the Dog", ["Chris Cornell", "Jeff Ament", "Stone Gossard", "Mike McCready", "Matt Cameron", "Eddie Vedder", "Rick Parashar"]],
      ["Front 242", ["Daniel Bressanutti", "Jean-Luc De Meyer", "Richard 23"]],
      ["Front Line Assembly", ["Bill Leeb", "Rhys Fulber"]],
      ["Skinny Puppy", ["Bill Leeb", "cEvin Key", "Nivek Ogre"]],
      ["Ministry", ["Al Jourgensen", "Paul Raven"]],
      ["The B-52s", ["Kate Pierson", "Sara Lee"]],
      ["Laibach", ["Milan Fras", "Dejan Knez"]],
      ["Depeche Mode", ["Dave Gahan", "Alan Wilder"]],
      ["Einstürzende Neubauten", ["Blixa Bargeld", "N.U. Unruh"]],
      ["The Young Gods", ["Franz Treichler", "Roli Mosimann"]],
      ["Nitzer Ebb", ["Bon Harris", "Douglas McCarthy"]],
      ["Wire", ["Colin Newman", "Robert Grey"]],
    ] as const) {
      const bandId = byName.get(band);
      expect(bandId).toBeDefined();
      for (const person of people) {
        const personId = byName.get(person);
        expect(personId).toBeDefined();
        const link = data.links.find((item) =>
          (item.source === personId && item.target === bandId) ||
          (item.target === personId && item.source === bandId));
        expect(link?.reasons.some((reason) => reason.verified && reason.sources?.length)).toBe(true);
      }
    }
  });
});
