export interface ToolbarOptions {
  onResetView(): void;
  onExportPng(): void;
  onSaveView?: () => void;
  kind?: "plot3d" | "plot";
}

export function createToolbar(parent: HTMLDivElement, options: ToolbarOptions): () => void {
  const doc = parent.ownerDocument;
  const chartLabel = options.kind === "plot" ? "2D 函数图" : "3D 图";
  const reset = doc.createElement("button");
  reset.type = "button";
  reset.className = "fastviz-tool-button";
  reset.textContent = "重置视图";
  reset.setAttribute("aria-label", `重置${chartLabel}视图`);
  const onReset = (): void => options.onResetView();
  reset.addEventListener("click", onReset);

  const exportButton = doc.createElement("button");
  exportButton.type = "button";
  exportButton.className = "fastviz-tool-button";
  exportButton.textContent = "导出 PNG";
  exportButton.setAttribute("aria-label", `导出${chartLabel}为 PNG`);
  const onExport = (): void => options.onExportPng();
  exportButton.addEventListener("click", onExport);

  const buttons = [reset, exportButton];
  let save: HTMLButtonElement | null = null;
  let onSave: (() => void) | null = null;
  if (options.onSaveView !== undefined) {
    save = doc.createElement("button");
    save.type = "button";
    save.className = "fastviz-tool-button";
    save.textContent = "保存视图";
    save.setAttribute("aria-label", "将当前视图保存到代码块");
    onSave = () => options.onSaveView?.();
    save.addEventListener("click", onSave);
    buttons.push(save);
  }

  parent.replaceChildren(...buttons);
  return () => {
    reset.removeEventListener("click", onReset);
    exportButton.removeEventListener("click", onExport);
    if (save !== null && onSave !== null) save.removeEventListener("click", onSave);
    parent.replaceChildren();
  };
}
