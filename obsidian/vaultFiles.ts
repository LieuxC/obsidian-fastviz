import { TFile, type App } from "obsidian";
import { FastVizError } from "../src/core/errors";
import type { Diagnostics } from "../src/core/runtime/diagnostics";
import type { ResourceBag } from "../src/core/runtime/resourceBag";

export interface WatchVaultFileOptions {
  app: App;
  sourcePath: string;
  targetPath: string;
  resources: ResourceBag;
  diagnostics: Diagnostics;
  debounceMs?: number;
  isDisposed: () => boolean;
  onModify: () => void;
}

export function resolveVaultFile(app: App, sourcePath: string, targetPath: string): TFile | null {
  const rootPath = targetPath.replace(/^\.\//, "");
  const noteDirectory = sourcePath.split("/").slice(0, -1).join("/");
  const relativePath = noteDirectory.length === 0 ? rootPath : `${noteDirectory}/${rootPath}`;
  const rootFile = app.vault.getAbstractFileByPath(rootPath);
  if (rootFile instanceof TFile) return rootFile;
  const relativeFile = app.vault.getAbstractFileByPath(relativePath);
  return relativeFile instanceof TFile ? relativeFile : null;
}

export async function readVaultTextFile(
  app: App,
  sourcePath: string,
  targetPath: string,
  maxBytes: number,
  label: string,
): Promise<string> {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new FastVizError("CONFIG_INVALID", `${label}大小限制无效。`);
  }
  const file = resolveVaultFile(app, sourcePath, targetPath);
  if (file === null) {
    throw new FastVizError("FILE_NOT_FOUND", `找不到 ${label}“${targetPath}”。`);
  }
  const limitMb = Math.max(1, Math.floor(maxBytes / (1024 * 1024)));
  if (file.stat.size > maxBytes) {
    throw new FastVizError("FILE_TOO_LARGE", `${label}不能超过 ${limitMb} MB。`);
  }
  const content = await app.vault.cachedRead(file);
  if (new TextEncoder().encode(content).byteLength > maxBytes) {
    throw new FastVizError("FILE_TOO_LARGE", `${label}不能超过 ${limitMb} MB。`);
  }
  return content;
}

export function watchVaultFileModify(options: WatchVaultFileOptions): void {
  const {
    app,
    sourcePath,
    targetPath,
    resources,
    diagnostics,
    isDisposed,
    onModify,
  } = options;
  const debounceMs = options.debounceMs ?? 300;
  const rootPath = targetPath.replace(/^\.\//, "");
  const noteDirectory = sourcePath.split("/").slice(0, -1).join("/");
  const relativePath = noteDirectory.length === 0 ? rootPath : `${noteDirectory}/${rootPath}`;
  const initialFile = resolveVaultFile(app, sourcePath, targetPath);
  let reloadTimer: number | null = null;

  const clearTimer = (): void => {
    if (reloadTimer !== null) {
      resources.clearTimeout(reloadTimer);
      reloadTimer = null;
    }
  };

  const ref = app.vault.on("modify", (modified) => {
    if (isDisposed()) return;
    const currentFile = resolveVaultFile(app, sourcePath, targetPath);
    const matches = (currentFile !== null && modified.path === currentFile.path)
      || (initialFile !== null && modified.path === initialFile.path)
      || modified.path === rootPath
      || modified.path === relativePath;
    if (!matches) return;
    clearTimer();
    reloadTimer = resources.timeout(() => {
      reloadTimer = null;
      if (!isDisposed()) onModify();
    }, debounceMs);
  });

  diagnostics.inc("listeners");
  resources.add(() => {
    clearTimer();
    try {
      app.vault.offref(ref);
    } finally {
      diagnostics.dec("listeners");
    }
  });
}
