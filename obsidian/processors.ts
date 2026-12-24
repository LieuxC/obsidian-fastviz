import { parseYaml, stringifyYaml, type Plugin } from "obsidian";
import {
  TEMPLATE_BLOCK_ALIASES,
  type TemplateBlockAlias,
} from "../src/core/config/templateCatalog";
import type { Services } from "../src/main";
import { isPrintContext } from "../src/render/ui/printContext";
import { FastVizHostedRenderChild } from "./fastvizRendererHost";

export { TEMPLATE_BLOCK_ALIASES, type TemplateBlockAlias };

export function registerProcessors(plugin: Plugin, services: Services): void {
  const registerLegacy = (
    language: string,
    defaultTemplateId?: string,
    awaitPrint = false,
  ): void => {
    plugin.registerMarkdownCodeBlockProcessor(language, async (source, element, context) => {
      const child = new FastVizHostedRenderChild(
        element,
        {
          sourcePath: context.sourcePath,
          app: plugin.app,
          getSectionInfo: () => context.getSectionInfo(element),
          parseYaml,
          stringifyYaml,
          services,
          mode: "codeblock",
        },
        (host) => host.mountLegacyCodeBlock(language, source, defaultTemplateId),
      );
      context.addChild(child);
      if (awaitPrint && isPrintContext(element)) {
        await child.waitForPrintReady();
      }
    });
  };

  const current = services.settings();
  if (current.enableLegacyGenericFences !== false) {
    registerLegacy("plot");
    registerLegacy("plot3d");
  }
  if (current.enableLegacyPrefixedFences !== false) {
    registerLegacy("fastviz-html", undefined, true);
    registerLegacy("fastviz", undefined, true);

    for (const { language, defaultTemplateId } of TEMPLATE_BLOCK_ALIASES) {
      registerLegacy(language, defaultTemplateId, true);
    }
  }
}
