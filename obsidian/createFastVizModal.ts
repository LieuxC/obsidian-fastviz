import {
  parseYaml as obsidianParseYaml,
  stringifyYaml as obsidianStringifyYaml,
  type App,
  type Editor,
  type TFile,
} from "obsidian";
import { serializeFastVizDocument, type YamlStringifier } from "../src/core/config/document";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import type { Locale } from "../src/core/i18n";
import type { FastVizSettings } from "../src/settings";
import { openFastVizFile } from "./fastvizFileView";
import { resolveNewFastVizPath } from "./fastvizPath";
import {
  buildSnippetFastVizDocument,
  type FastVizTemplateSnippet,
} from "./insertTemplateModal";

export function formatFastVizEmbedLink(filePath: string, widthPx?: number): string {
  return widthPx !== undefined ? `![[${filePath}|${widthPx}]]` : `![[${filePath}]]`;
}

export function insertFastVizEmbedIntoEditor(editor: Editor, filePath: string): void {
  const embed = formatFastVizEmbedLink(filePath);
  const cursor = editor.getCursor();
  const currentLine = editor.getLine(cursor.line) ?? "";
  const prefix = currentLine.trim().length > 0 && cursor.ch > 0 ? "\n\n" : "";
  editor.replaceSelection(`${prefix}${embed}\n`);
}

export async function ensureFolderExists(app: App, folderPath: string): Promise<void> {
  const cleaned = folderPath.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (cleaned.length === 0) return;

  const segments = cleaned.split("/").filter((s) => s.length > 0);
  let current = "";
  for (const segment of segments) {
    current = current.length === 0 ? segment : `${current}/${segment}`;
    if (app.vault.getAbstractFileByPath(current) === null) {
      await app.vault.createFolder(current);
    }
  }
}

export interface CreateFastVizAssetOptions {
  fileName?: string;
  sourceNotePath: string;
  settings: Pick<FastVizSettings, "assetStorageMode" | "assetsFolder">;
  locale: Locale;
  editor?: Editor | null;
  parseYaml?: YamlParser;
  stringifyYaml?: YamlStringifier;
  openAfterCreate?: boolean;
  onAfterCreate?: (file: TFile) => Promise<void> | void;
}

export async function createFastVizAssetFile(
  app: App,
  snippet: FastVizTemplateSnippet,
  options: CreateFastVizAssetOptions,
): Promise<{ file: TFile; path: string }> {
  const doc = buildSnippetFastVizDocument(
    snippet,
    options.locale,
    options.parseYaml ?? obsidianParseYaml,
  );
  const content = serializeFastVizDocument(
    doc,
    options.stringifyYaml ?? obsidianStringifyYaml,
  );
  const targetPath = await resolveNewFastVizPath(
    app,
    options.sourceNotePath,
    options.fileName ?? snippet.defaultFileName,
    options.settings,
  );

  const slashIdx = targetPath.lastIndexOf("/");
  if (slashIdx > 0) {
    await ensureFolderExists(app, targetPath.slice(0, slashIdx));
  }

  const file = await app.vault.create(targetPath, content);
  if (options.editor !== undefined && options.editor !== null) {
    insertFastVizEmbedIntoEditor(options.editor, file.path);
  }
  if (options.openAfterCreate !== false) {
    await openFastVizFile(app, file, { split: options.editor !== undefined && options.editor !== null });
  }
  if (options.onAfterCreate !== undefined) {
    await options.onAfterCreate(file);
  }
  return { file, path: file.path };
}
