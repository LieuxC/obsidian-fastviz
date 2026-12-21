export function isPrintContext(element: HTMLElement): boolean {
  return typeof element.closest === "function" && element.closest(".print") !== null;
}

export function prefersReducedMotion(win?: Window | null): boolean {
  const target = win ?? (typeof window !== "undefined" ? window : null);
  if (target === null || typeof target.matchMedia !== "function") return false;
  try {
    return target.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

export interface PrintLifecycleCallbacks {
  onBeforePrint(): void;
  onAfterPrint(): void;
}

export function registerPrintLifecycle(
  win: Window | null | undefined,
  callbacks: PrintLifecycleCallbacks,
): () => void {
  if (win === null || win === undefined || typeof win.addEventListener !== "function") {
    return () => undefined;
  }
  let inPrint = false;
  const handleBefore = (): void => {
    if (inPrint) return;
    inPrint = true;
    callbacks.onBeforePrint();
  };
  const handleAfter = (): void => {
    if (!inPrint) return;
    inPrint = false;
    callbacks.onAfterPrint();
  };
  win.addEventListener("beforeprint", handleBefore);
  win.addEventListener("afterprint", handleAfter);
  return () => {
    win.removeEventListener("beforeprint", handleBefore);
    win.removeEventListener("afterprint", handleAfter);
    if (inPrint) {
      inPrint = false;
      callbacks.onAfterPrint();
    }
  };
}
