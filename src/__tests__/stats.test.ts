import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { computeStats, sourceDomain } from "../stats";
import { normalizeGraphData } from "../types";

const member = (source: string, target: string, year?: string, url = "https://en.wikipedia.org/wiki/X") => ({
  source,
  target,
  reasons: [{ type: "member", text: `${source} in ${target}`, year, verified: true, sources: [{ url }] }],
});

// a - b - c - d, plus a triangle c - e - f - c, plus a separate pair x - y.
const g = normalizeGraphData({
  nodes: [
    { id: "a", name: "A", kind: "person", scene: "s1" },
    { id: "b", name: "B", kind: "band", scene: "s1" },
    { id: "c", name: "C", kind: "person", scene: "s1" },
    { id: "d", name: "D", kind: "band", scene: "s2" },
    { id: "e", name: "E", kind: "band", scene: "s2" },
    { id: "f", name: "F", kind: "person", scene: "s2" },
    { id: "x", name: "X", kind: "person", scene: "s3" },
    { id: "y", name: "Y", kind: "band", scene: "s3" },
  ],
  links: [
    member("a", "b", "1962-", "https://www.discogs.com/release/1"),
    member("c", "b", "1980-1984"),
    member("c", "d", "1990s"),
    member("c", "e", "1985"),
    member("f", "e"),
    { source: "f", target: "c", reasons: [{ type: "influence", text: "F drew on C", directed: true, verified: false }] },
    member("x", "y"),
  ],
});

describe("computeStats", () => {
  const s = computeStats(g);

  it("counts totals and components", () => {
    expect(s.totals).toMatchObject({ nodes: 8, links: 7, reasons: 7, verified: 6, dated: 4, leaves: 4 });
    expect(s.components.map((c) => c.length)).toEqual([6, 2]);
  });

  it("measures distances in the main component", () => {
    expect(s.distances?.diameter).toBe(3);
    // pairs at 1 hop = 6 links in the main component
    expect(s.distances?.histogram[1]).toBe(6);
  });

  it("finds crossroads and load-bearing nodes", () => {
    expect(s.crossroads[0].id).toBe("c");
    // Removing c strands d and splits a-b from e-f: 5 - 2 = 3 nodes off the largest piece.
    expect(s.loadBearingNodes.find((x) => x.id === "c")?.count).toBe(3);
    // b holds a; one node isn't enough to report.
    expect(s.loadBearingNodes.find((x) => x.id === "b")).toBeUndefined();
    // c - b cuts off {a, b}; links into the triangle aren't bridges.
    expect(s.loadBearingLinks).toEqual([{ id: expect.any(String), count: 2 }]);
  });

  it("tracks scenes, roles, time and sourcing", () => {
    expect(s.scenes.find((x) => x.id === "s2")).toMatchObject({ nodes: 3, links: 4, outward: 0.75 });
    expect(s.influences).toEqual([{ id: "c", count: 1 }]);
    expect(s.influenced).toEqual([{ id: "f", count: 1 }]);
    expect(s.decades.map((d) => d.decade)).toEqual([1960, 1980, 1990]);
    // "1990s" is too vague to rank as a span.
    expect(s.longestTies.some((t) => t.year === "1990s")).toBe(false);
    expect(s.longestTies[0].year).toBe("1962-");
    expect(s.domains[0]).toEqual({ id: "wikipedia.org", count: 5 });
    expect(s.wikipediaOnly).toBe(5);
  });

  it("normalises source domains", () => {
    expect(sourceDomain("https://de.wikipedia.org/wiki/Neu!")).toBe("wikipedia.org");
    expect(sourceDomain("https://www.discogs.com/x")).toBe("discogs.com");
    expect(sourceDomain("not a url")).toBeNull();
  });
});

describe("computeStats on the real dataset", () => {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../public/data/graph.json"), "utf8"));
  const s = computeStats(normalizeGraphData(raw));

  it("produces sane figures", () => {
    expect(s.distances).not.toBeNull();
    expect(s.distances!.averageHops).toBeGreaterThan(1);
    expect(s.crossroads[0].share).toBeGreaterThan(0);
    expect(s.crossroads[0].share).toBeLessThan(1);
    expect(s.decades.reduce((a, d) => a + d.count, 0)).toBe(s.totals.dated);
  });
});
