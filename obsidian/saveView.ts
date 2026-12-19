import { Notice, TFile, type App, type MarkdownSectionInformation } from "obsidian";
import { replacePlotBlock, type FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";
import { getUiStrings } from "../src/core/i18n";

export { replacePlot3DBlock, replacePlotBlock, type FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";

export async function saveViewToBlock(
  app: App,
  sourcePath: string,
  getSectionInfo: () => MarkdownSectionInformation | null,
  originalSource: string,
  newBody: string,
  language: FastVizBlockLanguage = "plot3d",
): Promise<boolean> {
  const notices = getUiStrings().notices;
  const info = getSectionInfo();
  if (info === null) {
    new Notice(notices.saveNoSection);
    return false;
  }

  const abstractFile = app.vault.getAbstractFileByPath(sourcePath);
  if (!(abstractFile instanceof TFile)) {
    new Notice(notices.saveNoFile);
    return false;
  }

  let matched = false;
  try {
    await app.vault.process(abstractFile, (data) => {
      const result = replacePlotBlock(data, info, originalSource, newBody, language);
      matched = result.matched;
      return result.content;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[FastViz] failed to save the plot view", error);
    new Notice(notices.saveFailed(message));
    return false;
  }

  if (!matched) {
    new Notice(notices.saveConflict);
    return false;
  }
  new Notice(notices.saveSuccess);
  return true;
}
