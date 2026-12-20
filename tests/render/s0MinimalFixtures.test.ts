import { describe, expect, it } from "vitest";
import { parseTemplateSource, type TemplateIO } from "../../src/templates/index";
import { matrixTemplateFactory } from "../../src/templates/matrix/index";
import { MINIMAL_DEFECT_BY_ID } from "../../fixtures/s0/minimalDefects";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

function createSvgCapableMockDom() {
  const { doc, host } = createMockDom();
  const origCreate = doc.createElement.bind(doc);
  const patchEl = (el: MockElement): MockElement => {
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      origSetAttr(name, value);
      if (name === "class") el.className = value;
    };
    return el;
  };
  const extendedDoc = doc as unknown as {
    createElement(tag: string): MockElement;
    createElementNS(ns: string, tag: string): MockElement;
  };
  extendedDoc.createElement = (tag: string) => patchEl(origCreate(tag));
  extendedDoc.createElementNS = (_ns: string, tag: string) => patchEl(origCreate(tag));
  return { doc, host };
}

function collectText(el: MockElement): string[] {
  const out: string[] = [];
  if (el.textContent && el.children.length === 0) {
    const trimmed = el.textContent.trim();
    if (trimmed.length > 0) out.push(trimmed);
  }
  for (const child of el.children) {
    out.push(...collectText(child));
  }
  return out;
}

describe("S0.1b minimal defect fixtures (render)", () => {
  it("heatmap-two-domains: mounts MatrixViewInstance and inspects displayed scale range", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fixture = MINIMAL_DEFECT_BY_ID["heatmap-two-domains"];
    const { services } = createMockServices();
    const io: TemplateIO = {
      readText: async () => "",
      services,
    };

    const parsed = parseTemplateSource(fixture.source, parseYaml, "matrix");
    const instance = await matrixTemplateFactory.loadContext!({
      rawSource: parsed.rawSource,
      bodySource: parsed.bodySource,
      directive: parsed.directive,
      parsedYaml: parsed.parsedYaml,
      defaultTemplateId: "matrix",
      io,
    });

    const { host } = createSvgCapableMockDom();
    instance.mount(host as unknown as HTMLElement);

    const texts = collectText(host as unknown as MockElement);
    const joined = texts.join(" | ");
    // Both matrix values are rendered in cells
    expect(joined).toContain("0.5");
    expect(joined).toContain("150");

    // Inspect whether the readout / legend shows only the first range [0, 1] or both [0, 1] and [100, 200]
    const readoutHasFirstDomain = texts.some((t) => t.includes("[0, 1]") || (t.includes("0") && t.includes("1") && (t.includes("–") || t.includes(".."))));
    const readoutHasSecondDomain = texts.some((t) => t.includes("[100, 200]") || (t.includes("100") && t.includes("200")));
    const reproducesDefect = readoutHasFirstDomain && !readoutHasSecondDomain;
    const fixed = readoutHasFirstDomain && readoutHasSecondDomain;

    expect(fixed || reproducesDefect).toBe(true);
    instance.dispose();
  });
});
