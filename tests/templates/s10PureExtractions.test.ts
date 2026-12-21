import { describe, expect, it } from "vitest";
import { analyzeMat2 } from "../../src/templates/matrix/eigen2d";
import {
  clientDeltaToStageDeltaPure,
  clientToStagePointPure,
  zoomTransformCameraAtAnchor,
} from "../../src/templates/matrix/transformCamera";
import { computeWorldViewport } from "../../src/templates/matrix/transformGridMath";
import { resolveTransformLabelPlacements } from "../../src/templates/matrix/transformLabelLayout";
import { buildTransformReadouts } from "../../src/templates/matrix/transformReadoutModel";
import { detectDsTypeFromBody, parseSimpleBracketArray, stripDsQuotes } from "../../src/templates/ds/shorthand";
import { isTreeNullToken, parseNodeToken, splitTreeArrayTokens } from "../../src/templates/tree/tokenize";
import { dedupeVennStrings, parseVennL1FallbackText, splitVennListText } from "../../src/templates/venn/shorthand";

describe("S10.4 pure extracted modules (zero DOM / zero Vault)", () => {
  it("S10.4a: keeps anchor world coordinates stable across zoom and converts client deltas", () => {
    const camera = { centerX: 0.5, centerY: -0.25, worldHalfSpan: 4 };
    const before = computeWorldViewport(camera, 600, 400);
    const anchorStage = clientToStagePointPure(300, 200, { left: 100, top: 50, width: 600, height: 400 }, 600, 400);
    const wxBefore = before.screenToWorldX(anchorStage.x);
    const wyBefore = before.screenToWorldY(anchorStage.y);

    const nextCam = zoomTransformCameraAtAnchor(camera, before, 2, anchorStage);
    const after = computeWorldViewport(nextCam, 600, 400);
    expect(Math.abs(after.screenToWorldX(anchorStage.x) - wxBefore)).toBeLessThan(1e-9);
    expect(Math.abs(after.screenToWorldY(anchorStage.y) - wyBefore)).toBeLessThan(1e-9);

    expect(clientDeltaToStageDeltaPure(10, 20, { left: 0, top: 0, width: 300, height: 200 }, 600, 400)).toEqual({
      dx: 20,
      dy: 40,
    });
  });

  it("S10.4b: resolves label collisions respecting priority, bounds, and exclusion zones", () => {
    const placed = resolveTransformLabelPlacements(
      [
        {
          id: "low",
          anchorX: 20,
          anchorY: 20,
          width: 40,
          height: 16,
          priority: 1,
          candidates: [{ dx: 0, dy: 0 }, { dx: 0, dy: 24 }],
        },
        {
          id: "high",
          anchorX: 20,
          anchorY: 20,
          width: 40,
          height: 16,
          priority: 10,
          candidates: [{ dx: 0, dy: 0 }],
        },
        {
          id: "oob",
          anchorX: 500,
          anchorY: 500,
          width: 40,
          height: 16,
          priority: 5,
          candidates: [{ dx: 0, dy: 0 }],
        },
      ],
      { width: 200, height: 200 },
      [{ x: 0, y: 0, width: 10, height: 10 }],
    );

    const high = placed.find((p) => p.id === "high")!;
    const low = placed.find((p) => p.id === "low")!;
    const oob = placed.find((p) => p.id === "oob")!;
    expect(high.placed).toBe(true);
    expect(high.y).toBe(20);
    expect(low.placed).toBe(true);
    expect(low.y).toBe(44);
    expect(oob.placed).toBe(false);
    expect(oob.omittedReason).toBe("out-of-bounds");
  });

  it("S10.4c: builds structured readouts from tiny and complex eigen analyses", () => {
    const tinyId: [[number, number], [number, number]] = [[1e-5, 0], [0, 1e-5]];
    const tinyReadouts = buildTransformReadouts({
      analysis: analyzeMat2(tinyId),
      matrix: tinyId,
      t: 1,
      zh: false,
      zeroBasisNotes: [],
    });
    expect(tinyReadouts.find((r) => r.label === "Rank")?.value).toBe(2);

    const rot: [[number, number], [number, number]] = [[0, -1], [1, 0]];
    const rotReadouts = buildTransformReadouts({
      analysis: analyzeMat2(rot),
      matrix: rot,
      t: 0.5,
      zh: true,
      zeroBasisNotes: ["e1"],
    });
    expect(rotReadouts.some((r) => r.label === "零向量" && r.formatted === "e1")).toBe(true);
    expect(rotReadouts[0]?.label).toBe("det(M(0.50))");
  });

  it("S10.4e/f/g: parses DS, Tree, and Venn L1 shorthand purely without DOM or Vault", () => {
    expect(stripDsQuotes("\"hello\"")).toBe("hello");
    expect(parseSimpleBracketArray("[1, 'two', null]")).toEqual([1, "two", null]);
    expect(detectDsTypeFromBody("-> q0\nq0 -> q1: a")).toBe("fsm");
    expect(detectDsTypeFromBody("A -> B: foo\nB -> C: bar")).toBe("graph");

    expect(isTreeNullToken("∅")).toBe(true);
    expect(splitTreeArrayTokens("[10:B, 5(bf=+1), null, 7*]")).toEqual(["10:B", "5(bf=+1)", "null", "7*"]);
    expect(parseNodeToken("15:R(bf=+1)*", "rbtree")).toMatchObject({
      label: "15",
      color: "red",
      badge: "bf=+1",
      highlighted: true,
    });

    expect(splitVennListText("[a, \"b, c\", d]")).toEqual(["a", "b, c", "d"]);
    expect(dedupeVennStrings(["a", "b", "a", ""])).toEqual(["a", "b"]);
    expect(parseVennL1FallbackText("A: [1, 2]\nB: [2, 3]")).toEqual({ A: ["1", "2"], B: ["2", "3"] });
  });
});
