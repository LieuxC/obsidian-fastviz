import { parseYaml, type Plugin } from "obsidian";
import type { FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";
import type { Services } from "../src/main";
import { isPrintContext } from "../src/render/ui/printContext";
import { Plot2DChild } from "./plot2dChild";
import { PlotChild } from "./plotChild";
import { SandboxChild } from "./sandboxChild";
import { TemplateChild } from "./templateChild";

export const TEMPLATE_BLOCK_ALIASES: ReadonlyArray<{
  language: FastVizBlockLanguage;
  defaultTemplateId: string;
}> = [
  { language: "fv-venn", defaultTemplateId: "venn" },
  { language: "fv-tree", defaultTemplateId: "tree" },
  { language: "fv-ds", defaultTemplateId: "ds" },
  { language: "fv-mem", defaultTemplateId: "mem" },
  { language: "fv-matrix", defaultTemplateId: "matrix" },
];

export function registerProcessors(plugin: Plugin, services: Services): void {
  plugin.registerMarkdownCodeBlockProcessor("plot", (source, element, context) => {
    context.addChild(new Plot2DChild(element, {
      source,
      sourcePath: context.sourcePath,
      app: plugin.app,
      getSectionInfo: () => context.getSectionInfo(element),
      parseYaml,
      services,
    }));
  });
  plugin.registerMarkdownCodeBlockProcessor("plot3d", (source, element, context) => {
    context.addChild(new PlotChild(element, {
      source,
      sourcePath: context.sourcePath,
      app: plugin.app,
      getSectionInfo: () => context.getSectionInfo(element),
      parseYaml,
      services,
    }));
  });
  plugin.registerMarkdownCodeBlockProcessor("fastviz-html", async (source, element, context) => {
    const child = new SandboxChild(element, {
      source,
      sourcePath: context.sourcePath,
      app: plugin.app,
      parseYaml,
      services,
    });
    context.addChild(child);
    if (isPrintContext(element)) {
      await child.waitForPrintReady();
    }
  });
  plugin.registerMarkdownCodeBlockProcessor("fastviz", (source, element, context) => {
    context.addChild(new TemplateChild(element, {
      source,
      sourcePath: context.sourcePath,
      app: plugin.app,
      getSectionInfo: () => context.getSectionInfo(element),
      parseYaml,
      services,
      language: "fastviz",
    }));
  });

  for (const { language, defaultTemplateId } of TEMPLATE_BLOCK_ALIASES) {
    plugin.registerMarkdownCodeBlockProcessor(language, (source, element, context) => {
      context.addChild(new TemplateChild(element, {
        source,
        sourcePath: context.sourcePath,
        app: plugin.app,
        getSectionInfo: () => context.getSectionInfo(element),
        parseYaml,
        services,
        defaultTemplateId,
        language,
      }));
    });
  }
}
