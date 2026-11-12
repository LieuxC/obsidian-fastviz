import { Notice, TFile, type App, type MarkdownSectionInformation } from "obsidian";
import { replacePlot3DBlock } from "../src/core/config/replacePlot3DBlock";

export { replacePlot3DBlock } from "../src/core/config/replacePlot3DBlock";

export async function saveViewToBlock(
  app: App,
  sourcePath: string,
  getSectionInfo: () => MarkdownSectionInformation | null,
  originalSource: string,
  newBody: string,
): Promise<boolean> {
  const info = getSectionInfo();
  if (info === null) {
    new Notice("无法定位代码块，请在阅读视图中重试");
    return false;
  }

  const abstractFile = app.vault.getAbstractFileByPath(sourcePath);
  if (!(abstractFile instanceof TFile)) {
    new Notice("无法找到当前笔记，未保存视图");
    return false;
  }

  let matched = false;
  try {
    await app.vault.process(abstractFile, (data) => {
      const result = replacePlot3DBlock(data, info, originalSource, newBody);
      matched = result.matched;
      return result.content;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[FastViz] failed to save the plot view", error);
    new Notice(`保存视图失败：${message}`);
    return false;
  }

  if (!matched) {
    new Notice("代码块已被修改，未保存，请重试");
    return false;
  }
  new Notice("已保存视图");
  return true;
}
