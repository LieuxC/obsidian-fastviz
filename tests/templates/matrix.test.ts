import { describe, expect, it } from "vitest";
import { COLORMAPS } from "../../src/core/types";
import { contrastRatio } from "../../src/render/theme";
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

function createSvgMockDom(defaultClientWidth?: number) {
  const { doc, host } = createMockDom();
  if (defaultClientWidth !== undefined) (host as unknown as MockElement).clientWidth = defaultClientWidth;
  const patchEl = (el: MockElement): MockElement => {
    if (defaultClientWidth !== undefined) el.clientWidth = defaultClientWidth;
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

  it("S3.4a: rejects unknown op '/', verifies hand-filled C with tolerance, and marks symbolic manual results", async () => {
    // 1. Unknown op "/" must throw (NEVER silently multiply 6*2 = 12!)
    expect(() =>
      parseMatrixSpec(makeCtx({
        parsedYaml: { A: [[6]], B: [[2]], op: "/" },
      })),
    ).toThrow(/不支持的矩阵运算符/);

    expect(() =>
      parseMatrixSpec(makeCtx({
        parsedYaml: { equation: { A: [[6]], B: [[2]], operator: "/" } },
      })),
    ).toThrow(/不支持的矩阵运算符/);

    // 2. Wrong hand-filled C (6 + 2 = 42) must throw citing C[1, 1]
    expect(() =>
      parseMatrixSpec(makeCtx({
        parsedYaml: { A: [[6]], B: [[2]], op: "+", C: [[42]] },
      })),
    ).toThrow(/C\[1, 1\].*8.*42/);

    // 3. Correct hand-filled C (6 + 2 = 8) passes
    const validManual = parseMatrixSpec(makeCtx({
      parsedYaml: { A: [[6]], B: [[2]], op: "+", C: [[8]] },
    })) as MatrixViewSpec;
    expect(validManual.equation?.resultSource).toBe("manual-verified");
    expect(validManual.matrices[2]?.data).toEqual([[8]]);

    // 4. Floating-point tolerance: 0.1 + 0.2 = 0.3 passes
    const floatTol = parseMatrixSpec(makeCtx({
      parsedYaml: { A: [[0.1]], B: [[0.2]], op: "add", C: [[0.3]] },
    })) as MatrixViewSpec;
    expect(floatTol.equation?.op).toBe("+");
    expect(floatTol.equation?.resultSource).toBe("manual-verified");

    // 5. Default omitted op stays multiplication, aliases work, non-square shapes checked
    const defaultMul = parseMatrixSpec(makeCtx({
      parsedYaml: {
        A: [[1, 2, 3], [4, 5, 6]],
        B: [[1], [0], [2]],
      },
    })) as MatrixViewSpec;
    expect(defaultMul.equation?.op).toBe("*");
    expect(defaultMul.matrices[2]?.data).toEqual([[7], [16]]);

    const subAlias = parseMatrixSpec(makeCtx({
      parsedYaml: { equation: { A: [[5, 3]], B: [[2, 1]], operator: "minus" } },
    })) as MatrixViewSpec;
    expect(subAlias.equation?.op).toBe("-");
    expect(subAlias.matrices[2]?.data).toEqual([[3, 2]]);

    // Wrong C shape for (2x3)*(3x1)
    expect(() =>
      parseMatrixSpec(makeCtx({
        parsedYaml: {
          A: [[1, 2, 3], [4, 5, 6]],
          B: [[1], [0], [2]],
          C: [[7, 0], [16, 0]],
        },
      })),
    ).toThrow(/形状不匹配/);

    // 6. Symbolic teaching illustration preserves display & explicitly tags manual-symbolic
    const symbolic = parseMatrixSpec(makeCtx({
      parsedYaml: {
        A: [["a", "b"]],
        B: [["c", "d"]],
        op: "+",
        C: [["a+c", "b+d"]],
      },
    })) as MatrixViewSpec;
    expect(symbolic.equation?.resultSource).toBe("manual-symbolic");

    const { host } = createSvgMockDom();
    const io = makeIo();
    const symInst = await matrixTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        A: [["a", "b"]],
        B: [["c", "d"]],
        op: "+",
        C: [["a+c", "b+d"]],
      },
    }, io));
    symInst.mount(host);
    const mockHost = host as unknown as MockElement;
    const readoutValues = mockHost
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent ?? "");
    expect(readoutValues.some((v) => v.includes("手填符号示意") || v.includes("symbolic"))).toBe(true);
    symInst.dispose();

    // Missing C with symbolic operands gives clear reason
    expect(() =>
      parseMatrixSpec(makeCtx({
        parsedYaml: { A: [["a"]], B: [["b"]], op: "+" },
      })),
    ).toThrow(/省略结果矩阵 C/);
  });

  it("S3.4b: exposes per-block heatmap scales, separate/merged legends, hover traceability, constant/empty/tiny-span domains", async () => {
    const mountMatrix = async (parsedYaml: Record<string, unknown>) => {
      const { host } = createSvgMockDom();
      const io = makeIo();
      const inst = await matrixTemplateFactory.loadContext!(makeCtx({ parsedYaml }, io));
      inst.mount(host);
      return { host: host as unknown as MockElement, inst };
    };

    // 1. Two distinct domains [0, 1] and [100, 200]
    const two = await mountMatrix({
      title: "Two ranges",
      heatmap: true,
      matrices: [
        [[0, 0.5, 1], [0.1, 0.2, 0.9]],
        [[100, 150, 200], [110, 120, 190]],
      ],
    });
    const legends = two.host.findAll((el) => el.classList.contains("fv-matrix-legend"));
    expect(legends).toHaveLength(2);
    const legendTexts = two.host
      .findAll((el) => el.classList.contains("fv-matrix-legend-label"))
      .map((el) => el.textContent ?? "")
      .join(" | ");
    expect(legendTexts).toContain("M1: 0");
    expect(legendTexts).toContain("1");
    expect(legendTexts).toContain("M2: 100");
    expect(legendTexts).toContain("200");

    const readoutText = two.host
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent ?? "")
      .join(" | ");
    expect(readoutText).toContain("[0, 1]");
    expect(readoutText).toContain("[100, 200]");

    // Hover 0.5 (M1[0,1]) vs 150 (M2[0,1]) -> each traceable to its own scale!
    const cell05 = two.host.findAll(
      (el) => el.classList.contains("fv-matrix-cell") && el.getAttribute("data-matrix-index") === "0" && el.getAttribute("data-row") === "0" && el.getAttribute("data-col") === "1",
    )[0]!;
    cell05.dispatchEvent({ type: "pointerenter" });
    expect(two.host.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" "))
      .toContain("M1: [0, 1]");

    const cell150 = two.host.findAll(
      (el) => el.classList.contains("fv-matrix-cell") && el.getAttribute("data-matrix-index") === "1" && el.getAttribute("data-row") === "0" && el.getAttribute("data-col") === "1",
    )[0]!;
    cell150.dispatchEvent({ type: "pointerenter" });
    expect(two.host.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" "))
      .toContain("M2: [100, 200]");
    two.inst.dispose();

    // 2. Swapped order still exposes both domains accurately
    const swapped = await mountMatrix({
      heatmap: true,
      matrices: [
        [[100, 150, 200], [110, 120, 190]],
        [[0, 0.5, 1], [0.1, 0.2, 0.9]],
      ],
    });
    const swappedReadout = swapped.host
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent ?? "")
      .join(" | ");
    expect(swappedReadout).toContain("[100, 200]");
    expect(swappedReadout).toContain("[0, 1]");
    swapped.inst.dispose();

    // 3. Same domain + same colormap merges; same domain + different colormap stays separate
    const merged = await mountMatrix({
      heatmap: true,
      matrices: [[[0, 1]], [[0, 1]]],
    });
    expect(merged.host.findAll((el) => el.classList.contains("fv-matrix-legend"))).toHaveLength(1);
    merged.inst.dispose();

    const diffCmap = await mountMatrix({
      heatmap: true,
      matrices: [
        { data: [[0, 1]], colormap: "viridis" },
        { data: [[0, 1]], colormap: "plasma" },
      ],
    });
    expect(diffCmap.host.findAll((el) => el.classList.contains("fv-matrix-legend"))).toHaveLength(2);
    diffCmap.inst.dispose();

    // 4. Negative, constant, non-numeric/missing (not treated as 0), and 1e-14 tiny span
    const edgeCases = await mountMatrix({
      heatmap: true,
      matrices: [
        { label: "Neg", data: [[-5, -1]] },
        { label: "Const", data: [[5, 5]] },
        { label: "Text", data: [["N/A", null]] },
        { label: "Tiny", data: [[0, 1e-14]] },
      ],
    });
    expect(edgeCases.host.findAll((el) => el.classList.contains("fv-matrix-legend"))).toHaveLength(4);
    const edgeLabels = edgeCases.host
      .findAll((el) => el.classList.contains("fv-matrix-legend-label"))
      .map((el) => el.textContent ?? "")
      .join(" | ");
    expect(edgeLabels).toContain("-5");
    expect(edgeLabels).toContain("-1");
    expect(edgeLabels).toContain("常量 5");
    expect(edgeLabels).toContain("无数值");
    expect(edgeLabels).toContain("1e-14");

    // Tiny span [0, 1e-14] must map 0 and 1e-14 to DIFFERENT colors (not collapsed to constant 0.5!)
    const tinyRects = edgeCases.host
      .findAll((el) => el.classList.contains("fv-matrix-cell") && el.getAttribute("data-matrix-index") === "3")
      .map((g) => g.querySelector("rect")?.getAttribute("fill"));
    expect(tinyRects).toHaveLength(2);
    expect(tinyRects[0]).not.toBe(tinyRects[1]);
    edgeCases.inst.dispose();
  });

  it("S3.4c: supports explicit heatmapScale (local/shared/symmetric), preserves default local, and rejects unknown values", async () => {
    const mountMatrix = async (parsedYaml: Record<string, unknown>) => {
      const { host } = createSvgMockDom();
      const io = makeIo();
      const inst = await matrixTemplateFactory.loadContext!(makeCtx({ parsedYaml }, io));
      inst.mount(host);
      return { host: host as unknown as MockElement, inst };
    };

    // 1. Default omitted heatmapScale stays "local" (M1[0,1]=0.5 and M2[0,1]=150 share mid-color)
    const localSpec = parseMatrixSpec(makeCtx({
      parsedYaml: {
        heatmap: true,
        matrices: [
          [[0, 0.5, 1], [0.1, 0.2, 0.9]],
          [[100, 150, 200], [110, 120, 190]],
        ],
      },
    })) as MatrixViewSpec;
    expect(localSpec.heatmapScale).toBe("local");

    // 2. Shared mode pools [0, 200] -> single merged legend and distinct colors for 0.5 vs 150
    const shared = await mountMatrix({
      title: "Two ranges",
      heatmap: true,
      heatmapScale: "shared",
      matrices: [
        [[0, 0.5, 1], [0.1, 0.2, 0.9]],
        [[100, 150, 200], [110, 120, 190]],
      ],
    });
    expect(shared.host.findAll((el) => el.classList.contains("fv-matrix-legend"))).toHaveLength(1);
    const sharedReadout = shared.host
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent ?? "")
      .join(" | ");
    expect(sharedReadout).toContain("[0, 200]");

    const fill05 = shared.host
      .findAll((el) => el.classList.contains("fv-matrix-cell") && el.getAttribute("data-matrix-index") === "0" && el.getAttribute("data-row") === "0" && el.getAttribute("data-col") === "1")[0]
      ?.querySelector("rect")
      ?.getAttribute("fill");
    const fill150 = shared.host
      .findAll((el) => el.classList.contains("fv-matrix-cell") && el.getAttribute("data-matrix-index") === "1" && el.getAttribute("data-row") === "0" && el.getAttribute("data-col") === "1")[0]
      ?.querySelector("rect")
      ?.getAttribute("fill");
    expect(fill05).toBeDefined();
    expect(fill150).toBeDefined();
    expect(fill05).not.toBe(fill150);
    shared.inst.dispose();

    // 3. Symmetric mode on [-2, 5] -> [-5, 5] with zero center mark
    const sym = await mountMatrix({
      heatmap: true,
      heatmapScale: "symmetric",
      data: [[-2, 0, 5]],
    });
    const symReadout = sym.host
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent ?? "")
      .join(" | ");
    expect(symReadout).toContain("[-5, 5]");
    expect(sym.host.findAll((el) => el.classList.contains("fv-matrix-legend-zero"))).toHaveLength(1);
    expect(sym.host.findAll((el) => el.classList.contains("fv-matrix-legend-zero-label"))[0]?.textContent).toBe("0");
    sym.inst.dispose();

    // 4. Symmetric all-zero matrix avoids divide-by-zero
    const symZero = await mountMatrix({
      heatmap: true,
      heatmapScale: "symmetric",
      data: [[0, 0]],
    });
    const symZeroReadout = symZero.host
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent ?? "")
      .join(" | ");
    expect(symZeroReadout).toContain("常量 0");
    expect(symZeroReadout).not.toContain("NaN");
    symZero.inst.dispose();

    // 5. Shared mode with different colormaps still keeps separate legends
    const diffCmapShared = await mountMatrix({
      heatmap: true,
      heatmapScale: "shared",
      matrices: [
        { data: [[0, 1]], colormap: "viridis" },
        { data: [[100, 200]], colormap: "coolwarm" },
      ],
    });
    expect(diffCmapShared.host.findAll((el) => el.classList.contains("fv-matrix-legend"))).toHaveLength(2);
    diffCmapShared.inst.dispose();

    // 6. Unknown heatmapScale throws field error
    expect(() =>
      parseMatrixSpec(makeCtx({
        parsedYaml: { heatmap: true, heatmapScale: "global", data: [[0, 1]] },
      })),
    ).toThrowError(expect.objectContaining({
      code: "CONFIG_INVALID",
      detail: expect.objectContaining({ field: "heatmapScale" }),
    }));
  });

  it("S6.2b: guarantees >= 4.5:1 text contrast across all 7x257 heatmap samples while preserving exact fill colors and dual-ring selection", async () => {
    let totalChecked = 0;
    for (const cmap of COLORMAPS) {
      let minRatio = Number.POSITIVE_INFINITY;
      for (let i = 0; i <= 256; i += 1) {
        const sample = sampleHeatmapCellStyle(cmap, i / 256);
        const ratio = contrastRatio(sample.text, sample.fill);
        expect(ratio).not.toBeNull();
        expect(ratio!).toBeGreaterThanOrEqual(4.5);
        if (ratio! < minRatio) minRatio = ratio!;
        totalChecked += 1;
      }
      expect(minRatio).toBeGreaterThanOrEqual(4.5);
    }
    expect(totalChecked).toBe(1799);

    // Exact fill preserved for fresh t=0.5 (#1db4a3)
    const midFresh = sampleHeatmapCellStyle("fresh", 0.5);
    expect(midFresh.fill).toBe("#1db4a3");
    expect(midFresh.text).toBe("#0f172a");
    expect(contrastRatio(midFresh.text, midFresh.fill)!).toBeGreaterThanOrEqual(4.5);

    // Two ranges heatmap renders with preserved fill and contrasting dual-ring outline on selection
    const { host: hmHost } = createSvgMockDom();
    const hmIo = makeIo();
    const hmInst = await matrixTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        title: "Two ranges",
        heatmap: true,
        matrices: [
          [[0, 0.5, 1], [0.1, 0.2, 0.9]],
          [[100, 150, 200], [110, 120, 190]],
        ],
      },
    }, hmIo));
    hmInst.mount(hmHost);
    const cellGroups = (hmHost as unknown as MockElement).findAll((el) => el.classList.contains("fv-matrix-cell"));
    expect(cellGroups.length).toBe(12);
    const midCell = cellGroups[1]!; // value 0.5 in matrix 0
    const rectBefore = midCell.children[0]!;
    const fillBefore = rectBefore.getAttribute("fill");
    const innerRing = midCell.children[1]!;
    expect(innerRing.classList.contains("fv-matrix-cell-inner-ring")).toBe(true);
    expect(innerRing.getAttribute("stroke-opacity")).toBe("0");

    // Click selects cell -> fill MUST stay identical, inner contrast ring activates
    midCell.dispatchEvent({ type: "click" });
    expect(rectBefore.getAttribute("fill")).toBe(fillBefore);
    expect(rectBefore.getAttribute("data-highlighted")).toBe("true");
    expect(Number(innerRing.getAttribute("stroke-opacity"))).toBeGreaterThan(0.5);
    hmInst.dispose();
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

  it("S3.3a: computes scale-invariant numerical rank, singular values, ill-conditioning, and overflow flags", () => {
    // Zero matrix -> rank 0
    const zero = analyzeMat2([[0, 0], [0, 0]]);
    expect(zero.rank).toBe(0);
    expect(zero.singular).toBe(true);
    expect(zero.valid).toBe(true);

    // Rank-1 singular matrix [[1, 2], [2, 4]]
    const rank1 = analyzeMat2([[1, 2], [2, 4]]);
    expect(rank1.rank).toBe(1);
    expect(rank1.singular).toBe(true);
    expect(rank1.det).toBeCloseTo(0, 12);

    // 1e-5 scaled identity and rotation -> both rank 2!
    const tinyId = analyzeMat2([[1e-5, 0], [0, 1e-5]]);
    expect(tinyId.rank).toBe(2);
    expect(tinyId.singular).toBe(false);
    expect(tinyId.det).toBeCloseTo(1e-10, 18);
    expect(tinyId.trace).toBeCloseTo(2e-5, 12);

    const tinyRot = analyzeMat2([[0, -1e-5], [1e-5, 0]]);
    expect(tinyRot.rank).toBe(2);
    expect(tinyRot.singular).toBe(false);
    expect(tinyRot.det).toBeCloseTo(1e-10, 18);

    // Scale invariance across 1e-8, 1e-4, 1, 1e4, 1e8
    const scales = [1e-8, 1e-4, 1, 1e4, 1e8];
    const baseFull: Mat2 = [[2, 1], [1, 3]];
    const baseRank1: Mat2 = [[1, 2], [2, 4]];
    for (const s of scales) {
      const scaledFull: Mat2 = [
        [baseFull[0][0] * s, baseFull[0][1] * s],
        [baseFull[1][0] * s, baseFull[1][1] * s],
      ];
      const scaledRank1: Mat2 = [
        [baseRank1[0][0] * s, baseRank1[0][1] * s],
        [baseRank1[1][0] * s, baseRank1[1][1] * s],
      ];
      expect(analyzeMat2(scaledFull).rank).toBe(2);
      expect(analyzeMat2(scaledRank1).rank).toBe(1);
    }

    // Ill-conditioned near-singular matrix (ratio ~1e-9, between 1e-12 and 1e-7)
    const ill = analyzeMat2([[1, 0], [0, 1e-9]]);
    expect(ill.rank).toBe(2);
    expect(ill.illConditioned).toBe(true);

    // Overflow and non-finite inputs handled explicitly
    const huge = analyzeMat2([[1e200, 0], [0, 1e200]]);
    expect(huge.rank).toBe(2);
    expect(huge.overflow).toBe(true);
    const invalid = analyzeMat2([[Number.NaN, 0], [0, 1]]);
    expect(invalid.valid).toBe(false);
  });

  it("S3.3b: classifies scaled identity, rotation, shear, reflection, zero, and ill-conditioned matrices with verified eigenvector residuals", () => {
    const assertResiduals = (m: Mat2, res: ReturnType<typeof analyzeMat2>) => {
      for (const ev of res.eigenvectors) {
        const [ax, ay] = applyMat2(m, ev.x, ev.y);
        const residual = Math.hypot(ax - ev.lambda * ev.x, ay - ev.lambda * ev.y);
        const denom = Math.max(res.scale, 1e-30);
        expect(residual / denom).toBeLessThan(1e-6);
      }
    };

    // 1. 1e-5 scaled identity -> repeated-diagonal, both roots 1e-5
    const tinyIdM: Mat2 = [[1e-5, 0], [0, 1e-5]];
    const tinyId = analyzeMat2(tinyIdM);
    expect(tinyId.rank).toBe(2);
    expect(tinyId.kind).toBe("repeated-diagonal");
    expect(tinyId.realEigenvalues[0]).toBeCloseTo(1e-5, 12);
    expect(tinyId.realEigenvalues[1]).toBeCloseTo(1e-5, 12);
    expect(tinyId.eigenvectors).toHaveLength(2);
    assertResiduals(tinyIdM, tinyId);

    // 2. 1e-5 scaled rotation -> complex ±1e-5i, NO fake real eigenvectors
    const tinyRotM: Mat2 = [[0, -1e-5], [1e-5, 0]];
    const tinyRot = analyzeMat2(tinyRotM);
    expect(tinyRot.rank).toBe(2);
    expect(tinyRot.kind).toBe("complex");
    expect(tinyRot.complexEigenvalues?.real).toBe(0);
    expect(tinyRot.complexEigenvalues?.imag).toBeCloseTo(1e-5, 12);
    expect(tinyRot.eigenvectors).toHaveLength(0);

    // 3. Defective shear (1e-5 scaled) -> repeated-defective with 1D span [1, 0]
    const shearM: Mat2 = [[1e-5, 1e-5], [0, 1e-5]];
    const shear = analyzeMat2(shearM);
    expect(shear.kind).toBe("repeated-defective");
    expect(shear.realEigenvalues[0]).toBeCloseTo(1e-5, 12);
    expect(shear.eigenvectors).toHaveLength(1);
    expect(shear.eigenvectors[0]?.x).toBeCloseTo(1, 10);
    expect(shear.eigenvectors[0]?.y).toBeCloseTo(0, 10);
    assertResiduals(shearM, shear);

    // 4. Reflection -> real-distinct +1 and -1
    const reflM: Mat2 = [[0, 1], [1, 0]];
    const refl = analyzeMat2(reflM);
    expect(refl.kind).toBe("real-distinct");
    expect(refl.realEigenvalues[0]).toBeCloseTo(1, 12);
    expect(refl.realEigenvalues[1]).toBeCloseTo(-1, 12);
    expect(refl.eigenvectors).toHaveLength(2);
    assertResiduals(reflM, refl);

    // 5. Zero matrix -> rank 0, repeated-diagonal 0
    const zero = analyzeMat2([[0, 0], [0, 0]]);
    expect(zero.rank).toBe(0);
    expect(zero.kind).toBe("repeated-diagonal");
    expect(zero.realEigenvalues).toEqual([0, 0]);

    // 6. Ill-conditioned -> stable Vieta small root without cancellation
    const illM: Mat2 = [[1, 1e-4], [0, 1e-9]];
    const ill = analyzeMat2(illM);
    expect(ill.kind).toBe("real-distinct");
    expect(ill.illConditioned).toBe(true);
    expect(ill.realEigenvalues[0]).toBeCloseTo(1, 12);
    expect(ill.realEigenvalues[1]).toBeCloseTo(1e-9, 15);
    assertResiduals(illM, ill);

    // 7. Proportional scaling invariance across 1e-8..1e8
    for (const s of [1e-8, 1e-4, 1, 1e4, 1e8]) {
      expect(analyzeMat2([[0, -s], [s, 0]]).kind).toBe("complex");
      expect(analyzeMat2([[s, 0], [0, s]]).kind).toBe("repeated-diagonal");
      expect(analyzeMat2([[s, s], [0, s]]).kind).toBe("repeated-defective");
      expect(analyzeMat2([[2 * s, s], [s, 3 * s]]).kind).toBe("real-distinct");
    }
  });

  it("S3.3c: unifies transform view geometry, corner badge, and readouts from analyzeMat2(M(t)) with scientific notation", async () => {
    // 1. 1e-5 identity: no zero roots, no rank 1, no singular/degenerate badge
    {
      const { host } = createSvgMockDom();
      const io = makeIo();
      const inst = await matrixTemplateFactory.loadContext!(makeCtx({
        directive: "transform",
        parsedYaml: { matrix: [[1e-5, 0], [0, 1e-5]], initialT: 1 },
      }, io));
      inst.mount(host);
      const mockHost = host as unknown as MockElement;
      const readoutValues = mockHost
        .findAll((el) => el.classList.contains("fastviz-readout-value"))
        .map((el) => el.textContent ?? "");
      expect(readoutValues[0]).toBe("1e-10");
      expect(readoutValues[1]).toBe("2e-5");
      expect(readoutValues[2]).toBe("2");
      expect(readoutValues[3]).toContain("1e-5");
      expect(readoutValues.join(" ")).not.toMatch(/奇异|singular|= 0\b/);

      const detPoly = mockHost.findAll((el) => el.getAttribute("data-orientation") !== null)[0];
      expect(detPoly?.getAttribute("data-orientation")).toBe("positive");
      inst.dispose();
    }

    // 2. 1e-5 rotation: complex ±1e-5i, ZERO real eigenvector arrows
    {
      const { host } = createSvgMockDom();
      const io = makeIo();
      const inst = await matrixTemplateFactory.loadContext!(makeCtx({
        directive: "transform",
        parsedYaml: { matrix: [[0, -1e-5], [1e-5, 0]], initialT: 1 },
      }, io));
      inst.mount(host);
      const mockHost = host as unknown as MockElement;
      const eigenArrows = mockHost.findAll((el) => el.classList.contains("fv-transform-eigenvector"));
      expect(eigenArrows).toHaveLength(0);
      const readoutValues = mockHost
        .findAll((el) => el.classList.contains("fastviz-readout-value"))
        .map((el) => el.textContent ?? "");
      expect(readoutValues[2]).toBe("2");
      expect(readoutValues[3]).toBe("±1e-5i");
      inst.dispose();
    }

    // 3. Scrubbing/pausing t synchronizes graph, M(t) badge, and readouts to the exact same moment
    {
      const { host } = createSvgMockDom();
      const io = makeIo();
      const inst = await matrixTemplateFactory.loadContext!(makeCtx({
        directive: "transform",
        parsedYaml: { matrix: [[0, -1], [1, 0]], initialT: 1 },
      }, io));
      inst.mount(host);
      const mockHost = host as unknown as MockElement;

      const slider = mockHost.findAll((el) => el.tagName === "input" && el.type === "range")[0]!;
      slider.value = "0.5";
      slider.dispatchEvent({ type: "input" });

      const labels = mockHost
        .findAll((el) => el.classList.contains("fastviz-readout-label"))
        .map((el) => el.textContent ?? "");
      const values = mockHost
        .findAll((el) => el.classList.contains("fastviz-readout-value"))
        .map((el) => el.textContent ?? "");
      expect(labels[0]).toBe("det(M(0.50))");
      expect(values[0]).toBe("0.5");
      expect(values[1]).toBe("1");
      expect(values[2]).toBe("2");
      expect(values[3]).toBe("0.5 ± 0.5i");

      // Scrub to t = 0 -> M(0.00) = I -> repeated-diagonal λ = 1
      slider.value = "0";
      slider.dispatchEvent({ type: "input" });
      const valuesAt0 = mockHost
        .findAll((el) => el.classList.contains("fastviz-readout-value"))
        .map((el) => el.textContent ?? "");
      expect(valuesAt0[0]).toBe("1");
      expect(valuesAt0[1]).toBe("2");
      expect(valuesAt0[3]).toContain("λ₁ = λ₂ = 1");
      inst.dispose();
    }
  });

  it("S8.1a: attaches per-block legends tightly, wraps on narrow width, distinguishes missing vs 0, and marks outer-frame row/col indicators", async () => {
    // 1. Two ranges: each legend lives inside its owning block; narrow width wraps vertically
    const { host: narrowHost } = createSvgMockDom(342);
    const io = makeIo();
    const twoInst = await matrixTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        title: "Two ranges",
        heatmap: true,
        matrices: [
          [[0, 0.5, 1], [0.1, 0.2, 0.9]],
          [[100, 150, 200], [110, 120, 190]],
        ],
      },
    }, io));
    twoInst.mount(narrowHost);
    const nh = narrowHost as unknown as MockElement;
    const blocks = nh.findAll((el) => el.classList.contains("fv-matrix-block"));
    expect(blocks).toHaveLength(2);
    // Each block contains its own attached legend
    expect(blocks[0]!.findAll((el) => el.classList.contains("fv-matrix-legend"))).toHaveLength(1);
    expect(blocks[1]!.findAll((el) => el.classList.contains("fv-matrix-legend"))).toHaveLength(1);
    // Narrow 342px wraps block 1 below block 0
    const b0Y = Number(blocks[0]!.findAll((el) => el.classList.contains("fv-matrix-cell"))[0]!.querySelector("rect")!.getAttribute("y"));
    const b1Y = Number(blocks[1]!.findAll((el) => el.classList.contains("fv-matrix-cell"))[0]!.querySelector("rect")!.getAttribute("y"));
    expect(b1Y).toBeGreaterThan(b0Y + 50);

    // Outer-frame row & col indicators activate on cell selection
    const c01 = blocks[0]!.findAll((el) => el.classList.contains("fv-matrix-cell"))[1]!;
    c01.dispatchEvent({ type: "click" });
    const activeInds = nh.findAll(
      (el) => (el.classList.contains("fv-matrix-row-indicator") || el.classList.contains("fv-matrix-col-indicator"))
        && Number(el.getAttribute("opacity")) > 0,
    );
    expect(activeInds).toHaveLength(2);
    twoInst.dispose();

    // 2. Missing/non-numeric cell vs 0 in heatmap
    const { host: missHost } = createSvgMockDom();
    const missInst = await matrixTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        heatmap: true,
        data: [[0, "", "N/A", 10]],
      },
    }, makeIo()));
    missInst.mount(missHost);
    const mh = missHost as unknown as MockElement;
    const cells = mh.findAll((el) => el.classList.contains("fv-matrix-cell"));
    expect(cells[0]!.getAttribute("data-cell-kind")).toBe("numeric");
    expect(cells[1]!.getAttribute("data-cell-kind")).toBe("missing");
    expect(cells[2]!.getAttribute("data-cell-kind")).toBe("missing");
    expect(cells[1]!.querySelector("rect")!.getAttribute("stroke-dasharray")).toBe("3 2");
    expect(cells[1]!.findAll((el) => el.classList.contains("fv-matrix-missing-hatch"))).toHaveLength(1);
    cells[1]!.dispatchEvent({ type: "click" });
    const missReadout = mh.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" ");
    expect(missReadout).toMatch(/缺失|Missing/);
    missInst.dispose();

    // 3. Narrow equation wraps cleanly preserving operator order, and 11-row / wide matrix uses local scroll
    const { host: eqHost } = createSvgMockDom(342);
    const eqInst = await matrixTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        A: Array.from({ length: 11 }, (_, i) => [i, i + 1]),
        B: [[1, 0], [0, 1]],
        op: "*",
      },
    }, makeIo()));
    eqInst.mount(eqHost);
    const eh = eqHost as unknown as MockElement;
    const ops = eh.findAll((el) => el.classList.contains("fv-matrix-operator")).map((e) => e.textContent);
    expect(ops).toEqual(["×", "="]);
    eqInst.dispose();
  });

  it("S8.1b: moves M(t) to readout bar, distinguishes î/ĵ with 4-quadrant avoidance & zero-vector readout, and supports single-step", async () => {
    const mountTransform = async (matrix: Mat2, initialT = 1) => {
      const { host } = createSvgMockDom();
      const io = makeIo();
      const inst = await matrixTemplateFactory.loadContext!(makeCtx({
        directive: "transform",
        parsedYaml: { matrix, initialT },
      }, io));
      inst.mount(host);
      return { host: host as unknown as MockElement, inst };
    };

    // 1. No corner overlay in SVG; M appears in readout bar; single-step advances t by 0.1
    const shear = await mountTransform([[1.2, 0.8], [0, 1]], 0.5);
    expect(shear.host.findAll((el) => el.classList.contains("fv-transform-hud-overlay"))).toHaveLength(0);
    const labelsBefore = shear.host.findAll((el) => el.classList.contains("fastviz-readout-label")).map((e) => e.textContent);
    expect(labelsBefore[4]).toBe("M(0.50)");
    const stepBtn = shear.host.findAll((el) => el.getAttribute("data-transform-action") === "step")[0]!;
    stepBtn.dispatchEvent({ type: "click" });
    const labelsAfter = shear.host.findAll((el) => el.classList.contains("fastviz-readout-label")).map((e) => e.textContent);
    expect(labelsAfter[4]).toBe("M(0.60)");
    // Distinct line style for j vs i
    const jLine = shear.host.findAll((el) => el.classList.contains("fv-transform-basis-vector") && el.getAttribute("data-basis") === "j")[0]!;
    expect(jLine.getAttribute("stroke-dasharray")).toBe("7 3");
    shear.inst.dispose();

    // 2. Rank-1 coincident basis vectors [[1, 1], [1, 1]] place non-overlapping î & ĵ labels
    const rank1 = await mountTransform([[1, 1], [1, 1]], 1);
    const iLbl = rank1.host.findAll((el) => el.classList.contains("fv-transform-basis-label") && el.getAttribute("data-basis") === "i")[0]!;
    const jLbl = rank1.host.findAll((el) => el.classList.contains("fv-transform-basis-label") && el.getAttribute("data-basis") === "j")[0]!;
    expect(iLbl.getAttribute("opacity")).toBe("1");
    expect(jLbl.getAttribute("opacity")).toBe("1");
    const dy = Math.abs(Number(iLbl.getAttribute("y")) - Number(jLbl.getAttribute("y")));
    const dx = Math.abs(Number(iLbl.getAttribute("x")) - Number(jLbl.getAttribute("x")));
    expect(dx + dy).toBeGreaterThan(10);
    rank1.inst.dispose();

    // 3. Zero matrix [[0, 0], [0, 0]] hides degenerate arrows and reports both basis vectors in readout
    const zero = await mountTransform([[0, 0], [0, 0]], 1);
    const iLineZero = zero.host.findAll((el) => el.classList.contains("fv-transform-basis-vector") && el.getAttribute("data-basis") === "i")[0]!;
    expect(iLineZero.getAttribute("opacity")).toBe("0");
    const zeroReadout = zero.host.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" ");
    expect(zeroReadout).toContain("î=(0, 0)");
    expect(zeroReadout).toContain("ĵ=(0, 0)");
    zero.inst.dispose();

    // 4. 90° rotation [[0, -1], [1, 0]] draws ZERO real eigenvector arrows
    const rot90 = await mountTransform([[0, -1], [1, 0]], 1);
    expect(rot90.host.findAll((el) => el.classList.contains("fv-transform-eigenvector"))).toHaveLength(0);
    const rotMatReadout = rot90.host.findAll((el) => el.classList.contains("fastviz-readout-value"))[4]?.textContent;
    expect(rotMatReadout).toBe("[[0, -1], [1, 0]]");
    rot90.inst.dispose();
  });
});
