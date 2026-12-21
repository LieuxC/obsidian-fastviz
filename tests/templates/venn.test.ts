import { describe, expect, it, vi } from "vitest";
import { FastVizError } from "../../src/core/errors";
import { setActiveLocale } from "../../src/core/i18n";
import type { TemplateIO, TemplateLoadContext } from "../../src/templates";
import {
  circleIntersectionArea,
  compileBoolExpr,
  computeVennLayout,
  generateVennPresets,
  hitTestBitmask,
  parseVennSource,
  prepareVennSaveCandidate,
  solveEulerLayout,
  validateVennCandidate,
  vennTemplateFactory,
} from "../../src/templates/venn";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

function createTestIo(overrides?: Partial<TemplateIO>) {
  const env = createMockServices();
  const io: TemplateIO = {
    readText: vi.fn(async () => ""),
    services: env.services,
    ...overrides,
  };
  return { ...env, io };
}

function makeCtx(
  parsedYaml: Record<string, unknown> | null,
  opts?: { rawSource?: string; bodySource?: string; directive?: string | null; io?: TemplateIO },
): TemplateLoadContext {
  const io = opts?.io ?? createTestIo().io;
  const raw = opts?.rawSource ?? "";
  return {
    rawSource: raw,
    bodySource: opts?.bodySource ?? raw,
    directive: opts?.directive ?? null,
    parsedYaml,
    io,
  };
}

/**
 * Extend the shared MockDocument with `createElementNS` and `getBoundingClientRect`
 * so SVG rendering & pointer hit-testing work identically to browser DOM.
 */
function createSvgMockDom() {
  const { doc, host } = createMockDom();
  const docAny = doc as unknown as {
    createElement(tagName: string): MockElement;
    createElementNS(ns: string, tagName: string): MockElement;
  };
  const baseCreate = docAny.createElement.bind(docAny);
  const enhance = (el: MockElement): MockElement => {
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      origSetAttr(name, value);
      if (name === "class") el.className = value;
    };
    const ext = el as unknown as Record<string, unknown>;
    ext.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 640,
      height: 380,
      right: 640,
      bottom: 380,
    });
    return el;
  };
  docAny.createElement = (tag: string) => enhance(baseCreate(tag));
  docAny.createElementNS = (_ns: string, tag: string) => enhance(baseCreate(tag));
  return { doc, host };
}

describe("fv-venn parser (L1 & L2 syntax)", () => {
  it("computes exact disjoint atomic partitions for L1 element lists with deduplication", () => {
    const spec = parseVennSource(makeCtx({
      Frontend: ["TS", "React", "CSS", "Vite", "TS"],
      Backend: ["TS", "Rust", "SQL", "Docker"],
      Systems: ["Rust", "C++", "Linux", "Docker"],
    }));

    expect(spec.layout).toBe("venn");
    expect(spec.hasElements).toBe(true);
    expect(spec.hasNumericData).toBe(true);
    expect(spec.sets.map((s) => s.id)).toEqual(["Frontend", "Backend", "Systems"]);
    expect(spec.sets.map((s) => s.size)).toEqual([4, 4, 4]);

    // 8 atomic regions (0..7)
    expect(spec.regions).toHaveLength(8);
    expect(spec.regions[0b001]!.elements).toEqual(["React", "CSS", "Vite"]);
    expect(spec.regions[0b010]!.elements).toEqual(["SQL"]);
    expect(spec.regions[0b011]!.elements).toEqual(["TS"]);
    expect(spec.regions[0b100]!.elements).toEqual(["C++", "Linux"]);
    expect(spec.regions[0b101]!.elements).toEqual([]);
    expect(spec.regions[0b110]!.elements).toEqual(["Rust", "Docker"]);
    expect(spec.regions[0b111]!.elements).toEqual([]);
    expect(spec.totalCount).toBe(9);
  });

  it("supports L1 comma-separated strings, plain text fallback, and numeric intersections", () => {
    const csvSpec = parseVennSource(makeCtx({
      A: "1, 2, 3, 4",
      B: "3, 4, 5, 6",
    }));
    expect(csvSpec.regions[0b01]!.elements).toEqual(["1", "2"]);
    expect(csvSpec.regions[0b10]!.elements).toEqual(["5", "6"]);
    expect(csvSpec.regions[0b11]!.elements).toEqual(["3", "4"]);

    const textFallback = parseVennSource(makeCtx(null, {
      bodySource: "A: [x, y, z]\nB: [y, z, w]\n",
    }));
    expect(textFallback.regions[0b01]!.elements).toEqual(["x"]);
    expect(textFallback.regions[0b11]!.elements).toEqual(["y", "z"]);
    expect(textFallback.regions[0b10]!.elements).toEqual(["w"]);

    const numSpec = parseVennSource(makeCtx({
      A: 30,
      B: 25,
      "A & B": 10,
    }));
    expect(numSpec.hasElements).toBe(false);
    expect(numSpec.hasNumericData).toBe(true);
    expect(numSpec.regions[0b01]!.size).toBe(20);
    expect(numSpec.regions[0b10]!.size).toBe(15);
    expect(numSpec.regions[0b11]!.size).toBe(10);
    expect(numSpec.totalCount).toBe(45);
  });

  it("parses full L2 YAML with universe, inclusive intersections, SQL JOIN presets, and highlight", () => {
    const spec = parseVennSource(makeCtx({
      title: "SQL 连接关系",
      layout: "venn",
      universe: { label: "U (全体记录)", size: 200 },
      sets: [
        { id: "A", label: "Orders (A)", size: 120 },
        { id: "B", label: "Customers (B)", size: 90 },
      ],
      intersections: {
        "A & B": { size: 45, label: "匹配记录" },
      },
      highlight: "A - B",
      presets: "sql-join",
    }));

    expect(spec.title).toBe("SQL 连接关系");
    expect(spec.universe?.label).toBe("U (全体记录)");
    expect(spec.regions[0b01]!.size).toBe(75);
    expect(spec.regions[0b10]!.size).toBe(45);
    expect(spec.regions[0b11]!.size).toBe(45);
    expect(spec.regions[0b11]!.label).toBe("匹配记录");
    expect(spec.regions[0b00]!.size).toBe(35); // 200 - (75 + 45 + 45)
    expect(spec.totalCount).toBe(200);
    expect(spec.initialHighlightExpr).toBe("A - B");
    expect(spec.initialHighlightMask).toBe(1 << 0b01);
    expect(spec.presets.map((p) => p.label)).toEqual([
      "INNER JOIN",
      "LEFT JOIN",
      "LEFT ANTI JOIN",
      "RIGHT JOIN",
      "RIGHT ANTI JOIN",
      "FULL OUTER JOIN",
      "FULL EXCLUDING",
    ]);
  });

  it("supports @euler directive, 3-set inclusion-exclusion, and enforces CONFIG_LIMIT / CONFIG_UNKNOWN_KEY", () => {
    const eulerSpec = parseVennSource(makeCtx({
      sets: { A: 50, B: 40, C: 30 },
      intersections: { AB: 15, BC: 10, AC: 8, ABC: 4 },
    }, { directive: "euler" }));

    expect(eulerSpec.layout).toBe("euler");
    expect(eulerSpec.regions[0b111]!.size).toBe(4);
    expect(eulerSpec.regions[0b011]!.size).toBe(11);
    expect(eulerSpec.regions[0b110]!.size).toBe(6);
    expect(eulerSpec.regions[0b101]!.size).toBe(4);
    expect(eulerSpec.regions[0b001]!.size).toBe(31);
    expect(eulerSpec.regions[0b010]!.size).toBe(19);
    expect(eulerSpec.regions[0b100]!.size).toBe(16);

    expect(() => parseVennSource(makeCtx({ A: [1, 2] }))).toThrowError(FastVizError);
    try {
      parseVennSource(makeCtx({ A: [1], B: [2], C: [3], D: [4], E: [5] }));
    } catch (e) {
      expect(e).toBeInstanceOf(FastVizError);
      expect((e as FastVizError).code).toBe("CONFIG_LIMIT");
    }

    try {
      parseVennSource(makeCtx({
        layout: "euler",
        sets: [{ id: "A", size: 10 }, { id: "B", size: 10 }, { id: "C", size: 10 }, { id: "D", size: 10 }],
      }));
    } catch (e) {
      expect((e as FastVizError).code).toBe("CONFIG_LIMIT");
    }

    try {
      parseVennSource(makeCtx({
        sets: [{ id: "A" }, { id: "B" }],
        bogusKey: true,
      }));
    } catch (e) {
      expect((e as FastVizError).code).toBe("CONFIG_UNKNOWN_KEY");
    }
  });
});

describe("fv-venn boolExpr set algebra parser", () => {
  const sets2 = [{ index: 0, id: "A" }, { index: 1, id: "B" }];
  const sets3 = [{ index: 0, id: "A" }, { index: 1, id: "B" }, { index: 2, id: "C" }];
  const sets4 = [
    { index: 0, id: "Alpha" },
    { index: 1, id: "Beta" },
    { index: 2, id: "Gamma" },
    { index: 3, id: "Delta" },
  ];

  it("enforces operator precedence, Unicode operators, postfix prime, and De Morgan laws", () => {
    // 2-set De Morgan
    expect(compileBoolExpr("!(A | B)", sets2).regionBitmask).toBe(compileBoolExpr("!A & !B", sets2).regionBitmask);
    expect(compileBoolExpr("¬(A ∩ B)", sets2).regionBitmask).toBe(compileBoolExpr("A' ∪ B'", sets2).regionBitmask);
    expect(compileBoolExpr("A ^ B", sets2).regionBitmask).toBe(compileBoolExpr("(A | B) - (A & B)", sets2).regionBitmask);
    expect(compileBoolExpr("A ⊕ B", sets2).regionBitmask).toBe(compileBoolExpr("(A \\ B) | (B \\ A)", sets2).regionBitmask);

    // 3-set precedence: & binds tighter than | and -
    expect(compileBoolExpr("A & B | C", sets3).regionBitmask).toBe(compileBoolExpr("(A & B) | C", sets3).regionBitmask);
    expect(compileBoolExpr("A & B - C", sets3).regionBitmask).toBe(compileBoolExpr("(A & B) & !C", sets3).regionBitmask);
    expect(compileBoolExpr("!(A | B | C)", sets3).regionBitmask).toBe(compileBoolExpr("~A & ~B & ~C", sets3).regionBitmask);

    // 4-set aliases (A/B/C/D) and full 16-bit complement
    expect(compileBoolExpr("A & B & C & D", sets4).regionBitmask).toBe(1 << 0b1111);
    expect(compileBoolExpr("!(Alpha | Beta | Gamma | Delta)", sets4).regionBitmask).toBe(1 << 0b0000);
    expect(compileBoolExpr("U", sets4).regionBitmask).toBe(0xffff);
    expect(compileBoolExpr("∅", sets4).regionBitmask).toBe(0);
  });

  it("generates exact SQL JOIN bitmasks for 2 sets", () => {
    const presets = generateVennPresets("sql-join", sets2);
    const byLabel = new Map(presets.map((p) => [p.label, p.regionBitmask]));

    // Bits: m=0 (none), m=1 (A only), m=2 (B only), m=3 (A&B)
    expect(byLabel.get("INNER JOIN")).toBe(0b1000);
    expect(byLabel.get("LEFT JOIN")).toBe(0b1010);
    expect(byLabel.get("LEFT ANTI JOIN")).toBe(0b0010);
    expect(byLabel.get("RIGHT JOIN")).toBe(0b1100);
    expect(byLabel.get("RIGHT ANTI JOIN")).toBe(0b0100);
    expect(byLabel.get("FULL OUTER JOIN")).toBe(0b1110);
    expect(byLabel.get("FULL EXCLUDING")).toBe(0b0110);
  });

  it("throws structured FastVizError on syntax or unknown set symbol errors", () => {
    expect(() => compileBoolExpr("A & ", sets2)).toThrowError(FastVizError);
    expect(() => compileBoolExpr("(A | B", sets2)).toThrowError(FastVizError);
    try {
      compileBoolExpr("A & Z", sets2);
    } catch (e) {
      expect(e).toBeInstanceOf(FastVizError);
      expect((e as FastVizError).code).toBe("EXPR_UNKNOWN_SYMBOL");
    }
  });
});

describe("fv-venn 4-ellipse 16-region symmetric geometry", () => {
  it("contains all 16 atomic regions (0..15) with positive area and distinct, accurate interior centroids", () => {
    const spec = parseVennSource(makeCtx({
      sets: [
        { id: "A", size: 80 },
        { id: "B", size: 80 },
        { id: "C", size: 80 },
        { id: "D", size: 80 },
      ],
    }));

    const layout = computeVennLayout(spec, 640, 420);
    expect(layout.shapes).toHaveLength(4);
    expect(layout.shapes.every((s) => s.kind === "ellipse")).toBe(true);
    expect(layout.regions).toHaveLength(16);

    // Every single bitmask 0..15 must exist with strictly positive area & clearance
    for (let m = 0; m < 16; m += 1) {
      const reg = layout.regions[m]!;
      expect(reg.exists, `region mask ${m} (0b${m.toString(2).padStart(4, "0")}) should exist`).toBe(true);
      expect(reg.areaWeight).toBeGreaterThan(0);
      expect(reg.clearance).toBeGreaterThan(10);
      if (m > 0) {
        // Centroid must analytically hit-test back to exact bitmask m!
        expect(hitTestBitmask(layout.shapes, reg.cx, reg.cy)).toBe(m);
      }
    }

    // All 15 interior centroids must be well-separated (no overlapping labels)
    for (let i = 1; i < 16; i += 1) {
      for (let j = i + 1; j < 16; j += 1) {
        const a = layout.regions[i]!;
        const b = layout.regions[j]!;
        const dist = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        expect(dist, `centroids for regions ${i} and ${j} should be separated`).toBeGreaterThan(22);
      }
    }
  });
});

describe("fv-venn area-proportional Euler solver", () => {
  const box = { x: 40, y: 40, width: 560, height: 300 };

  it("achieves < 0.1% area error for 2-circle partial overlap", () => {
    const out = solveEulerLayout({
      setSizes: [100, 64],
      pairwise: [
        [100, 25],
        [25, 64],
      ],
      box,
    });

    expect(out.circles).toHaveLength(2);
    expect(out.maxRelativeError).toBeLessThan(1e-3);

    const [c0, c1] = out.circles;
    const area0 = Math.PI * c0!.r * c0!.r;
    const area1 = Math.PI * c1!.r * c1!.r;
    const dist = Math.hypot(c1!.cx - c0!.cx, c1!.cy - c0!.cy);
    const lens = circleIntersectionArea(c0!.r, c1!.r, dist);

    expect(area1 / area0).toBeCloseTo(64 / 100, 3);
    expect(lens / area0).toBeCloseTo(25 / 100, 3);
  });

  it("places a strict subset cleanly inside the superset circle", () => {
    const spec = parseVennSource(makeCtx({
      layout: "euler",
      sets: [
        { id: "All", size: 100 },
        { id: "Sub", size: 36 },
      ],
      intersections: { "All & Sub": 36 },
    }));
    const layout = computeVennLayout(spec, 640, 380);
    expect(layout.eulerMaxError).toBeLessThan(1e-3);
    const c0 = layout.shapes[0]!;
    const c1 = layout.shapes[1]!;
    expect(c0.kind).toBe("circle");
    expect(c1.kind).toBe("circle");
    if (c0.kind === "circle" && c1.kind === "circle") {
      const dist = Math.hypot(c1.cx - c0.cx, c1.cy - c0.cy);
      expect(dist + c1.r).toBeLessThan(c0.r);
      expect(dist).toBeGreaterThan(0);
    }
    // B \ A (mask 0b10) should not exist; A \ B (0b01) and A ∩ B (0b11) must exist
    expect(layout.regions[0b10]!.exists).toBe(false);
    expect(layout.regions[0b01]!.exists).toBe(true);
    expect(layout.regions[0b11]!.exists).toBe(true);
  });

  it("separates completely disjoint sets with zero overlap", () => {
    const spec = parseVennSource(makeCtx({
      layout: "euler",
      sets: [
        { id: "Left", size: 50 },
        { id: "Right", size: 50 },
      ],
      intersections: { "Left & Right": 0 },
    }));
    const layout = computeVennLayout(spec, 640, 380);
    expect(layout.eulerMaxError).toBeLessThan(1e-6);
    const c0 = layout.shapes[0]!;
    const c1 = layout.shapes[1]!;
    if (c0.kind === "circle" && c1.kind === "circle") {
      const dist = Math.hypot(c1.cx - c0.cx, c1.cy - c0.cy);
      expect(dist).toBeGreaterThan(c0.r + c1.r);
    }
    expect(layout.regions[0b11]!.exists).toBe(false);
    expect(layout.regions[0b01]!.exists).toBe(true);
    expect(layout.regions[0b10]!.exists).toBe(true);
  });

  it("converges within < 1% relative pairwise error for 3-circle Euler diagrams", () => {
    const out = solveEulerLayout({
      setSizes: [100, 80, 60],
      pairwise: [
        [100, 30, 20],
        [30, 80, 18],
        [20, 18, 60],
      ],
      box,
    });
    expect(out.circles).toHaveLength(3);
    expect(out.maxRelativeError).toBeLessThan(0.01);
  });
});

describe("fv-venn DOM view, presets, hit-testing, and lifecycle", () => {
  it("mounts standalone SVG, reacts to preset clicks, pointer hit-tests, expression input, snapshot/restore, and disposes cleanly", async () => {
    setActiveLocale("zh");
    const { host } = createSvgMockDom();
    const { io, diagnostics, pushTheme, updateSettings } = createTestIo();

    const instance = await vennTemplateFactory.loadContext!(makeCtx({
      title: "SQL JOIN 演示",
      universe: { label: "U", size: 200 },
      sets: [
        { id: "A", label: "Orders", size: 120 },
        { id: "B", label: "Customers", size: 90 },
      ],
      intersections: { "A & B": 45 },
      presets: "sql-join",
    }, { io }));

    instance.mount(host);
    const root = host as unknown as MockElement;

    const svgList = root.findAll((el) => el.tagName === "svg" && el.classList.contains("fastviz-venn-svg"));
    expect(svgList).toHaveLength(1);
    const svg = svgList[0]!;

    // Verify defs clipPath + subtraction masks exist
    expect(svg.findAll((el) => el.tagName === "clippath")).toHaveLength(2);
    expect(svg.findAll((el) => el.tagName === "mask")).toHaveLength(3);

    // Click LEFT ANTI JOIN preset chip -> should highlight only atomic region m=1 (75 rows)
    const antiBtn = root.findAll((el) => el.tagName === "button" && el.textContent === "LEFT ANTI JOIN")[0];
    expect(antiBtn).toBeDefined();
    antiBtn!.dispatchEvent({ type: "click" });

    const highlighted = svg.findAll((el) => el.classList.contains("fastviz-venn-highlight-region"));
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]!.getAttribute("data-region-mask")).toBe("1");

    const readoutValues = root.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent);
    expect(readoutValues.some((v) => v.includes("LEFT ANTI JOIN"))).toBe(true);
    expect(readoutValues.some((v) => v.includes("75"))).toBe(true);

    // Snapshot & restore round-trip
    const snap = instance.snapshot?.();
    expect(snap).toMatchObject({ activeExpr: "A - B", activeMask: 0b0010 });

    // Hover over the center intersection (m = 3, count = 45)
    const spec = parseVennSource(makeCtx({
      universe: { label: "U", size: 200 },
      sets: [{ id: "A", size: 120 }, { id: "B", size: 90 }],
      intersections: { "A & B": 45 },
    }));
    const layout = computeVennLayout(spec, 640, 380);
    const interPt = layout.regions[0b11]!;
    svg.dispatchEvent({ type: "pointermove", clientX: interPt.cx, clientY: interPt.cy } as unknown as Event);

    const hoverReadouts = root.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent);
    expect(hoverReadouts.some((v) => v.includes("A ∩ B"))).toBe(true);
    expect(hoverReadouts.some((v) => v.includes("45"))).toBe(true);

    // Pointer leave restores preset selection readout
    svg.dispatchEvent({ type: "pointerleave" });
    const afterLeave = root.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent);
    expect(afterLeave.some((v) => v.includes("LEFT ANTI JOIN"))).toBe(true);

    // Click intersection region to pin it
    svg.dispatchEvent({ type: "click", clientX: interPt.cx, clientY: interPt.cy } as unknown as Event);
    const pinnedHighlights = svg.findAll((el) => el.classList.contains("fastviz-venn-highlight-region"));
    expect(pinnedHighlights).toHaveLength(1);
    expect(pinnedHighlights[0]!.getAttribute("data-region-mask")).toBe("3");

    // Enter custom complement expression !(A | B)
    const exprInput = root.findAll((el) => el.classList.contains("fastviz-venn-expr-input"))[0]!;
    exprInput.value = "!(A | B)";
    exprInput.dispatchEvent({ type: "keydown", key: "Enter", preventDefault: vi.fn() });
    const compHighlights = svg.findAll((el) => el.classList.contains("fastviz-venn-highlight-region"));
    expect(compHighlights).toHaveLength(1);
    expect(compHighlights[0]!.getAttribute("data-region-mask")).toBe("0");

    // Live theme & defaultPlotStyle settings changes should re-render without listener leaks
    const listenersBefore = diagnostics.snapshot().listeners;
    pushTheme({
      mode: "dark",
      textColor: "#f8fafc",
      mutedColor: "#94a3b8",
      gridColor: "#334155",
      accentColor: "#38bdf8",
      backgroundColor: "#0f172a",
      fontFamily: "Inter, sans-serif",
    });
    updateSettings({ defaultPlotStyle: "sunset" });
    expect(diagnostics.snapshot().listeners).toBe(listenersBefore);

    // Restore snapshot & dispose cleanly
    instance.restore?.(snap);
    expect(instance.snapshot?.()).toMatchObject({ activeExpr: "A - B" });

    instance.dispose();
    expect(diagnostics.snapshot().listeners).toBe(0);
  });

  it("supports exclusive region overrides, custom presets, 2/3-circle symmetric Venn centroids, and save callback", async () => {
    const spec2 = parseVennSource(makeCtx({
      sets: [{ id: "X", size: 50 }, { id: "Y", size: 50 }],
      regions: {
        "X & Y": { size: 12, exclusive: true, label: "Shared" },
        "X - Y": { size: 38, label: "Only X" },
      },
      presets: [{ label: "Only X", expr: "X - Y" }],
    }));
    expect(spec2.regions[0b11]!.size).toBe(12);
    expect(spec2.regions[0b11]!.label).toBe("Shared");
    expect(spec2.regions[0b01]!.size).toBe(38);
    expect(spec2.presets).toEqual([{ label: "Only X", expr: "X - Y", regionBitmask: 0b0010 }]);

    const layout2 = computeVennLayout(spec2, 640, 380);
    for (let m = 1; m < 4; m += 1) {
      expect(layout2.regions[m]!.exists).toBe(true);
      expect(hitTestBitmask(layout2.shapes, layout2.regions[m]!.cx, layout2.regions[m]!.cy)).toBe(m);
    }

    const spec3 = parseVennSource(makeCtx({
      A: ["a", "ab", "ac", "abc"],
      B: ["b", "ab", "bc", "abc"],
      C: ["c", "ac", "bc", "abc"],
    }));
    const layout3 = computeVennLayout(spec3, 640, 380);
    for (let m = 1; m < 8; m += 1) {
      expect(layout3.regions[m]!.exists).toBe(true);
      expect(hitTestBitmask(layout3.shapes, layout3.regions[m]!.cx, layout3.regions[m]!.cy)).toBe(m);
    }

    const onSaveSource = vi.fn<(newBody: string) => Promise<boolean>>(async () => true);
    const { host } = createSvgMockDom();
    const { io } = createTestIo({ onSaveSource });
    const inst = await vennTemplateFactory.loadContext!(makeCtx({
      A: ["a", "b"],
      B: ["b", "c"],
      highlight: "A & B",
    }, {
      rawSource: "A: [a, b]\nB: [b, c]\nhighlight: \"A & B\"",
      io,
    }));
    inst.mount(host);
    const root = host as unknown as MockElement;
    const saveBtn = root.findAll((el) => el.tagName === "button" && el.getAttribute("aria-label")?.includes("写回") === true)[0];
    expect(saveBtn).toBeDefined();
    saveBtn!.dispatchEvent({ type: "click" });
    expect(onSaveSource).toHaveBeenCalledTimes(1);
    const saved = onSaveSource.mock.calls[0]?.[0] ?? "";
    expect(saved).toContain("style: fresh");
    expect(saved).toContain("highlight: \"A & B\"");
    inst.dispose();
  });

  it("mounts with SvgViewportController auto-fit viewBox and keeps hit-testing accurate after zoom and pan", async () => {
    setActiveLocale("en");
    const { host } = createSvgMockDom();
    const { io, flushRaf } = createTestIo();

    const inst = await vennTemplateFactory.loadContext!(makeCtx({
      universe: { label: "U", size: 200 },
      sets: [
        { id: "A", size: 120 },
        { id: "B", size: 90 },
      ],
      intersections: { "A & B": 45 },
    }, { io }));

    inst.mount(host);
    const root = host as unknown as MockElement;
    const stage = root.querySelector(".fastviz-template-stage")!;
    const staticLayer = root.querySelector(".fastviz-static")!;
    const initialSvg = staticLayer.querySelector("svg")!;

    // Auto-fit viewBox includes safety padding around 640x380 -> -8 -8 656 396
    expect(initialSvg.getAttribute("viewBox")).toBe("-8 -8 656 396");
    expect(stage.style.getPropertyValue("--fv-stage-height")).toMatch(/^\d+px$/);

    // Zoom in via HUD '+' button and drag-pan the viewport
    const zoomInBtn = root.querySelector(".fv-viewport-zoom-in")!;
    zoomInBtn.dispatchEvent({ type: "click" });
    flushRaf();
    const zoomedBox = initialSvg.getAttribute("viewBox")!;
    expect(zoomedBox).not.toBe("-8 -8 656 396");

    stage.dispatchEvent({ type: "pointerdown", pointerType: "mouse", button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    stage.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 160, clientY: 130 });
    stage.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 160, clientY: 130 });
    flushRaf();
    const pannedBox = initialSvg.getAttribute("viewBox")!;
    expect(pannedBox).not.toBe(zoomedBox);

    // Compute exact client coordinate that projects to the intersection centroid under the zoomed+panned viewBox
    const [vx, vy, vw, vh] = pannedBox.split(" ").map(Number) as [number, number, number, number];
    const spec = parseVennSource(makeCtx({
      universe: { label: "U", size: 200 },
      sets: [{ id: "A", size: 120 }, { id: "B", size: 90 }],
      intersections: { "A & B": 45 },
    }));
    const layout = computeVennLayout(spec, 640, 380);
    const interPt = layout.regions[0b11]!;
    const rect = initialSvg.getBoundingClientRect();
    const scale = Math.min(rect.width / vw, rect.height / vh);
    const offsetX = rect.left + (rect.width - vw * scale) * 0.5;
    const offsetY = rect.top + (rect.height - vh * scale) * 0.5;
    const clientX = offsetX + (interPt.cx - vx) * scale;
    const clientY = offsetY + (interPt.cy - vy) * scale;

    // Hover & click at the projected client point -> must hit exact region m=3 (A ∩ B) without recreating <svg>
    initialSvg.dispatchEvent({ type: "pointermove", clientX, clientY } as unknown as Event);
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    const highlighted = initialSvg.findAll((el) => el.classList.contains("fastviz-venn-highlight-region"));
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]!.getAttribute("data-region-mask")).toBe("3");

    inst.dispose();
  });
});

describe("S1.3c protected Venn save candidate preparation and validation", () => {
  it("updates simple highlight expression in-place while preserving inline comment, sets, counts, title, and layout", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const raw = [
      "@euler",
      "title: My Euler",
      "sets:",
      "  - {id: A, size: 100}",
      "  - {id: B, size: 80}",
      "intersections:",
      "  \"A & B\": 30",
      "highlight: \"A & B\"  # keep this comment",
    ].join("\n");

    const prep = prepareVennSaveCandidate(raw, { highlight: "A - B" });
    expect(prep.mode).toBe("in-place");
    expect(prep.candidateBody).toContain("highlight: \"A - B\"  # keep this comment");
    expect(prep.candidateBody).toContain("title: My Euler");
    expect(prep.candidateBody).toContain("\"A & B\": 30");

    const check = validateVennCandidate(raw, prep.candidateBody, parseYaml, undefined, { highlight: "A - B" });
    expect(check.ok).toBe(true);
    expect(check.issues).toEqual([]);
  });

  it("handles multiline block scalar highlight without eating or orphaning lines and flags needs-manual with copyable candidate", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const raw = [
      "title: Multiline Highlight",
      "sets:",
      "  - {id: A, size: 50}",
      "  - {id: B, size: 40}",
      "highlight: |",
      "  A & B",
      "intersections:",
      "  \"A & B\": 10",
    ].join("\n");

    const prep = prepareVennSaveCandidate(raw, { highlight: "A | B" });
    expect(prep.mode).toBe("needs-manual");
    expect(prep.reason).toBeTruthy();
    // Candidate must not leave orphaned "  A & B" line behind and must re-parse cleanly
    expect(prep.candidateBody).not.toContain("\n  A & B");
    expect(prep.candidateBody).toContain("highlight: \"A | B\"");
    expect(prep.candidateBody).toContain("intersections:\n  \"A & B\": 10");

    const check = validateVennCandidate(raw, prep.candidateBody, parseYaml, "venn", { highlight: "A | B" });
    expect(check.ok).toBe(true);
  });

  it("rejects invalid highlight expressions and unauthorized structural edits", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const raw = [
      "title: Strict Venn",
      "sets:",
      "  - {id: A, size: 50}",
      "  - {id: B, size: 40}",
      "intersections:",
      "  \"A & B\": 10",
    ].join("\n");

    // Invalid boolean expression (undeclared set Z)
    const badExprPrep = prepareVennSaveCandidate(raw, { highlight: "A & Z" });
    const badExprCheck = validateVennCandidate(raw, badExprPrep.candidateBody, parseYaml, "venn", { highlight: "A & Z" });
    expect(badExprCheck.ok).toBe(false);
    expect(badExprCheck.issues[0]?.path).toBe("highlight");

    // Unauthorized title/size modification in candidate
    const tampered = raw.replace("title: Strict Venn", "title: Tampered").replace("size: 50", "size: 999");
    const tamperedCheck = validateVennCandidate(raw, tampered, parseYaml, "venn", {});
    expect(tamperedCheck.ok).toBe(false);
    expect(tamperedCheck.issues.some((i) => i.path === "title")).toBe(true);
    expect(tamperedCheck.issues.some((i) => i.path === "sets[0].size")).toBe(true);
  });
});

describe("S3.5a Euler atomic-region area error", () => {
  it("computes exact exclusive counts and detects non-zero rendered triple overlap when A&B&C = 0 vs 20", () => {
    const zeroSpec = parseVennSource(makeCtx({
      sets: [
        { id: "A", size: 100 },
        { id: "B", size: 100 },
        { id: "C", size: 100 },
      ],
      intersections: {
        "A & B": 40,
        "B & C": 40,
        "A & C": 40,
        "A & B & C": 0,
      },
    }, { directive: "euler" }));

    // Exclusive counts for ABC=0: singles=20, pairs=40, triple=0, union=180
    expect(zeroSpec.regions[0b001]?.size).toBe(20);
    expect(zeroSpec.regions[0b010]?.size).toBe(20);
    expect(zeroSpec.regions[0b100]?.size).toBe(20);
    expect(zeroSpec.regions[0b011]?.size).toBe(40);
    expect(zeroSpec.regions[0b110]?.size).toBe(40);
    expect(zeroSpec.regions[0b101]?.size).toBe(40);
    expect(zeroSpec.regions[0b111]?.size).toBe(0);

    const zeroLayout = computeVennLayout(zeroSpec, 600, 380);
    expect(zeroLayout.eulerAtomicError).not.toBeNull();
    expect(zeroLayout.eulerAtomicError!.unionCount).toBe(180);
    expect(zeroLayout.eulerAtomicError!.status).toBe("approximate");
    expect(zeroLayout.eulerAtomicError!.falsePositiveMasks).toContain(7);
    expect(zeroLayout.eulerAtomicError!.maxAbsShareError).toBeGreaterThan(0.02);
    expect(zeroLayout.eulerMaxError).toBeGreaterThan(0.02);
    // Pairwise solver error stays separately named and small
    expect(zeroLayout.eulerPairwiseError).toBeLessThan(0.01);

    const twentySpec = parseVennSource(makeCtx({
      sets: [
        { id: "A", size: 100 },
        { id: "B", size: 100 },
        { id: "C", size: 100 },
      ],
      intersections: {
        "A & B": 40,
        "B & C": 40,
        "A & C": 40,
        "A & B & C": 20,
      },
    }, { directive: "euler" }));

    // Exclusive counts for ABC=20: singles=40, pairs=20, triple=20, union=200
    expect(twentySpec.regions[0b001]?.size).toBe(40);
    expect(twentySpec.regions[0b010]?.size).toBe(40);
    expect(twentySpec.regions[0b100]?.size).toBe(40);
    expect(twentySpec.regions[0b011]?.size).toBe(20);
    expect(twentySpec.regions[0b110]?.size).toBe(20);
    expect(twentySpec.regions[0b101]?.size).toBe(20);
    expect(twentySpec.regions[0b111]?.size).toBe(20);

    const twentyLayout = computeVennLayout(twentySpec, 600, 380);
    expect(twentyLayout.eulerAtomicError!.unionCount).toBe(200);
    expect(twentyLayout.eulerAtomicError!.falsePositiveMasks).toEqual([]);
    // Same geometry cannot claim near-zero total error for both cases
    expect(Math.max(zeroLayout.eulerMaxError, twentyLayout.eulerMaxError)).toBeGreaterThan(0.02);
    expect(zeroLayout.eulerAtomicError!.maxAbsShareError).not.toBeCloseTo(
      twentyLayout.eulerAtomicError!.maxAbsShareError,
      2,
    );
  });

  it("handles empty sets (zero union) cleanly and confirms exact 2-set Euler layout stays exact", () => {
    const emptySpec = parseVennSource(makeCtx({
      sets: [
        { id: "A", size: 0 },
        { id: "B", size: 0 },
      ],
    }, { directive: "euler" }));
    const emptyLayout = computeVennLayout(emptySpec, 600, 380);
    expect(emptyLayout.eulerAtomicError?.status).toBe("empty-union");
    expect(emptyLayout.eulerAtomicError?.unionCount).toBe(0);
    expect(Number.isFinite(emptyLayout.eulerAtomicError!.maxAbsShareError)).toBe(true);

    const exactTwoSpec = parseVennSource(makeCtx({
      sets: [
        { id: "A", size: 100 },
        { id: "B", size: 64 },
      ],
      intersections: { "A & B": 25 },
    }, { directive: "euler" }));
    const exactTwoLayout = computeVennLayout(exactTwoSpec, 600, 380);
    expect(exactTwoLayout.eulerAtomicError?.status).toBe("exact");
    expect(exactTwoLayout.eulerAtomicError?.unionCount).toBe(139);
    expect(exactTwoLayout.eulerAtomicError?.maxAbsShareError).toBeLessThan(0.02);
  });

  it("S3.5b: labels 0 in visible center overlap, shows approximation subtitle + 7-region table, supports schematic toggle and zh/en", async () => {
    const mountEuler = async (tripleSize: number, locale: "zh" | "en" = "zh") => {
      setActiveLocale(locale);
      const { host } = createSvgMockDom();
      const { services } = createMockServices();
      const inst = await vennTemplateFactory.loadContext!(makeCtx({
        title: `Triple intersection = ${tripleSize}`,
        sets: [
          { id: "A", size: 100 },
          { id: "B", size: 100 },
          { id: "C", size: 100 },
        ],
        intersections: {
          "A & B": 40,
          "B & C": 40,
          "A & C": 40,
          "A & B & C": tripleSize,
        },
      }, {
        directive: "euler",
        io: { readText: async () => "", services },
      }));
      inst.mount(host);
      return { host: host as unknown as MockElement, inst };
    };

    try {
      const collectText = (el: MockElement | undefined): string =>
        el === undefined ? "" : [el.textContent, ...el.findAll(() => true).map((c) => c.textContent)].filter(Boolean).join(" ");

      // 1. Triple intersection = 0 in Chinese
      const zero = await mountEuler(0, "zh");
      const subtitleZero = zero.host.findAll((el) => el.classList.contains("fastviz-subtitle"))[0]?.textContent ?? "";
      expect(subtitleZero).toContain("面积近似，数值以标签为准");

      // Center overlap (mask 7) is visibly labeled "0" on SVG
      const centerLabelGroup = zero.host.findAll(
        (el) => el.classList.contains("fastviz-venn-region-label") && el.getAttribute("data-region-mask") === "7",
      )[0];
      expect(centerLabelGroup).toBeDefined();
      expect(collectText(centerLabelGroup)).toBe("0");

      // 7-region table lists all 7 disjoint masks 1..7 including 0
      const rows = zero.host.findAll((el) => el.classList.contains("fastviz-venn-table-row"));
      expect(rows).toHaveLength(7);
      const row7 = rows.find((r) => r.getAttribute("data-region-mask") === "7")!;
      expect(collectText(row7)).toContain("0");

      // Idle union readout = 180
      const idleReadout = zero.host.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" | ");
      expect(idleReadout).toContain("180");

      // Clicking row 7 pins A ∩ B ∩ C and updates readout
      row7.dispatchEvent({ type: "click" });
      expect(row7.classList.contains("is-selected")).toBe(true);
      const selectedReadout = zero.host.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" | ");
      expect(selectedReadout).toContain("A ∩ B ∩ C");

      // Switching to schematic layout drops area-proportional promise
      const modeBtn = zero.host.findAll((el) => el.classList.contains("fastviz-venn-mode-btn"))[0]!;
      modeBtn.dispatchEvent({ type: "click" });
      const schematicSubtitle = zero.host.findAll((el) => el.classList.contains("fastviz-subtitle"))[0]?.textContent ?? "";
      expect(schematicSubtitle).toContain("非面积比例");
      zero.inst.dispose();

      // 2. Triple intersection = 20 syncs table, union (200), and center label ("20")
      const twenty = await mountEuler(20, "zh");
      const center20 = twenty.host.findAll(
        (el) => el.classList.contains("fastviz-venn-region-label") && el.getAttribute("data-region-mask") === "7",
      )[0];
      expect(collectText(center20)).toBe("20");
      const twentyReadout = twenty.host.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" | ");
      expect(twentyReadout).toContain("200");
      const twentyRows = twenty.host.findAll((el) => el.classList.contains("fastviz-venn-table-row"));
      expect(twentyRows).toHaveLength(7);
      expect(collectText(twentyRows.find((r) => r.getAttribute("data-region-mask") === "7"))).toContain("20");
      twenty.inst.dispose();

      // 3. English locale check
      const zeroEn = await mountEuler(0, "en");
      const enSub = zeroEn.host.findAll((el) => el.classList.contains("fastviz-subtitle"))[0]?.textContent ?? "";
      expect(enSub).toContain("area approximate");
      zeroEn.inst.dispose();
    } finally {
      setActiveLocale("zh");
    }
  });

  it("S8.2: assigns distinct set outline patterns, syncs bidirectional selection, handles disjoint/contained/coincident/long-label sets without faking outside as intersection", async () => {
    const mountSpec = async (parsedYaml: Record<string, unknown>) => {
      const { host } = createSvgMockDom();
      const { services } = createMockServices();
      const inst = await vennTemplateFactory.loadContext!(makeCtx(parsedYaml, {
        directive: "euler",
        io: { readText: async () => "", services },
      }));
      inst.mount(host);
      return { host: host as unknown as MockElement, inst };
    };

    // 1. Disjoint sets: A & B = 0 has no geometry, selecting table row sets aria-pressed and table-only readout without faking geometry
    const disjoint = await mountSpec({
      sets: [
        { id: "A", label: "Very Long Category Name Alpha Beta Gamma", size: 50 },
        { id: "B", label: "Beta Set", size: 50 },
      ],
      intersections: { "A & B": 0 },
    });
    const outlines = disjoint.host.findAll((el) => el.classList.contains("fastviz-venn-outline"));
    expect(outlines[0]?.getAttribute("stroke-dasharray")).toBe("none");
    expect(outlines[1]?.getAttribute("stroke-dasharray")).toBe("7 3");
    const abRow = disjoint.host.findAll((el) => el.classList.contains("fastviz-venn-table-row") && el.getAttribute("data-region-mask") === "3")[0]!;
    abRow.dispatchEvent({ type: "click" });
    expect(abRow.getAttribute("aria-pressed")).toBe("true");
    const abReadout = disjoint.host.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" | ");
    expect(abReadout).toMatch(/仅表格计数|Table count only/);
    // Clicking outside universe/sets must NOT select an internal intersection
    const svg = disjoint.host.findAll((el) => el.classList.contains("fastviz-venn-svg"))[0]!;
    svg.dispatchEvent({ type: "click", clientX: 2, clientY: 2 });
    expect(abRow.getAttribute("aria-pressed")).toBe("false");
    disjoint.inst.dispose();

    // 2. Coincident sets (A = 100, B = 100, A & B = 100) & Contained sets (B subset A)
    const coincident = await mountSpec({
      sets: [{ id: "A", size: 100 }, { id: "B", size: 100 }],
      intersections: { "A & B": 100 },
    });
    const coinRows = coincident.host.findAll((el) => el.classList.contains("fastviz-venn-table-row"));
    expect(coinRows).toHaveLength(3);
    coincident.inst.dispose();

    const contained = await mountSpec({
      sets: [{ id: "A", size: 100 }, { id: "B", size: 25 }],
      intersections: { "A & B": 25 },
    });
    const contRows = contained.host.findAll((el) => el.classList.contains("fastviz-venn-table-row"));
    expect(contRows).toHaveLength(3);
    contained.inst.dispose();
  });
});
