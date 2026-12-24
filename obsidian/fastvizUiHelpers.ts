import { Notice, type App, type WorkspaceLeaf } from "obsidian";

export async function copyTextWithNotice(
  value: string,
  okNotice: string,
  failNotice: string,
): Promise<boolean> {
  try {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (clipboard === undefined || typeof clipboard.writeText !== "function") {
      throw new Error("clipboard unavailable");
    }
    await clipboard.writeText(value);
    new Notice(okNotice);
    return true;
  } catch {
    new Notice(failNotice);
    return false;
  }
}

export async function openOrRevealRightView(
  app: App,
  viewType: string,
  options?: { reveal?: boolean },
): Promise<WorkspaceLeaf | null> {
  let leaf: WorkspaceLeaf | null = app.workspace.getLeavesOfType(viewType)[0] ?? null;
  if (leaf === null) {
    leaf = app.workspace.getRightLeaf(false);
    if (leaf === null) return null;
    await leaf.setViewState({ type: viewType, active: true });
  }
  if (options?.reveal !== false) {
    await app.workspace.revealLeaf(leaf);
  }
  return leaf;
}
