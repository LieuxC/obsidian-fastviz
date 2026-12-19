import { describe, expect, it } from "vitest";
import type { TemplateIO, TemplateLoadContext } from "../../src/templates/index";
import {
  addMatrices,
  analyzeMat2,
  applyMat2,
  clipInfiniteLineToRect,
  composeMat2,
  computeDeformedGridSegments,
  computeWorldViewport,
  formatDotProductExpansion,
  interpolateMat2,
  matrixTemplateFactory,
  multiplyMatrices,
  parseMatrixSpec,
  pickNiceStep,
  sampleHeatmapCellStyle,
  type Mat2,
  type MatrixViewSpec,
  type Transform2DSpec,
} from "../../src/templates/matrix/index";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

function createSvgMockDom() {
  const { doc, host } = createMockDom();
  const patchEl = (el: MockElement): MockElement => {
    (el.style as unknown as Record<string, unknown>).minHeight = "";
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      origSetAttr(name, value);
      if (name === "class") el.className = value;
    };
    return el;
  };
  const extendedDoc = doc as unknown as {
    createElementNS(ns: string, tagName: string): MockElement;
    createElement(tagName: string): MockElement;
  };
  const origCreate = doc.createElement.bind(doc);
  extendedDoc.createElement = (tagName: string) => patchEl(origCreate(tagName));
  extendedDoc.createElementNS = (_ns: string, tagName: string) => patchEl(origCreate(tagName));
  return { doc, host };
}

function makeIo(mockServices = createMockServices()): TemplateIO {
  return {
    readText: async () => "",
    services: mockServices.services,
  };
}

function makeCtx(
  overrides: Partial<TemplateLoadContext>,
  io: TemplateIO = makeIo(),
): TemplateLoadContext {
  return {
    rawSource: overrides.rawSource ?? "",
    bodySource: overrides.bodySource ?? "",
    directive: overrides.directive ?? null,
    parsedYaml: overrides.parsedYaml ?? null,
    defaultTemplateId: "matrix",
    io,
  };
}

describe("fv-matrix parsing, auto-multiplication, heatmap, and hover dot-product", () => {
  it("parses L1 shorthand rows and inline block split markers", () => {
    const spec = parseMatrixSpec(makeCtx({
      bodySource: "1 2 | 3\n4 5 | 6\n---\n7 8 | 9",
      parsedYaml: null,
    })) as MatrixViewSpec;

    expect(spec.mode).toBe("matrix");
    expect(spec.matrices).toHaveLength(1);
    const block = spec.matrices[0]!;
    expect(block.rows).toBe(3);
    expect(block.cols).toBe(3);
    expect(block.rowSplits).toEqual([2]);
    expect(block.colSplits).toEqual([2]);
    expect(block.data[2]).toEqual([7, 8, 9]);
  });

  it("auto-computes C = A * B and A + B, and rejects dimension mismatch", () => {
    const prod = multiplyMatrices(
      [
        [1, 2],
        [3, 4],
      ],
      [
        [5, 6],
        [7, 8],
      ],
    );
    expect(prod).toEqual([
      [19, 22],
      [43, 50],
    ]);

    const sum = addMatrices(
      [[1, 2]],
      [[3, 4]],
      1,
    );
    expect(sum).toEqual([[4, 6]]);

    expect(() => multiplyMatrices([[1, 2]], [[1, 2]])).toThrow(/维度不匹配/);

    const eqSpec = parseMatrixSpec(makeCtx({
      parsedYaml: {
        equation: {
          A: [
            [1, 2],
            [3, 4],
          ],
          B: [
            [5, 6],
            [7, 8],
          ],
          op: "*",
        },
      },
    })) as MatrixViewSpec;

    expect(eqSpec.equation).toEqual({ op: "*", leftIndex: 0, rightIndex: 1, resultIndex: 2 });
    expect(eqSpec.matrices[2]!.data).toEqual([
      [19, 22],
      [43, 50],
    ]);
    expect(formatDotProductExpansion([1, 2], [6, 8], 22, 2)).toBe("1·6 + 2·8 = 22");
  });

  it("cross-highlights row of A and column of B on hover/tap-pin and supports viewport drag-pan", async () => {
    const { host } = createSvgMockDom();
    const mockSvc = createMockServices();
    const io = makeIo(mockSvc);
    const instance = await matrixTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        equation: {
          A: [
            [1, 2],
            [3, 4],
          ],
          B: [
            [5, 6],
            [7, 8],
          ],
          op: "*",
        },
      },
    }, io));

    instance.mount(host);
    const mockHost = host as unknown as MockElement;
    const staticLayer = mockHost.querySelector(".fastviz-static")!;
    const initialSvg = staticLayer.querySelector("svg")!;
    expect(initialSvg.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    expect(initialSvg.getAttribute("viewBox")).toMatch(/^-10 -10 /);

    // Hover C[0][1] (= 22)
    const targetCell = mockHost.findAll(
      (el) =>
        el.classList.contains("fv-matrix-cell") &&
        el.getAttribute("data-matrix-index") === "2" &&
        el.getAttribute("data-row") === "0" &&
        el.getAttribute("data-col") === "1",
    )[0];
    expect(targetCell).toBeDefined();
    targetCell!.dispatchEvent({ type: "pointerenter" });

    // Row 0 of A (matrix 0) and Col 1 of B (matrix 1) must be highlighted
    const highlightedRects = mockHost.findAll((el) => el.getAttribute("data-highlighted") === "true");
    // 2 cells in row 0 of A + 2 cells in col 1 of B + 1 cell C[0][1] = 5 cells
    expect(highlightedRects).toHaveLength(5);

    const readoutText = mockHost
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent)
      .join(" | ");
    expect(readoutText).toContain("1·6 + 2·8 = 22");

    // Touch tap pins, and tapping the same cell again unpins cleanly
    targetCell!.dispatchEvent({ type: "pointerleave" });
    targetCell!.dispatchEvent({ type: "pointerenter", pointerType: "touch" });
    targetCell!.dispatchEvent({ type: "click" });
    expect(mockHost.findAll((el) => el.getAttribute("data-highlighted") === "true")).toHaveLength(5);
    targetCell!.dispatchEvent({ type: "click" });
    expect(mockHost.findAll((el) => el.getAttribute("data-highlighted") === "true")).toHaveLength(0);

    // Drag-pan updates viewBox via SvgViewportController without recreating <svg>
    const stage = mockHost.querySelector(".fastviz-template-stage")!;
    const viewBoxBeforePan = initialSvg.getAttribute("viewBox");
    stage.dispatchEvent({ type: "pointerdown", pointerType: "mouse", button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    stage.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 160, clientY: 130 });
    stage.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 160, clientY: 130 });
    mockSvc.flushRaf();
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(initialSvg.getAttribute("viewBox")).not.toBe(viewBoxBeforePan);

    instance.dispose();
  });

  it("renders Self-Attention heatmap with token labels and high-contrast cell text", async () => {
    const darkCell = sampleHeatmapCellStyle("viridis", 0);
    const lightCell = sampleHeatmapCellStyle("viridis", 1);
    expect(darkCell.text).toBe("#f8fafc");
    expect(lightCell.text).toBe("#0f172a");

    const { host } = createSvgMockDom();
    const io = makeIo();
    const instance = await matrixTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        title: "Self-Attention Weights",
        heatmap: true,
        colormap: "viridis",
        rowLabels: ["[CLS]", "The", "cat"],
        colLabels: ["[CLS]", "The", "cat"],
        data: [
          [0.6, 0.2, 0.2],
          [0.1, 0.7, 0.2],
          [0.1, 0.3, 0.6],
        ],
      },
    }, io));

    instance.mount(host);
    const mockHost = host as unknown as MockElement;
    const cells = mockHost.findAll((el) => el.classList.contains("fv-matrix-cell"));
    expect(cells).toHaveLength(9);
    const allTexts = mockHost.findAll((el) => el.tagName === "text").map((el) => el.textContent);
    expect(allTexts).toContain("[CLS]");
    expect(allTexts).toContain("cat");
    instance.dispose();
  });
});

describe("fv-matrix 2D linear transformation & eigen2d solver", () => {
  it("solves real distinct eigenvalues & eigenvectors accurately", () => {
    const m: Mat2 = [
      [2, 1],
      [1, 2],
    ];
    const res = analyzeMat2(m);
    expect(res.det).toBeCloseTo(3, 9);
    expect(res.trace).toBeCloseTo(4, 9);
    expect(res.rank).toBe(2);
    expect(res.kind).toBe("real-distinct");
    expect(res.realEigenvalues[0]).toBeCloseTo(3, 9);
    expect(res.realEigenvalues[1]).toBeCloseTo(1, 9);
    expect(res.eigenvectors).toHaveLength(2);

    // Verify M v = lambda v for each eigenvector
    for (const ev of res.eigenvectors) {
      expect(Math.hypot(ev.x, ev.y)).toBeCloseTo(1, 9);
      const [mx, my] = applyMat2(m, ev.x, ev.y);
      expect(mx).toBeCloseTo(ev.lambda * ev.x, 8);
      expect(my).toBeCloseTo(ev.lambda * ev.y, 8);
    }
  });

  it("handles repeated scalar identity, defective shear, singular projection, and complex rotations", () => {
    // Scalar multiple of I
    const diag = analyzeMat2([
      [3, 0],
      [0, 3],
    ]);
    expect(diag.kind).toBe("repeated-diagonal");
    expect(diag.eigenvectors).toHaveLength(2);
    expect(diag.realEigenvalues).toEqual([3, 3]);

    // Defective shear
    const shear = analyzeMat2([
      [1, 1],
      [0, 1],
    ]);
    expect(shear.kind).toBe("repeated-defective");
    expect(shear.det).toBeCloseTo(1, 9);
    expect(shear.eigenvectors).toHaveLength(1);
    expect(shear.eigenvectors[0]!.x).toBeCloseTo(1, 9);
    expect(shear.eigenvectors[0]!.y).toBeCloseTo(0, 9);

    // Singular rank-1 projection
    const proj = analyzeMat2([
      [0.5, 0.5],
      [0.5, 0.5],
    ]);
    expect(proj.det).toBeCloseTo(0, 9);
    expect(proj.rank).toBe(1);
    expect(proj.realEigenvalues[0]).toBeCloseTo(1, 9);
    expect(proj.realEigenvalues[1]).toBeCloseTo(0, 9);

    // 90-degree rotation -> complex eigenvalues ±i
    const rot = analyzeMat2([
      [0, -1],
      [1, 0],
    ]);
    expect(rot.kind).toBe("complex");
    expect(rot.complexEigenvalues).not.toBeNull();
    expect(rot.complexEigenvalues!.real).toBeCloseTo(0, 9);
    expect(rot.complexEigenvalues!.imag).toBeCloseTo(1, 9);
    expect(rot.eigenvectors).toHaveLength(0);
    expect(rot.formattedEigenvalues).toBe("±1i");

    // Composition M = M2 * M1
    const composed = composeMat2([
      [
        [1, 1],
        [0, 1],
      ],
      [
        [2, 0],
        [0, 2],
      ],
    ]);
    expect(composed).toEqual([
      [2, 2],
      [0, 2],
    ]);
    expect(interpolateMat2(composed, 0)).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(interpolateMat2(composed, 1)).toEqual(composed);
  });

  it("mounts 2D transform stage with morph slider, orientation-flip parallelogram, and visibility pause", async () => {
    const { host } = createSvgMockDom();
    const mockSvc = createMockServices();
    const io = makeIo(mockSvc);

    const spec = parseMatrixSpec(makeCtx({
      directive: "transform",
      parsedYaml: {
        matrix: [
          [1, 0],
          [0, -1],
        ],
        vectors: [{ x: 1, y: 1, label: "v" }],
        initialT: 1,
      },
    }, io)) as Transform2DSpec;
    expect(spec.mode).toBe("transform");

    const instance = await matrixTemplateFactory.loadContext!(makeCtx({
      directive: "transform",
      parsedYaml: {
        matrix: [
          [1, 0],
          [0, -1],
        ],
        vectors: [{ x: 1, y: 1, label: "v" }],
        initialT: 1,
      },
    }, io));

    instance.mount(host);
    const mockHost = host as unknown as MockElement;
    const root = mockHost.children[0] as unknown as HTMLElement;
    const staticLayer = mockHost.querySelector(".fastviz-static")!;
    const initialSvg = staticLayer.querySelector("svg")!;
    expect(initialSvg.getAttribute("viewBox")).toBe("0 0 640 360");

    // Reflection has det = -1 -> flipped orientation parallelogram
    const para = mockHost.findAll((el) => el.classList.contains("fv-transform-det-parallelogram"))[0];
    expect(para?.getAttribute("data-orientation")).toBe("flipped");

    // Capture basis <line> references to assert ZERO DOM recreation during t updates
    const basisLinesBefore = mockHost.findAll((el) => el.classList.contains("fv-transform-basis-vector"));
    expect(basisLinesBefore).toHaveLength(2);
    const basisJBefore = basisLinesBefore[1]!;
    const basisJY2AtOne = basisJBefore.getAttribute("y2");

    // Eigenvector spans and unit ellipse rendered
    expect(mockHost.findAll((el) => el.classList.contains("fv-transform-eigenspan"))).toHaveLength(2);
    expect(mockHost.findAll((el) => el.classList.contains("fv-transform-unit-ellipse"))).toHaveLength(1);

    // Move slider to t = 0 -> identity -> positive orientation parallelogram IN-PLACE (zero DOM recreation!)
    const slider = mockHost.findAll((el) => el.getAttribute("data-transform-slider") === "t")[0];
    expect(slider).toBeDefined();
    slider!.value = "0";
    slider!.dispatchEvent({ type: "input" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    const basisLinesAfter = mockHost.findAll((el) => el.classList.contains("fv-transform-basis-vector"));
    expect(basisLinesAfter[0]).toBe(basisLinesBefore[0]);
    expect(basisLinesAfter[1]).toBe(basisJBefore);
    expect(basisJBefore.getAttribute("y2")).not.toBe(basisJY2AtOne);
    const paraAtZero = mockHost.findAll((el) => el.classList.contains("fv-transform-det-parallelogram"))[0];
    expect(paraAtZero).toBe(para);
    expect(paraAtZero?.getAttribute("data-orientation")).toBe("positive");

    // Drag-pan shifts world camera IN-PLACE (keeps fixed screen viewBox & zero <svg> recreation)
    const stage = mockHost.querySelector(".fastviz-template-stage")!;
    const originXBeforePan = Number(basisJBefore.getAttribute("x1"));
    const originYBeforePan = Number(basisJBefore.getAttribute("y1"));
    stage.dispatchEvent({ type: "pointerdown", pointerType: "mouse", button: 0, pointerId: 1, clientX: 200, clientY: 150 });
    stage.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 250, clientY: 190 });
    stage.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 250, clientY: 190 });
    mockSvc.flushRaf();
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(initialSvg.getAttribute("viewBox")).toBe("0 0 640 360");
    expect(Number(basisJBefore.getAttribute("x1"))).toBeCloseTo(originXBeforePan + 50, 1);
    expect(Number(basisJBefore.getAttribute("y1"))).toBeCloseTo(originYBeforePan + 40, 1);

    // Zoom HUD, preset preservation, double-click camera reset, and snapshot/restore camera state
    const zoomInBtn = mockHost.findAll((el) => el.classList.contains("fv-viewport-zoom-in"))[0];
    expect(zoomInBtn).toBeDefined();
    const snapAfterPan = instance.snapshot?.() as { camera?: { centerX: number; centerY: number; worldHalfSpan: number } };
    expect(snapAfterPan?.camera?.centerX).toBeLessThan(0);
    zoomInBtn!.dispatchEvent({ type: "click" });
    mockSvc.flushRaf();
    const snapAfterZoom = instance.snapshot?.() as { camera?: { centerX: number; centerY: number; worldHalfSpan: number } };
    expect(snapAfterZoom?.camera?.worldHalfSpan).toBeLessThan(snapAfterPan!.camera!.worldHalfSpan);

    // Switching a matrix preset preserves the current panned/zoomed camera & existing <svg>
    const shearBtn = mockHost.findAll((el) => el.getAttribute("data-transform-preset") === "Shear")[0];
    expect(shearBtn).toBeDefined();
    shearBtn!.dispatchEvent({ type: "click" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    const snapAfterPreset = instance.snapshot?.() as { camera?: { centerX: number; centerY: number; worldHalfSpan: number } };
    expect(snapAfterPreset?.camera).toEqual(snapAfterZoom?.camera);

    // Double-click resets camera back to origin without destroying <svg>
    stage.dispatchEvent({ type: "dblclick" });
    mockSvc.flushRaf();
    const snapAfterDblClick = instance.snapshot?.() as { camera?: { centerX: number; centerY: number; worldHalfSpan: number } };
    expect(snapAfterDblClick?.camera?.centerX).toBe(0);
    expect(snapAfterDblClick?.camera?.centerY).toBe(0);

    // Restore brings back the saved panned/zoomed camera
    instance.restore?.(snapAfterZoom);
    const snapRestored = instance.snapshot?.() as { camera?: { centerX: number; centerY: number; worldHalfSpan: number } };
    expect(snapRestored?.camera).toEqual(snapAfterZoom?.camera);

    // Start animation via play button -> schedules RAF, then pause automatically when off-screen
    const playBtn = mockHost.findAll((el) => el.getAttribute("data-transform-action") === "play")[0];
    expect(playBtn).toBeDefined();
    playBtn!.dispatchEvent({ type: "click" });
    expect(mockSvc.pendingRafCount()).toBeGreaterThan(0);

    // Run one animation frame and confirm zero DOM recreation
    mockSvc.flushRaf();
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(mockHost.findAll((el) => el.classList.contains("fv-transform-basis-vector"))[1]).toBe(basisJBefore);

    // Scroll off-screen -> animation pauses & RAF cancelled
    mockSvc.setVisible(root, false);
    expect(mockSvc.pendingRafCount()).toBe(0);
    expect(playBtn!.getAttribute("aria-pressed")).toBe("false");

    // Scroll back into view -> resumes animation
    mockSvc.setVisible(root, true);
    expect(mockSvc.pendingRafCount()).toBeGreaterThan(0);

    instance.dispose();
    expect(mockSvc.pendingRafCount()).toBe(0);
  });

  it("parses @transform factors composition (M = Mk...M1), infers transform mode from factors, and validates empty factors", () => {
    const spec = parseMatrixSpec(makeCtx({
      directive: "transform",
      bodySource: [
        "title: 复合变换（先错切再镜像反射，det = -1）",
        "style: sunset",
        "factors:",
        "  - [[1, 0.8], [0, 1]]",
        "  - [[1, 0], [0, -1]]",
        "vectors:",
        "  - { x: 1, y: 1, label: u }",
        "initialT: 1",
        "height: 360",
      ].join("\n"),
      parsedYaml: {
        title: "复合变换（先错切再镜像反射，det = -1）",
        style: "sunset",
        factors: [
          [
            [1, 0.8],
            [0, 1],
          ],
          [
            [1, 0],
            [0, -1],
          ],
        ],
        vectors: [{ x: 1, y: 1, label: "u" }],
        initialT: 1,
        height: 360,
      },
    })) as Transform2DSpec;

    expect(spec.mode).toBe("transform");
    expect(spec.factors).toEqual([
      [
        [1, 0.8],
        [0, 1],
      ],
      [
        [1, 0],
        [0, -1],
      ],
    ]);
    // M = M2 * M1 = [[1, 0], [0, -1]] * [[1, 0.8], [0, 1]] = [[1, 0.8], [0, -1]]
    expect(spec.matrix).toEqual([
      [1, 0.8],
      [0, -1],
    ]);
    expect(analyzeMat2(spec.matrix).det).toBeCloseTo(-1, 9);
    expect(spec.vectors).toEqual([{ x: 1, y: 1, label: "u", color: undefined }]);

    // Infers transform mode from `factors` even without `@transform` directive
    const inferred = parseMatrixSpec(makeCtx({
      directive: null,
      parsedYaml: {
        factors: [
          { matrix: [[1, 1], [0, 1]] },
          { data: [[2, 0], [0, 2]] },
        ],
      },
    })) as Transform2DSpec;
    expect(inferred.mode).toBe("transform");
    expect(inferred.matrix).toEqual([
      [2, 2],
      [0, 2],
    ]);

    // Empty `factors` yields a clear validation error instead of falling back to bodySource text parsing
    expect(() =>
      parseMatrixSpec(makeCtx({
        directive: "transform",
        bodySource: "title: bad\nfactors: []",
        parsedYaml: { title: "bad", factors: [] },
      })),
    ).toThrow(/factors/);

    // YAML metadata without matrix/factors falls back to the default 2x2 matrix instead of parsing YAML text as a grid
    const defaultMat = parseMatrixSpec(makeCtx({
      directive: "transform",
      bodySource: "title: default stage",
      parsedYaml: { title: "default stage" },
    })) as Transform2DSpec;
    expect(defaultMat.matrix).toEqual([
      [2, 1],
      [1, 2],
    ]);
  });

  it("computes infinite world viewport, Liang–Barsky clipping, distant deformed grid coverage, and singular fallback", () => {
    expect(pickNiceStep(0.6)).toBe(1);
    expect(pickNiceStep(1.2)).toBe(2);
    expect(pickNiceStep(3.1)).toBe(5);
    expect(pickNiceStep(7.5)).toBe(10);

    // 1:1 isotropic roundtrip on non-square stage
    const metrics = computeWorldViewport({ centerX: 25, centerY: -18, worldHalfSpan: 4 }, 600, 300);
    expect(metrics.pxPerUnit).toBeCloseTo(300 / 8, 9);
    expect(metrics.screenToWorldX(metrics.worldToScreenX(27.5))).toBeCloseTo(27.5, 9);
    expect(metrics.screenToWorldY(metrics.worldToScreenY(-15.25))).toBeCloseTo(-15.25, 9);

    // Liang–Barsky clips infinite lines cleanly
    const diag = clipInfiniteLineToRect(0, 0, 1, 1, { xMin: -2, xMax: 4, yMin: -1, yMax: 3 });
    expect(diag).toEqual([-1, -1, 3, 3]);
    expect(clipInfiniteLineToRect(10, 0, 0, 1, { xMin: -2, xMax: 4, yMin: -1, yMax: 3 })).toBeNull();

    // Distant pan still generates full deformed grid segments covering the viewport with O(1) cap
    const shearReflect: Mat2 = [
      [1, 0.8],
      [0, -1],
    ];
    const farSegments = computeDeformedGridSegments(shearReflect, metrics, 31);
    expect(farSegments.length).toBeGreaterThan(6);
    expect(farSegments.length).toBeLessThanOrEqual(62);
    for (const seg of farSegments) {
      expect(Number.isFinite(seg.x1)).toBe(true);
      expect(Number.isFinite(seg.y1)).toBe(true);
      expect(Number.isFinite(seg.x2)).toBe(true);
      expect(Number.isFinite(seg.y2)).toBe(true);
    }

    // Singular matrix (det = 0, e.g. reflection mid-flip at t = 0.5 or rank-1 projection) degrades safely
    const midFlip = interpolateMat2(shearReflect, 0.5);
    const originMetrics = computeWorldViewport({ centerX: 0, centerY: 0, worldHalfSpan: 3 }, 580, 400);
    const singularSegments = computeDeformedGridSegments(midFlip, originMetrics, 41);
    expect(singularSegments.length).toBeGreaterThan(0);
    expect(singularSegments.length).toBeLessThanOrEqual(4);
  });

  it("renders dynamic tick labels for distant panned coordinates without any clipped inner boundary", async () => {
    const { host } = createSvgMockDom();
    const mockSvc = createMockServices();
    const io = makeIo(mockSvc);

    const instance = await matrixTemplateFactory.loadContext!(makeCtx({
      directive: "transform",
      parsedYaml: {
        matrix: [
          [1, 0.8],
          [0, -1],
        ],
        initialT: 1,
      },
    }, io));

    instance.mount(host);
    const mockHost = host as unknown as MockElement;
    // Pan far away to (centerX = 40, centerY = -20) via restore
    instance.restore?.({
      style: "fresh",
      t: 1,
      matrix: [
        [1, 0.8],
        [0, -1],
      ],
      camera: { centerX: 40, centerY: -20, worldHalfSpan: 4 },
    });

    const visibleTicks = mockHost
      .findAll((el) => el.classList.contains("fv-transform-tick-label") && el.getAttribute("display") !== "none")
      .map((el) => el.textContent);
    expect(visibleTicks).toContain("40");
    expect(visibleTicks).toContain("-20");

    // Deformed grid still actively renders lines in the distant viewport
    const visibleDeformed = mockHost.findAll(
      (el) => el.classList.contains("fv-transform-grid-line") && el.getAttribute("display") !== "none",
    );
    expect(visibleDeformed.length).toBeGreaterThan(4);

    instance.dispose();
  });
});
