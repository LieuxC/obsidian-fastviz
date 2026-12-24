import { describe, expect, it, vi } from "vitest";
import {
  assertNoDescriptorConflicts,
  BUILTIN_TEMPLATE_DESCRIPTORS,
  canTemplateSaveSource,
  FASTVIZ_DOCUMENT_TYPES,
  FASTVIZ_TYPE_DESCRIPTORS,
  getCapabilitiesForBlockLanguage,
  getTemplateCapabilities,
  isWritableBlockLanguage,
  TEMPLATE_BLOCK_ALIASES,
  TEMPLATE_DIRECTIVE_MAP,
  WRITABLE_BLOCK_LANGUAGES,
  type TemplateDescriptor,
} from "../../src/core/config/templateCatalog";

vi.mock("obsidian", () => ({
  FuzzySuggestModal: class {},
  parseYaml: undefined,
}));

import { FASTVIZ_TEMPLATE_GALLERY, getSnippetCapabilities, validateGallerySnippets } from "../../obsidian/insertTemplateModal";

describe("S10.3 unified template metadata & capability catalog", () => {
  it("S10.3a: has no conflicting IDs, directives, or fences and rejects duplicates", () => {
    expect(() => assertNoDescriptorConflicts(BUILTIN_TEMPLATE_DESCRIPTORS)).not.toThrow();

    const dupDirective: TemplateDescriptor[] = [
      ...BUILTIN_TEMPLATE_DESCRIPTORS,
      {
        id: "extra",
        directives: ["rbtree"],
        fences: [],
        capabilities: { render: true, readFile: false, saveSource: false, copyPng: false, exportPng: false, printReady: false },
      },
    ];
    expect(() => assertNoDescriptorConflicts(dupDirective)).toThrow(/@rbtree/);

    const dupFence: TemplateDescriptor[] = [
      ...BUILTIN_TEMPLATE_DESCRIPTORS,
      {
        id: "extra-fence",
        directives: ["extra-fence"],
        fences: ["fv-tree"],
        capabilities: { render: true, readFile: false, saveSource: false, copyPng: false, exportPng: false, printReady: false },
      },
    ];
    expect(() => assertNoDescriptorConflicts(dupFence)).toThrow(/fv-tree/);

    expect(TEMPLATE_DIRECTIVE_MAP.euler).toBe("venn");
    expect(TEMPLATE_DIRECTIVE_MAP.pipeline).toBe("pipeline-schedule");
    expect(TEMPLATE_BLOCK_ALIASES.map((a) => a.language)).toEqual([
      "fv-venn",
      "fv-tree",
      "fv-ds",
      "fv-mem",
      "fv-matrix",
    ]);
  });

  it("S10.3a: keeps saveSource scoped to writable templates only", () => {
    expect(canTemplateSaveSource("venn")).toBe(true);
    expect(canTemplateSaveSource("tree")).toBe(false);
    expect(canTemplateSaveSource("ds")).toBe(false);
    expect(canTemplateSaveSource("mem")).toBe(false);
    expect(canTemplateSaveSource("matrix")).toBe(false);
    expect(canTemplateSaveSource("pipeline-schedule")).toBe(false);
    expect(canTemplateSaveSource("unknown")).toBe(false);

    expect(WRITABLE_BLOCK_LANGUAGES).toEqual(["plot", "plot3d", "fastviz", "fv-venn"]);
    expect(isWritableBlockLanguage("fv-venn")).toBe(true);
    expect(isWritableBlockLanguage("fv-tree")).toBe(false);
    expect(isWritableBlockLanguage("fv-ds")).toBe(false);
    expect(isWritableBlockLanguage("fastviz-html")).toBe(false);

    expect(getTemplateCapabilities("pipeline-schedule")?.readFile).toBe(true);
    expect(getTemplateCapabilities("pipeline-schedule")?.copyPng).toBe(false);
    expect(getCapabilitiesForBlockLanguage("fastviz-html")?.readFile).toBe(true);
    expect(getCapabilitiesForBlockLanguage("fastviz-html")?.saveSource).toBe(false);
  });

  it("S10.3b: validates all gallery snippets against unified template metadata", () => {
    expect(FASTVIZ_TEMPLATE_GALLERY.length).toBeGreaterThanOrEqual(31);
    expect(FASTVIZ_TYPE_DESCRIPTORS.map((d) => d.type)).toEqual([...FASTVIZ_DOCUMENT_TYPES]);
    expect(validateGallerySnippets()).toEqual([]);
    for (const snippet of FASTVIZ_TEMPLATE_GALLERY) {
      expect(getSnippetCapabilities(snippet), snippet.id).not.toBeNull();
    }

    const mismatched = [
      {
        ...FASTVIZ_TEMPLATE_GALLERY[0]!,
        id: "bad-mismatch",
        defaultFileName: "bad-mismatch",
        fastvizType: "tree" as const,
        language: "fv-tree" as const,
        body: { zh: "@venn\nA: [1, 2]", en: "@venn\nA: [1, 2]" },
      },
    ];
    const issues = validateGallerySnippets(mismatched);
    expect(issues.some((m) => m.includes("fv-tree"))).toBe(true);
  });
});
