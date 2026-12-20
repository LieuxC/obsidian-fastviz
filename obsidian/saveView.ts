import { Notice, TFile, type App, type MarkdownSectionInformation } from "obsidian";
import { replacePlotBlock, type FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";
import type { CandidateValidationResult } from "../src/core/config/validateCandidate";
import { getUiStrings } from "../src/core/i18n";
import {
  requestSavePreviewConfirmation,
  type SavePreviewDecision,
  type SavePreviewDialogOptions,
} from "./savePreviewModal";

export { replacePlot3DBlock, replacePlotBlock, type FastVizBlockLanguage } from "../src/core/config/replacePlot3DBlock";
export {
  analyzeSavePreviewDiff,
  renderSavePreviewContent,
  requestSavePreviewConfirmation,
  SaveConversionPreviewModal,
  type SavePreviewDecision,
  type SavePreviewDialogOptions,
  type SavePreviewDiffSummary,
  type SavePreviewRenderHandle,
} from "./savePreviewModal";

export interface SaveViewOptions {
  validateCandidate?: (candidateBody: string) => CandidateValidationResult;
}

export interface SaveViewPreviewOptions extends SaveViewOptions {
  reasonText?: string;
  isL1ToL2?: boolean;
  confirmPreview?: (app: App, options: SavePreviewDialogOptions) => Promise<SavePreviewDecision>;
  onCopyText?: (text: string) => Promise<boolean>;
}

export async function saveViewToBlock(
  app: App,
  sourcePath: string,
  getSectionInfo: () => MarkdownSectionInformation | null,
  originalSource: string,
  newBody: string,
  language: FastVizBlockLanguage = "plot3d",
  options?: SaveViewOptions,
): Promise<boolean> {
  const notices = getUiStrings().notices;
  if (options?.validateCandidate !== undefined) {
    const validation = options.validateCandidate(newBody);
    if (!validation.ok) {
      new Notice(notices.saveFailed(validation.summary));
      return false;
    }
  }

  const info = getSectionInfo();
  if (info === null || !Number.isInteger(info.lineStart) || !Number.isInteger(info.lineEnd) || info.lineEnd <= info.lineStart) {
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
      matched = false;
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

export async function saveViewWithPreview(
  app: App,
  sourcePath: string,
  getSectionInfo: () => MarkdownSectionInformation | null,
  originalSource: string,
  candidateBody: string,
  language: FastVizBlockLanguage = "plot3d",
  options?: SaveViewPreviewOptions,
): Promise<boolean> {
  const notices = getUiStrings().notices;
  if (options?.validateCandidate !== undefined) {
    const initialValidation = options.validateCandidate(candidateBody);
    if (!initialValidation.ok) {
      new Notice(notices.saveFailed(initialValidation.summary));
      return false;
    }
  }

  const confirmFn = options?.confirmPreview ?? requestSavePreviewConfirmation;
  const decision = await confirmFn(app, {
    originalSource,
    candidateBody,
    reasonText: options?.reasonText,
    isL1ToL2: options?.isL1ToL2,
    semanticValid: true,
    onCopyText: options?.onCopyText,
  });
  if (decision !== "confirm") {
    return false;
  }

  return saveViewToBlock(
    app,
    sourcePath,
    getSectionInfo,
    originalSource,
    candidateBody,
    language,
    options?.validateCandidate !== undefined ? { validateCandidate: options.validateCandidate } : undefined,
  );
}
