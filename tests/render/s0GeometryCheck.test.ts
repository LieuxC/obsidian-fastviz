import { describe, expect, it } from "vitest";

interface GeometryFinding {
  checkId: string;
  status: "pass" | "warn" | "fail";
  measured: number | null;
  threshold: number;
  detail: string;
}

interface GeometryCheckModule {
  evaluateGeometryChecks(metrics: Record<string, unknown>, options?: Record<string, unknown>): {
    passed: boolean;
    failCount: number;
    warnCount: number;
    findings: GeometryFinding[];
  };
  buildManualReviewChecklist(report: Record<string, unknown>): string;
}

describe("S0.3b automated geometry checker & checklist", () => {
  it("reports legend occlusion and bit-number shrinkage while passing clean unoccluded controls", async () => {
    const modPath = "../../scripts/review/geometryCheck.mjs";
    const mod = (await import(modPath)) as GeometryCheckModule;

    // 1. Simulated 9-curve legend overlapping curve bounds
    const legendFail = mod.evaluateGeometryChecks({
      horizontalOverflowPx: 0,
      legendRect: { x: 20, y: 80, width: 220, height: 110 },
      curveCount: 9,
      curves: [
        { rect: { x: 30, y: 70, width: 340, height: 210 } },
        { rect: { x: 30, y: 75, width: 340, height: 205 } },
      ],
      toolbarRowCount: 3,
      hint: { visible: false, rect: null },
      svgTexts: [{ text: "0", effectiveFontPx: 11, rect: { x: 200, y: 290, width: 10, height: 12 } }],
    });
    expect(legendFail.passed).toBe(false);
    expect(legendFail.findings.find((f) => f.checkId === "legend-occludes-plot-area")?.status).toBe("fail");

    // 2. Simulated 32-bit bitfield shrunk bit numbers (~4.3px)
    const bitfieldFail = mod.evaluateGeometryChecks({
      horizontalOverflowPx: 0,
      legendRect: null,
      curveCount: 0,
      curves: [],
      toolbarRowCount: 1,
      hint: { visible: false, rect: null },
      svgTexts: [
        { text: "31", effectiveFontPx: 4.3, rect: { x: 20, y: 40, width: 8, height: 5 } },
        { text: "0", effectiveFontPx: 4.3, rect: { x: 320, y: 40, width: 5, height: 5 } },
      ],
    });
    expect(bitfieldFail.passed).toBe(false);
    expect(bitfieldFail.findings.find((f) => f.checkId === "svg-text-below-min-px")?.status).toBe("fail");

    // 3. Clean unoccluded single-curve control (intentional curve-on-curve intersections are allowed)
    const cleanPass = mod.evaluateGeometryChecks({
      horizontalOverflowPx: 0,
      legendRect: null,
      curveCount: 2,
      curves: [
        { rect: { x: 40, y: 60, width: 500, height: 220 } },
        { rect: { x: 40, y: 60, width: 500, height: 220 } },
      ],
      toolbarRowCount: 1,
      hint: { visible: false, rect: null },
      svgTexts: [
        { text: "-4", effectiveFontPx: 12, rect: { x: 40, y: 290, width: 16, height: 14 } },
        { text: "4", effectiveFontPx: 12, rect: { x: 520, y: 290, width: 10, height: 14 } },
      ],
    });
    expect(cleanPass.passed).toBe(true);
    expect(cleanPass.failCount).toBe(0);
    expect(cleanPass.warnCount).toBe(0);
  });

  it("generates a human checklist that explicitly lists unverified physical/host environments", async () => {
    const modPath = "../../scripts/review/geometryCheck.mjs";
    const mod = (await import(modPath)) as GeometryCheckModule;
    const md = mod.buildManualReviewChecklist({
      generatedAt: "2026-12-20T00:00:00Z",
      environment: { chromePath: "/path/to/chrome", platform: "darwin", nodeVersion: "v24.14.1" },
      repeatability: { identical: true },
      totalConsoleErrors: 0,
      totalPageErrors: 0,
      samples: [],
    });
    expect(md).toContain("Real Obsidian desktop host");
    expect(md).toContain("Real Obsidian mobile");
    expect(md).toContain("Physical hardware GPU");
  });
});
