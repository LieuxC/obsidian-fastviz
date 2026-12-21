import { Notice, type App } from "obsidian";
import { getActiveLocale, getUiStrings } from "../src/core/i18n";
import type { ThemeInfo } from "../src/core/types";
import {
  ClipboardImageUnsupportedError,
  collectCardAnnotationSnapshot,
  composeAnnotatedPng,
  copyPngBlobToClipboard,
  exportStaticLayerPng,
  type ExportAnnotationSnapshot,
} from "../src/render/ui/exportPng";

export function buildAnnotatedExportConfig(cardRoot: HTMLElement, theme: ThemeInfo): AnnotatedExportConfig {
  return {
    snapshot: collectCardAnnotationSnapshot(cardRoot),
    textColor: theme.textColor,
    mutedColor: theme.mutedColor,
    borderColor: theme.gridColor,
    fontFamily: theme.fontFamily,
  };
}

export const DEFAULT_EXPORT_TIMEOUT_MS = 10_000;

export type ExportCancelReason = "unloaded" | "timeout" | "superseded" | "unavailable";

export class ExportTargetCancelledError extends Error {
  readonly reason: ExportCancelReason;

  constructor(reason: ExportCancelReason, message?: string) {
    super(message ?? defaultCancelMessage(reason));
    this.name = "ExportTargetCancelledError";
    this.reason = reason;
  }
}

function defaultCancelMessage(reason: ExportCancelReason): string {
  const zh = getActiveLocale() === "zh";
  switch (reason) {
    case "timeout":
      return zh ? "等待目标最终渲染超时，操作已取消，请重试。" : "Timed out waiting for final target render; cancelled, please retry.";
    case "unloaded":
      return zh ? "图表已卸载，操作已取消。" : "Chart unloaded; operation cancelled.";
    case "superseded":
      return zh ? "目标版本已变更或不可用，操作已取消，请重试。" : "Target version is no longer available; cancelled, please retry.";
    case "unavailable":
      return zh ? "目标最终渲染不可用，操作已取消，请重试。" : "Final render for target is unavailable; cancelled, please retry.";
  }
}

export function setToolbarActionsBusy(
  root: HTMLElement | null | undefined,
  toolbar: HTMLElement | null | undefined,
  busy: boolean,
): void {
  if (root !== null && root !== undefined) {
    if (busy) {
      root.dataset.actionBusy = "true";
    } else {
      delete root.dataset.actionBusy;
    }
  }
  if (toolbar === null || toolbar === undefined) return;
  const buttons = toolbar.querySelectorAll("button.fastviz-tool-button");
  for (let i = 0; i < buttons.length; i += 1) {
    const btn = buttons[i] as HTMLButtonElement | undefined;
    if (btn === undefined) continue;
    btn.disabled = busy;
    if (busy) btn.setAttribute("aria-busy", "true");
    else btn.removeAttribute("aria-busy");
  }
}

/**
 * Serializes concurrent copy/export/save actions on a single chart instance,
 * disables action buttons while busy, and guarantees lock/button restoration on every exit path.
 */
export class ExportActionLock {
  private locked = false;

  get isLocked(): boolean {
    return this.locked;
  }

  async run<T>(
    task: () => Promise<T>,
    ui?: { root?: HTMLElement | null; toolbar?: HTMLElement | null },
  ): Promise<T | undefined> {
    if (this.locked) return undefined;
    this.locked = true;
    setToolbarActionsBusy(ui?.root, ui?.toolbar, true);
    try {
      return await task();
    } finally {
      this.locked = false;
      setToolbarActionsBusy(ui?.root, ui?.toolbar, false);
    }
  }
}

export interface AnnotatedExportConfig {
  snapshot: ExportAnnotationSnapshot;
  textColor?: string;
  mutedColor?: string;
  borderColor?: string;
  fontFamily?: string;
  scale?: number;
  maxPixels?: number;
}

export interface ExportStaticPngOptions {
  app: App;
  sourcePath: string;
  sourceHash: string;
  layer: HTMLDivElement;
  backgroundColor?: string;
  suffix?: string;
  annotated?: AnnotatedExportConfig;
  getBlob?: () => Promise<Blob | null | undefined> | undefined;
  /** Checked before and after async work; returning true cancels without writing or showing success. */
  shouldAbort?: () => boolean;
  /** Maximum wait time for resolving the target PNG blob (defaults to 10s). */
  timeoutMs?: number;
  setTimeout?: (cb: () => void, ms: number) => number;
  clearTimeout?: (id: number) => void;
  logLabel?: string;
}

export interface CopyStaticPngFallbackOptions extends ExportStaticPngOptions {
  isMobile?: boolean;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  schedule?: (cb: () => void, ms: number) => number,
  cancel?: (id: number) => void,
): Promise<T> {
  if (!(timeoutMs > 0) || !Number.isFinite(timeoutMs)) return promise;
  const setTimer = schedule ?? (typeof window !== "undefined" ? (cb: () => void, ms: number) => window.setTimeout(cb, ms) : null);
  const clearTimer = cancel ?? (typeof window !== "undefined" ? (id: number) => window.clearTimeout(id) : null);
  if (setTimer === null || clearTimer === null) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimer(() => {
      reject(new ExportTargetCancelledError("timeout"));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimer(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimer(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

async function resolveLayerBlob(options: ExportStaticPngOptions): Promise<Blob> {
  if (options.shouldAbort?.() === true) {
    throw new ExportTargetCancelledError("unloaded");
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_EXPORT_TIMEOUT_MS;
  const ownerWin = options.layer?.ownerDocument?.defaultView ?? null;
  const schedule = options.setTimeout ?? (ownerWin !== null ? (cb: () => void, ms: number) => ownerWin.setTimeout(cb, ms) : undefined);
  const cancel = options.clearTimeout ?? (ownerWin !== null ? (id: number) => ownerWin.clearTimeout(id) : undefined);
  const customBlob = options.getBlob !== undefined
    ? await withTimeout(Promise.resolve(options.getBlob()), timeoutMs, schedule, cancel)
    : undefined;
  if (options.shouldAbort?.() === true) {
    throw new ExportTargetCancelledError("unloaded");
  }
  if (customBlob !== undefined && customBlob !== null) return customBlob;
  const blob = await withTimeout(exportStaticLayerPng(options.layer, options.backgroundColor), timeoutMs, schedule, cancel);
  if (options.shouldAbort?.() === true) {
    throw new ExportTargetCancelledError("unloaded");
  }
  return blob;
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
    let blob = await resolveLayerBlob(options);
    let downgradedScale: number | null = null;
    if (options.annotated !== undefined) {
      const composed = await composeAnnotatedPng(blob, {
        backgroundColor: options.backgroundColor,
        textColor: options.annotated.textColor,
        mutedColor: options.annotated.mutedColor,
        borderColor: options.annotated.borderColor,
        fontFamily: options.annotated.fontFamily,
        scale: options.annotated.scale,
        maxPixels: options.annotated.maxPixels,
        annotation: options.annotated.snapshot,
      });
      blob = composed.blob;
      if (composed.downgraded) downgradedScale = composed.scale;
    }
    if (options.shouldAbort?.() === true) {
      throw new ExportTargetCancelledError("unloaded");
    }
    const suffix = options.annotated !== undefined
      ? `${options.suffix ?? "figure"}-notes`
      : options.suffix;
    const path = await savePngBlobToVault(
      options.app,
      options.sourcePath,
      options.sourceHash,
      blob,
      suffix,
    );
    if (downgradedScale !== null) {
      new Notice(notices.pngExportDowngraded(path, downgradedScale.toFixed(2)));
    } else {
      new Notice(notices.pngExported(path));
    }
    return path;
  } catch (error) {
    if (error instanceof ExportTargetCancelledError) {
      if (error.reason !== "unloaded") {
        new Notice(error.message);
      }
      return null;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[FastViz] ${label} export failed`, error);
    new Notice(notices.pngExportFailed(message));
    return null;
  }
}

export async function copyStaticPngWithFallback(options: CopyStaticPngFallbackOptions): Promise<boolean> {
  const notices = getUiStrings().notices;
  const label = options.logLabel ?? "PNG";
  let blob: Blob;
  try {
    blob = await resolveLayerBlob(options);
  } catch (error) {
    if (error instanceof ExportTargetCancelledError) {
      if (error.reason !== "unloaded") {
        new Notice(error.message);
      }
      return false;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[FastViz] ${label} copy failed`, error);
    new Notice(notices.pngCopyFailed(message));
    return false;
  }

  if (options.shouldAbort?.() === true) {
    return false;
  }

  try {
    await copyPngBlobToClipboard(blob);
    new Notice(notices.pngCopied);
    return true;
  } catch (error) {
    const shouldFallback = error instanceof ClipboardImageUnsupportedError || options.isMobile === true;
    if (shouldFallback) {
      if (options.shouldAbort?.() === true) return false;
      try {
        const path = await savePngBlobToVault(
          options.app,
          options.sourcePath,
          options.sourceHash,
          blob,
          options.suffix,
        );
        new Notice(notices.pngCopyFallbackSaved(path));
        return true;
      } catch (fallbackError) {
        const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        console.error(`[FastViz] ${label} copy fallback save failed`, fallbackError);
        new Notice(notices.pngCopyFailed(message));
        return false;
      }
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[FastViz] ${label} copy failed`, error);
    new Notice(notices.pngCopyFailed(message));
    return false;
  }
}
