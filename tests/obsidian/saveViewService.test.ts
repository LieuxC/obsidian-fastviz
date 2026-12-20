import { beforeEach, describe, expect, it, vi } from "vitest";
import { TFile, type App, type MarkdownSectionInformation } from "obsidian";

const mockNotices = vi.hoisted(() => [] as string[]);

vi.mock("obsidian", () => ({
  Notice: class {
    constructor(message: string) {
      mockNotices.push(message);
    }
  },
  TFile: class {},
}));

import {
  analyzeSavePreviewDiff,
  renderSavePreviewContent,
  saveViewToBlock,
  saveViewWithPreview,
  SaveConversionPreviewModal,
} from "../../obsidian/saveView";
import { validatePlot2DCandidate, validatePlot3DCandidate } from "../../src/core/config/validateCandidate";
import { plot2dToYamlObject, plot3dToYamlObject } from "../../src/core/config/serialize";
import { parsePlot2D } from "../../src/core/config/plot2dConfig";
import { parsePlot3D } from "../../src/core/config/plot3dConfig";
import { prepareVennSaveCandidate, validateVennCandidate } from "../../src/templates/venn";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockDom, type MockElement } from "../sandbox/domStub";

describe("saveViewToBlock", () => {
  beforeEach(() => {
    mockNotices.length = 0;
  });

  it("preserves a concurrently edited block and reports the conflict", async () => {
    const file = Object.create(TFile.prototype) as TFile;
    const editedSource = ["```plot3d", "z: cos(x)", "```"].join("\n");
    let currentContent = editedSource;
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: vi.fn(async (_target: TFile, transform: (content: string) => string) => {
          currentContent = transform(currentContent);
        }),
      },
    } as unknown as App;
    const sectionInfo = (): MarkdownSectionInformation => ({
      text: "",
      lineStart: 0,
      lineEnd: 2,
    });

    const saved = await saveViewToBlock(
      app,
      "note.md",
      sectionInfo,
      "z: sin(x)",
      "z: sin(x)\nview:\n  yaw: 5",
    );

    expect(saved).toBe(false);
    expect(currentContent).toBe(editedSource);
    expect(mockNotices).toContain("代码块已被修改，未保存，请重试");
  });

  it("calls vault.process 0 times when candidate has invalid step, deleted formula, altered colormap, or reordered curves", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const file = Object.create(TFile.prototype) as TFile;
    const processSpy = vi.fn(async (_target: TFile, transform: (content: string) => string) => {
      transform("");
    });
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: processSpy,
      },
    } as unknown as App;
    const sectionInfo = (): MarkdownSectionInformation => ({ text: "", lineStart: 0, lineEnd: 4 });

    // 1. Invalid step (0)
    const orig3d = "z: a*x\nparams:\n  a: {min: 0, max: 1, step: 0.00001}";
    const savedBadStep = await saveViewToBlock(
      app,
      "note.md",
      sectionInfo,
      orig3d,
      "z: a*x\nparams:\n  a: {min: 0, max: 1, step: 0}",
      "plot3d",
      { validateCandidate: (c) => validatePlot3DCandidate(orig3d, c, parseYaml, {}) },
    );
    expect(savedBadStep).toBe(false);
    expect(processSpy).toHaveBeenCalledTimes(0);

    // 2. Unauthorized formula deletion & curve reordering (2D)
    const orig2d = "y: [sin(x), cos(x)]\nx: [0, 0.00001]";
    const savedDeleted = await saveViewToBlock(
      app,
      "note.md",
      sectionInfo,
      orig2d,
      "y: sin(x)\nx: [0, 0.00001]",
      "plot",
      { validateCandidate: (c) => validatePlot2DCandidate(orig2d, c, parseYaml, {}) },
    );
    expect(savedDeleted).toBe(false);
    expect(processSpy).toHaveBeenCalledTimes(0);

    const savedReordered = await saveViewToBlock(
      app,
      "note.md",
      sectionInfo,
      orig2d,
      "y: [cos(x), sin(x)]\nx: [0, 0.00001]",
      "plot",
      { validateCandidate: (c) => validatePlot2DCandidate(orig2d, c, parseYaml, {}) },
    );
    expect(savedReordered).toBe(false);
    expect(processSpy).toHaveBeenCalledTimes(0);

    // 3. Unauthorized colormap drop/change (3D)
    const origColormap = "z: x+y\nstyle: sunset\ncolormap: plasma";
    const savedDroppedColormap = await saveViewToBlock(
      app,
      "note.md",
      sectionInfo,
      origColormap,
      "z: x+y\nstyle: sunset",
      "plot3d",
      { validateCandidate: (c) => validatePlot3DCandidate(origColormap, c, parseYaml, {}) },
    );
    expect(savedDroppedColormap).toBe(false);
    expect(processSpy).toHaveBeenCalledTimes(0);
    expect(mockNotices.some((msg) => msg.includes("colormap"))).toBe(true);
  });

  it("allows valid camera-only or single-param candidate into exactly one vault.process transaction", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const file = Object.create(TFile.prototype) as TFile;
    const origBody = [
      "z: a*x + b*y",
      "style: sunset",
      "colormap: plasma",
      "params:",
      "  a: {min: 0, max: 1, value: 0.2, step: 0.00001}",
      "  b: {min: -1, max: 1, value: 0.5}",
    ].join("\n");
    let currentDoc = ["```plot3d", origBody, "```"].join("\n");
    const processSpy = vi.fn(async (_target: TFile, transform: (content: string) => string) => {
      currentDoc = transform(currentDoc);
    });
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: processSpy,
      },
    } as unknown as App;
    const lines = currentDoc.split("\n");
    const sectionInfo = (): MarkdownSectionInformation => ({ text: "", lineStart: 0, lineEnd: lines.length - 1 });

    const compiled = parsePlot3D(origBody, parseYaml);
    const candidate = stringifyYaml(plot3dToYamlObject(compiled.spec, {
      view: { yaw: -30, pitch: 25, distance: 3 },
      paramValues: { a: 0.75, b: 0.5 },
    })).trimEnd();

    const saved = await saveViewToBlock(
      app,
      "note.md",
      sectionInfo,
      origBody,
      candidate,
      "plot3d",
      {
        validateCandidate: (c) => validatePlot3DCandidate(origBody, c, parseYaml, {
          view: { yaw: -30, pitch: 25, distance: 3 },
          paramValues: { a: 0.75 },
        }),
      },
    );
    expect(saved).toBe(true);
    expect(processSpy).toHaveBeenCalledTimes(1);
    const reparsed = parsePlot3D(currentDoc.split("\n").slice(1, -1).join("\n"), parseYaml);
    expect(reparsed.spec.colormap).toBe("plasma");
    expect(reparsed.spec.colormapExplicit).toBe(true);
    expect(reparsed.spec.params[0]?.step).toBe(0.00001);
    expect(reparsed.spec.params[0]?.value).toBe(0.75);
    expect(reparsed.spec.params[1]?.value).toBe(0.5);
    expect(reparsed.spec.view).toEqual({ yaw: -30, pitch: 25, distance: 3 });

    // Also verify 2D small range valid candidate
    const orig2d = "y: x\nx: [0, 0.00001]";
    const parsed2d = parsePlot2D(orig2d, parseYaml);
    const cand2d = stringifyYaml(plot2dToYamlObject(parsed2d.spec, { style: "ocean" })).trimEnd();
    expect(validatePlot2DCandidate(orig2d, cand2d, parseYaml, { style: "ocean" }).ok).toBe(true);
  });

  it("targets only the second duplicate block in memory Vault and guards against line insertion, language change, missing file/section, and write errors", async () => {
    const file = Object.create(TFile.prototype) as TFile;
    const blockBody = "z: sin(x)";
    const baseDoc = [
      "- first",
      "  ```plot3d",
      "  z: sin(x)",
      "  ```",
      "- second",
      "  ```plot3d",
      "  z: sin(x)",
      "  ```",
      "```plot",
      "y: x",
      "```",
    ].join("\r\n");

    let doc = baseDoc;
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn((path: string) => (path === "note.md" ? file : null)),
        process: vi.fn(async (_target: TFile, transform: (content: string) => string) => {
          doc = transform(doc);
        }),
      },
    } as unknown as App;

    // 1. Update ONLY the second duplicate block (lines 5..7)
    const ok = await saveViewToBlock(
      app,
      "note.md",
      () => ({ text: "", lineStart: 5, lineEnd: 7 }),
      blockBody,
      "z: sin(x)\nview:\n  yaw: 15",
      "plot3d",
    );
    expect(ok).toBe(true);
    expect(mockNotices).toEqual(["已保存视图"]);
    // First block and trailing adjacent plot block are byte-identical, CRLF & list indent preserved
    expect(doc).toBe([
      "- first",
      "  ```plot3d",
      "  z: sin(x)",
      "  ```",
      "- second",
      "  ```plot3d",
      "  z: sin(x)",
      "  view:",
      "    yaw: 15",
      "  ```",
      "```plot",
      "y: x",
      "```",
    ].join("\r\n"));

    // 2. Concurrent line insertion before process runs -> conflict, doc unchanged, NO success notice
    mockNotices.length = 0;
    const insertedDoc = `inserted line\r\n${baseDoc}`;
    let returnedFromCallback = "";
    const insertApp = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: vi.fn(async (_target: TFile, transform: (content: string) => string) => {
          returnedFromCallback = transform(insertedDoc);
        }),
      },
    } as unknown as App;
    const insertSaved = await saveViewToBlock(
      insertApp,
      "note.md",
      () => ({ text: "", lineStart: 5, lineEnd: 7 }),
      blockBody,
      "z: sin(x)\nview:\n  yaw: 15",
      "plot3d",
    );
    expect(insertSaved).toBe(false);
    expect(returnedFromCallback).toBe(insertedDoc);
    expect(mockNotices).toEqual(["代码块已被修改，未保存，请重试"]);

    // 3. Language switched concurrently -> conflict, doc unchanged, NO success notice
    mockNotices.length = 0;
    const switchedDoc = baseDoc.replace("- second\r\n  ```plot3d", "- second\r\n  ```plot");
    const switchApp = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: vi.fn(async (_target: TFile, transform: (content: string) => string) => {
          returnedFromCallback = transform(switchedDoc);
        }),
      },
    } as unknown as App;
    const switchSaved = await saveViewToBlock(
      switchApp,
      "note.md",
      () => ({ text: "", lineStart: 5, lineEnd: 7 }),
      blockBody,
      "z: sin(x)\nview:\n  yaw: 15",
      "plot3d",
    );
    expect(switchSaved).toBe(false);
    expect(returnedFromCallback).toBe(switchedDoc);
    expect(mockNotices).toEqual(["代码块已被修改，未保存，请重试"]);

    // 4. Missing section -> saveNoSection, 0 process calls
    mockNotices.length = 0;
    const noSectionSaved = await saveViewToBlock(app, "note.md", () => null, blockBody, blockBody, "plot3d");
    expect(noSectionSaved).toBe(false);
    expect(mockNotices).toEqual(["无法定位代码块，请在阅读视图中重试"]);

    // 5. File disappeared -> saveNoFile, 0 process calls
    mockNotices.length = 0;
    const noFileSaved = await saveViewToBlock(
      app,
      "missing.md",
      () => ({ text: "", lineStart: 5, lineEnd: 7 }),
      blockBody,
      blockBody,
      "plot3d",
    );
    expect(noFileSaved).toBe(false);
    expect(mockNotices).toEqual(["无法找到当前笔记，未保存视图"]);

    // 6. Write exception inside vault.process -> saveFailed, NO saveSuccess
    mockNotices.length = 0;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failApp = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: vi.fn(async () => { throw new Error("disk full"); }),
      },
    } as unknown as App;
    const failSaved = await saveViewToBlock(
      failApp,
      "note.md",
      () => ({ text: "", lineStart: 5, lineEnd: 7 }),
      blockBody,
      blockBody,
      "plot3d",
    );
    consoleSpy.mockRestore();
    expect(failSaved).toBe(false);
    expect(mockNotices).toEqual(["保存视图失败：disk full"]);
  });

  it("protects fv-venn duplicate blocks, stale sections, and rejects invalid Venn expressions with 0 vault.process calls", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const file = Object.create(TFile.prototype) as TFile;
    const vennBody = [
      "sets:",
      "  - {id: A, size: 100}",
      "  - {id: B, size: 80}",
      "highlight: \"A & B\"",
    ].join("\n");
    const doc = [
      "```fv-venn",
      vennBody,
      "```",
      "",
      "```fv-venn",
      vennBody,
      "```",
    ].join("\n");

    let current = doc;
    const processSpy = vi.fn(async (_target: TFile, transform: (content: string) => string) => {
      current = transform(current);
    });
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: processSpy,
      },
    } as unknown as App;

    // 1. Invalid Venn expression -> 0 vault.process calls
    const invalidPrep = prepareVennSaveCandidate(vennBody, { highlight: "A & UNKNOWN" });
    const invalidSaved = await saveViewToBlock(
      app,
      "note.md",
      () => ({ text: "", lineStart: 7, lineEnd: 12 }),
      vennBody,
      invalidPrep.candidateBody,
      "fv-venn",
      {
        validateCandidate: (c) => validateVennCandidate(vennBody, c, parseYaml, "venn", { highlight: "A & UNKNOWN" }),
      },
    );
    expect(invalidSaved).toBe(false);
    expect(processSpy).toHaveBeenCalledTimes(0);

    // 2. Valid highlight update on SECOND fv-venn block -> updates only second block, first unchanged
    mockNotices.length = 0;
    const validPrep = prepareVennSaveCandidate(vennBody, { highlight: "A - B" });
    const validSaved = await saveViewToBlock(
      app,
      "note.md",
      () => ({ text: "", lineStart: 7, lineEnd: 12 }),
      vennBody,
      validPrep.candidateBody,
      "fv-venn",
      {
        validateCandidate: (c) => validateVennCandidate(vennBody, c, parseYaml, "venn", { highlight: "A - B" }),
      },
    );
    expect(validSaved).toBe(true);
    expect(processSpy).toHaveBeenCalledTimes(1);
    const blocks = current.split("\n\n");
    expect(blocks[0]).toBe(["```fv-venn", vennBody, "```"].join("\n"));
    expect(blocks[1]).toContain("highlight: \"A - B\"");

    // 3. Stale section after edit -> 0 modification, conflict notice
    mockNotices.length = 0;
    const beforeConflict = current;
    const staleSaved = await saveViewToBlock(
      app,
      "note.md",
      () => ({ text: "", lineStart: 7, lineEnd: 12 }),
      vennBody,
      validPrep.candidateBody,
      "fv-venn",
      {
        validateCandidate: (c) => validateVennCandidate(vennBody, c, parseYaml, "venn", { highlight: "A - B" }),
      },
    );
    expect(staleSaved).toBe(false);
    expect(current).toBe(beforeConflict);
    expect(mockNotices).toEqual(["代码块已被修改，未保存，请重试"]);
  });

  it("handles S1.4b conversion preview confirm, cancel, external edit conflict, copy fallback, semantic lock, and Esc focus restore", async () => {
    const { parseYaml, stringifyYaml } = await createRealYamlHelpers();
    const file = Object.create(TFile.prototype) as TFile;

    // 1. L1 -> L2: cancel leaves file untouched; confirm writes re-parseable YAML
    const l1Source = "sin(x)";
    const l1Doc = ["```plot", l1Source, "```"].join("\n");
    const l2Candidate = stringifyYaml(
      plot2dToYamlObject(parsePlot2D(l1Source, parseYaml).spec, { style: "ocean" }),
    ).trimEnd();
    let doc = l1Doc;
    const processSpy = vi.fn(async (_target: TFile, transform: (content: string) => string) => {
      doc = transform(doc);
    });
    const app = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: processSpy,
      },
    } as unknown as App;
    const section = (): MarkdownSectionInformation => ({ text: "", lineStart: 0, lineEnd: 2 });

    // Cancel path -> 0 vault.process calls, document unchanged
    mockNotices.length = 0;
    const cancelled = await saveViewWithPreview(app, "note.md", section, l1Source, l2Candidate, "plot", {
      isL1ToL2: true,
      validateCandidate: (c) => validatePlot2DCandidate(l1Source, c, parseYaml, { style: "ocean" }),
      confirmPreview: async () => "cancel",
    });
    expect(cancelled).toBe(false);
    expect(processSpy).toHaveBeenCalledTimes(0);
    expect(doc).toBe(l1Doc);

    // Confirm path -> 1 vault.process call, result re-parses cleanly
    const confirmed = await saveViewWithPreview(app, "note.md", section, l1Source, l2Candidate, "plot", {
      isL1ToL2: true,
      validateCandidate: (c) => validatePlot2DCandidate(l1Source, c, parseYaml, { style: "ocean" }),
      confirmPreview: async () => "confirm",
    });
    expect(confirmed).toBe(true);
    expect(processSpy).toHaveBeenCalledTimes(1);
    const savedBody = doc.split("\n").slice(1, -1).join("\n");
    const reparsed = parsePlot2D(savedBody, parseYaml);
    expect(reparsed.spec.curves).toEqual([{ type: "function", y: "sin(x)" }]);
    expect(reparsed.spec.style).toBe("ocean");

    // 2. External modification during preview -> blocks overwrite on confirm!
    mockNotices.length = 0;
    const complexOrig = "# keep comment\nx: &r [-2, 2]\ny: *r\nz: x+y";
    const complexCandidate = "z: x+y\nx: [-2, 2]\ny: [-2, 2]\nstyle: ocean";
    const diffSummary = analyzeSavePreviewDiff(complexOrig, complexCandidate);
    expect(diffSummary.lostComments).toContain("# keep comment");
    expect(diffSummary.formattingChanged).toBe(true);
    expect(diffSummary.changedFields).toContain("style");

    let liveDoc = ["```plot3d", complexOrig, "```"].join("\n");
    const extApp = {
      vault: {
        getAbstractFileByPath: vi.fn(() => file),
        process: vi.fn(async (_target: TFile, transform: (content: string) => string) => {
          liveDoc = transform(liveDoc);
        }),
      },
    } as unknown as App;
    const extConflict = await saveViewWithPreview(
      extApp,
      "note.md",
      () => ({ text: "", lineStart: 0, lineEnd: 5 }),
      complexOrig,
      complexCandidate,
      "plot3d",
      {
        validateCandidate: (c) => validatePlot3DCandidate(complexOrig, c, parseYaml, { style: "ocean" }),
        confirmPreview: async () => {
          // Simulate external edit while user inspects preview modal
          liveDoc = liveDoc.replace("z: x+y", "z: x+y+1");
          return "confirm";
        },
      },
    );
    expect(extConflict).toBe(false);
    expect(liveDoc).toContain("z: x+y+1");
    expect(mockNotices).toEqual(["代码块已被修改，未保存，请重试"]);

    // 3. Semantic validation failure CANNOT be bypassed by preview (0 modal opens, 0 writes)
    mockNotices.length = 0;
    const confirmSpy = vi.fn(async () => "confirm" as const);
    const badSemantic = await saveViewWithPreview(
      app,
      "note.md",
      section,
      l1Source,
      "y: cos(x)\nstyle: ocean",
      "plot",
      {
        validateCandidate: (c) => validatePlot2DCandidate(l1Source, c, parseYaml, { style: "ocean" }),
        confirmPreview: confirmSpy,
      },
    );
    expect(badSemantic).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(0);

    // 4. DOM preview rendering: copy failure selects textarea, semantic invalid disables confirm, Esc cancels & restores focus
    const { host } = createMockDom();
    let cancelledByEsc = false;
    const handle = renderSavePreviewContent(
      host,
      {
        originalSource: complexOrig,
        candidateBody: complexCandidate,
        semanticValid: false,
        semanticError: "语义不一致",
        onCopyText: async () => false,
      },
      {
        onConfirm: () => { throw new Error("should not confirm when semantic invalid"); },
        onCancel: () => { cancelledByEsc = true; },
      },
    );
    expect(handle.confirmButton.disabled).toBe(true);
    expect(handle.candidateTextarea.value).toBe(complexCandidate);
    expect(handle.statusEl.textContent).toContain("语义不一致");

    // Copy failure gives explicit feedback & selects textarea
    let selected = false;
    (handle.candidateTextarea as unknown as { select: () => void; focus: () => void }).select = () => { selected = true; };
    (handle.candidateTextarea as unknown as { focus: () => void }).focus = () => {};
    handle.copyButton.dispatchEvent({ type: "click" } as unknown as Event);
    await Promise.resolve();
    expect(selected).toBe(true);
    expect(handle.statusEl.textContent).toContain("手动选择");

    // Esc cancels
    const rootMock = (host as unknown as MockElement).children[0]!;
    rootMock.dispatchEvent({ type: "keydown", key: "Escape", preventDefault: () => {} });
    expect(cancelledByEsc).toBe(true);
    handle.dispose();

    // 5. Modal focus restoration on close
    let focusRestored = false;
    const fakeFocusBase = typeof HTMLElement !== "undefined" ? HTMLElement.prototype : Object.prototype;
    const triggerEl = Object.assign(Object.create(fakeFocusBase), {
      isConnected: true,
      focus: () => { focusRestored = true; },
    }) as HTMLElement;
    const { doc: modalDoc, host: modalHost } = createMockDom();
    Object.defineProperty(modalDoc, "activeElement", {
      value: triggerEl,
      configurable: true,
    });
    let modalDecision = "";
    const modal = new SaveConversionPreviewModal(
      app,
      { originalSource: l1Source, candidateBody: l2Candidate, isL1ToL2: true },
      (decision) => { modalDecision = decision; },
    );
    (modal as unknown as { contentEl: HTMLElement }).contentEl = modalHost;
    modal.onOpen();
    // Simulate Esc -> calls onClose
    const modalRoot = (modalHost as unknown as MockElement).children[0]!;
    modalRoot.dispatchEvent({ type: "keydown", key: "Escape", preventDefault: () => {} });
    modal.onClose();
    expect(modalDecision).toBe("cancel");
    expect(focusRestored).toBe(true);
  });
});
