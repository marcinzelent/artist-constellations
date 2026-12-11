import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { linkScore, strengthLevel } from "../graph";
import {
  computeIsolatedRadialPositions,
  computeLabelPlacements,
  computeLeafTierOffsets,
  computeLinkLabelPlacements,
  computeNodeStats,
  computeSceneAnchors,
  computeSceneClusters,
  computeTimelineGeometry,
  dominantReasonForLink,
  initializeForcePositions,
  nodeRadius,
  rectsIntersect,
} from "../layout";
import { getReasonMeta, normalizeGraphData, resolveReasonMap, resolveSceneMap } from "../types";

const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../public/data/graph.json"), "utf8"));
const graph = normalizeGraphData(raw);
const reasonMap = resolveReasonMap(graph);
const sceneMap = resolveSceneMap(graph);

interface TestSimNode extends SimulationNodeDatum {
  id: string;
}
interface TestSimLink extends SimulationLinkDatum<TestSimNode> {
  id: string;
  score: number;
}

describe("decluttered layout and label placement on public/data/graph.json", () => {
  const stats = computeNodeStats(graph.links, reasonMap);
  const sceneAnchors = computeSceneAnchors(graph.nodes);
  const leafTiers = computeLeafTierOffsets(graph.nodes, stats);
  const initPos = initializeForcePositions(graph.nodes, stats, sceneAnchors, leafTiers);

  const simNodes: TestSimNode[] = graph.nodes.map((n) => {
    const p = initPos.get(n.id)!;
    return { id: n.id, x: p.x, y: p.y };
  });
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const simLinks: TestSimLink[] = graph.links.map((l) => ({
    id: l.id,
    source: l.source,
    target: l.target,
    score: linkScore(l, reasonMap),
  }));

  const sim = forceSimulation<TestSimNode>(simNodes)
    .force(
      "link",
      forceLink<TestSimNode, TestSimLink>(simLinks)
        .id((d) => d.id)
        .distance((l) => {
          const sId = typeof l.source === "object" ? l.source.id : String(l.source);
          const tId = typeof l.target === "object" ? l.target.id : String(l.target);
          const degA = stats.count.get(sId) ?? 1;
          const degB = stats.count.get(tId) ?? 1;
          const maxD = Math.max(degA, degB);
          const minD = Math.min(degA, degB);
          const base = 112 - strengthLevel(l.score) * 6;
          if (minD === 1) {
            const leafId = degA === 1 ? sId : tId;
            return base + Math.min(130, Math.max(0, maxD - 3) * 3.4) + (leafTiers.get(leafId) ?? 0);
          }
          return base + Math.min(170, Math.sqrt(degA + degB) * 16);
        })
        .strength((l) => {
          const sId = typeof l.source === "object" ? l.source.id : String(l.source);
          const tId = typeof l.target === "object" ? l.target.id : String(l.target);
          const minD = Math.min(stats.count.get(sId) ?? 1, stats.count.get(tId) ?? 1);
          return minD === 1 ? 0.72 : 0.3 + strengthLevel(l.score) * 0.08;
        })
    )
    .force(
      "charge",
      forceManyBody<TestSimNode>()
        .strength((d) => {
          const deg = stats.count.get(d.id) ?? 1;
          return deg === 1 ? -190 : -380 - Math.min(1800, deg * 40);
        })
        .distanceMax(460)
    )
    .force("center", forceCenter(0, 0))
    .force(
      "x",
      forceX<TestSimNode>((d) => {
        if ((stats.count.get(d.id) ?? 0) === 1) return 0;
        const sc = nodeById.get(d.id)?.scene;
        return (sc && sceneAnchors.get(sc)?.[0]) || 0;
      }).strength((d) => ((stats.count.get(d.id) ?? 0) === 1 ? 0 : 0.04))
    )
    .force(
      "y",
      forceY<TestSimNode>((d) => {
        if ((stats.count.get(d.id) ?? 0) === 1) return 0;
        const sc = nodeById.get(d.id)?.scene;
        return (sc && sceneAnchors.get(sc)?.[1]) || 0;
      }).strength((d) => ((stats.count.get(d.id) ?? 0) === 1 ? 0 : 0.04))
    )
    .force(
      "collide",
      forceCollide<TestSimNode>().radius((d) => nodeRadius(stats.strength.get(d.id) ?? 0) + 23).iterations(2)
    );

  for (let i = 0; i < 105; i++) sim.tick();
  const positions = new Map(simNodes.map((n) => [n.id, n]));

  it("prevents node-shape overlaps across Ministry's 44-neighbor hub", () => {
    const minNeighbors = graph.links
      .filter((l) => l.source === "ministry" || l.target === "ministry")
      .map((l) => (l.source === "ministry" ? l.target : l.source));
    expect(minNeighbors.length).toBe(44);

    let shapeOverlaps = 0;
    for (let i = 0; i < minNeighbors.length; i++) {
      for (let j = i + 1; j < minNeighbors.length; j++) {
        const a = positions.get(minNeighbors[i])!;
        const b = positions.get(minNeighbors[j])!;
        const d = Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0));
        const minReq =
          nodeRadius(stats.strength.get(minNeighbors[i]) ?? 0) +
          nodeRadius(stats.strength.get(minNeighbors[j]) ?? 0) +
          12;
        if (d < minReq) shapeOverlaps++;
      }
    }
    expect(shapeOverlaps).toBe(0);
  });

  it("produces zero overlapping node labels and hides dimmed background labels at all zoom levels", () => {
    const focus = "ministry";
    const neighborSet = new Set<string>([focus]);
    const focusLinks = new Set<string>();
    for (const l of graph.links) {
      if (l.source === focus || l.target === focus) {
        neighborSet.add(l.source);
        neighborSet.add(l.target);
        focusLinks.add(l.id);
      }
    }
    const dimmedSet = new Set(graph.nodes.filter((n) => !neighborSet.has(n.id)).map((n) => n.id));
    const dimmedLinks = new Set(graph.links.filter((l) => !focusLinks.has(l.id)).map((l) => l.id));

    for (const zoomScale of [0.4, 1.0, 1.35, 1.9]) {
      const { placements, occupied } = computeLabelPlacements({
        nodes: graph.nodes,
        positions,
        strengthMap: stats.strength,
        radiusFn: (id) => nodeRadius(stats.strength.get(id) ?? 0),
        zoomScale,
        selectedNode: focus,
        hover: null,
        focus,
        hasPath: false,
        pathNodeSet: new Set(),
        neighborSet,
        dimmedSet,
      });

      // Dimmed nodes must not show labels when a focus is active
      for (const dimId of dimmedSet) {
        expect(placements.has(dimId)).toBe(false);
      }
      expect(placements.has(focus)).toBe(true);

      // Pairwise label boxes must never overlap each other
      const placedBoxes = [...placements.values()].map((p) => p.box);
      for (let i = 0; i < placedBoxes.length; i++) {
        for (let j = i + 1; j < placedBoxes.length; j++) {
          expect(rectsIntersect(placedBoxes[i], placedBoxes[j])).toBe(false);
        }
      }

      // Link labels must not pile up or overlap placed node labels
      const { linkLabels } = computeLinkLabelPlacements({
        links: graph.links,
        positions,
        occupied,
        focusLinks,
        selectedLink: null,
        hoverLink: null,
        pathLinkSet: new Set(),
        dimmedLinks,
        zoomScale,
        isolated: false,
        shortLabelFor: (l) => {
          const dom = dominantReasonForLink(l, reasonMap);
          return dom ? getReasonMeta(reasonMap, dom.type).label.split(" ")[0] : "";
        },
      });

      if (zoomScale < 1.85) {
        // Hub with 44 links suppresses mass link-pill spam at normal zoom
        expect(linkLabels.size).toBe(0);
      }
      const linkBoxes = [...linkLabels.values()].map((ll) => ll.box);
      for (let i = 0; i < linkBoxes.length; i++) {
        for (let j = i + 1; j < linkBoxes.length; j++) {
          expect(rectsIntersect(linkBoxes[i], linkBoxes[j])).toBe(false);
        }
        for (const nb of placedBoxes) {
          expect(rectsIntersect(linkBoxes[i], nb)).toBe(false);
        }
      }
    }
  });

  it("keeps isolated Ministry and The Fall constellation labels collision-free", () => {
    for (const [hubId, expectedPositionCount, expectedLabelCount] of [
      // Ministry's 44 neighbors plus the hub produce 45 positions, all of which can be labelled.
      ["ministry", 45, 45],
      // The Fall's 47 neighbors plus the hub produce 49 positions (gained Gorillaz guest link).
      ["thefall", 49, 49],
    ] as const) {
      const isoPos = computeIsolatedRadialPositions(hubId, graph.nodes, graph.links, stats, reasonMap);
      expect(isoPos.size).toBe(expectedPositionCount);

      const neighborSet = new Set(isoPos.keys());
      const isoNodes = graph.nodes.filter((n) => neighborSet.has(n.id));
      const { placements } = computeLabelPlacements({
        nodes: isoNodes,
        positions: isoPos,
        strengthMap: stats.strength,
        radiusFn: (id) => nodeRadius(stats.strength.get(id) ?? 0),
        zoomScale: 0.95,
        selectedNode: hubId,
        hover: null,
        focus: hubId,
        hasPath: false,
        pathNodeSet: new Set(),
        neighborSet,
        dimmedSet: new Set(),
      });

      expect(placements.size).toBe(expectedLabelCount);
      const boxes = [...placements.values()].map((p) => p.box);
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(rectsIntersect(boxes[i], boxes[j])).toBe(false);
        }
      }
    }
  });

  it("allocates proportional timeline lanes and bounded scene clusters", () => {
    const timeline = computeTimelineGeometry(graph.nodes, Object.keys(sceneMap), 1970, 2025);
    const ppw = timeline.lanes.get("post-punk-wave")!;
    const lit = timeline.lanes.get("lit-film")!;
    expect(ppw.height).toBeGreaterThan(lit.height * 2);

    const clusters = computeSceneClusters(graph.nodes, positions, sceneMap);
    expect(clusters.length).toBeGreaterThan(5);
    for (const c of clusters) {
      expect(Number.isFinite(c.cx)).toBe(true);
      expect(Number.isFinite(c.cy)).toBe(true);
      expect(c.rx).toBeLessThanOrEqual(720);
      expect(c.ry).toBeLessThanOrEqual(680);
    }
  });
});
