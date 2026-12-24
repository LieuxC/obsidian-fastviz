import type { App } from "obsidian";
import { normalizeAssetsFolder, type FastVizSettings } from "../src/settings";

const FASTVIZ_EXT = ".fastviz";
const ILLEGAL_FILENAME_CHARS_RE = /[/\\:*?"<>|]/g;
const MAX_BASE_NAME_LENGTH = 100;

function stripControlChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0x20) out += input[i];
  }
  return out;
}

export function sanitizeFastVizFileName(suggestedName: string): string {
  const withoutExt = suggestedName.trim().replace(/\.fastviz$/i, "");
  const cleaned = stripControlChars(withoutExt)
    .replace(ILLEGAL_FILENAME_CHARS_RE, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, MAX_BASE_NAME_LENGTH)
    .replace(/[.\s-]+$/g, "");
  return cleaned.length > 0 ? cleaned : "fastviz";
}

export async function resolveNewFastVizPath(
  app: App,
  sourceNotePath: string,
  suggestedName: string,
  settings: Pick<FastVizSettings, "assetStorageMode" | "assetsFolder">,
): Promise<string> {
  const baseName = sanitizeFastVizFileName(suggestedName);
  const fileName = `${baseName}${FASTVIZ_EXT}`;

  if (settings.assetStorageMode === "attachments") {
    return app.fileManager.getAvailablePathForAttachment(fileName, sourceNotePath);
  }

  const folder = normalizeAssetsFolder(settings.assetsFolder);
  const initialCandidate = `${folder}/${fileName}`;
  if (app.vault.getAbstractFileByPath(initialCandidate) === null) {
    return initialCandidate;
  }

  let index = 2;
  while (index < 10_000) {
    const candidate = `${folder}/${baseName}-${index}${FASTVIZ_EXT}`;
    if (app.vault.getAbstractFileByPath(candidate) === null) {
      return candidate;
    }
    index += 1;
  }

  return `${folder}/${baseName}-${Date.now()}${FASTVIZ_EXT}`;
}

export function buildRenamedFastVizPath(currentPath: string, rawNewName: string): string {
  const baseName = sanitizeFastVizFileName(rawNewName);
  const slashIdx = currentPath.lastIndexOf("/");
  const dir = slashIdx >= 0 ? currentPath.slice(0, slashIdx) : "";
  return dir.length > 0 ? `${dir}/${baseName}${FASTVIZ_EXT}` : `${baseName}${FASTVIZ_EXT}`;
}
