import { Notice, type App } from "obsidian";
import { getUiStrings } from "../src/core/i18n";
import {
  ClipboardImageUnsupportedError,
  copyPngBlobToClipboard,
  exportStaticLayerPng,
} from "../src/render/ui/exportPng";

export interface ExportStaticPngOptions {
  app: App;
  sourcePath: string;
  sourceHash: string;
  layer: HTMLDivElement;
  backgroundColor?: string;
  suffix?: string;
  getBlob?: () => Promise<Blob | null | undefined> | undefined;
  logLabel?: string;
}

export interface CopyStaticPngFallbackOptions extends ExportStaticPngOptions {
  isMobile?: boolean;
}

async function resolveLayerBlob(options: ExportStaticPngOptions): Promise<Blob> {
  const customBlob = options.getBlob !== undefined ? await options.getBlob() : undefined;
  if (customBlob !== undefined && customBlob !== null) return customBlob;
  return exportStaticLayerPng(options.layer, options.backgroundColor);
}

async function savePngBlobToVault(
  app: App,
  sourcePath: string,
  sourceHash: string,
  blob: Blob,
  suffix?: string,
): Promise<string> {
  const noteName = sourcePath.split("/").pop()?.replace(/\.md$/i, "") || "note";
  const tag = suffix !== undefined && suffix.length > 0 ? `-${suffix}` : "";
  const filename = `${noteName}-fastviz${tag}-${sourceHash.slice(0, 8)}.png`;
  const path = await app.fileManager.getAvailablePathForAttachment(filename, sourcePath);
  await app.vault.createBinary(path, await blob.arrayBuffer());
  return path;
}

export async function exportStaticPngToVault(options: ExportStaticPngOptions): Promise<string | null> {
  const notices = getUiStrings().notices;
  const label = options.logLabel ?? "PNG";
  try {
    const blob = await resolveLayerBlob(options);
    const path = await savePngBlobToVault(
      options.app,
      options.sourcePath,
      options.sourceHash,
      blob,
      options.suffix,
    );
    new Notice(notices.pngExported(path));
    return path;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[FastViz] ${label} export failed`, error);
    new Notice(notices.pngExportFailed(message));
    return null;
  }
}

export async function copyStaticPngWithFallback(options: CopyStaticPngFallbackOptions): Promise<void> {
  const notices = getUiStrings().notices;
  const label = options.logLabel ?? "PNG";
  let blob: Blob;
  try {
    blob = await resolveLayerBlob(options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[FastViz] ${label} copy failed`, error);
    new Notice(notices.pngCopyFailed(message));
    return;
  }

  try {
    await copyPngBlobToClipboard(blob);
    new Notice(notices.pngCopied);
  } catch (error) {
    const shouldFallback = error instanceof ClipboardImageUnsupportedError || options.isMobile === true;
    if (shouldFallback) {
      try {
        const path = await savePngBlobToVault(
          options.app,
          options.sourcePath,
          options.sourceHash,
          blob,
          options.suffix,
        );
        new Notice(notices.pngCopyFallbackSaved(path));
        return;
      } catch (fallbackError) {
        const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        console.error(`[FastViz] ${label} copy fallback save failed`, fallbackError);
        new Notice(notices.pngCopyFailed(message));
        return;
      }
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[FastViz] ${label} copy failed`, error);
    new Notice(notices.pngCopyFailed(message));
  }
}
