import { finishRenderMath, loadMathJax, renderMath } from "obsidian";
import type { MathJaxRenderFn } from "../src/render/ui/formulaPopover";

/**
 * Lazily loads Obsidian's built-in MathJax runtime and renders LaTeX strings
 * into standalone DOM elements. Returns null gracefully if MathJax is unavailable
 * or if rendering throws.
 */
export function createObsidianMathRenderer(): MathJaxRenderFn {
  let readyPromise: Promise<boolean> | null = null;

  const ensureReady = (): Promise<boolean> => {
    if (readyPromise !== null) return readyPromise;
    readyPromise = (async () => {
      if (typeof loadMathJax !== "function") return false;
      try {
        await loadMathJax();
        return typeof renderMath === "function";
      } catch {
        return false;
      }
    })();
    return readyPromise;
  };

  return async (latex: string, display = false): Promise<HTMLElement | null> => {
    const trimmed = latex.trim();
    if (trimmed.length === 0) return null;
    const ready = await ensureReady();
    if (!ready) return null;
    try {
      const rendered = renderMath(trimmed, Boolean(display));
      if (typeof finishRenderMath === "function") {
        await finishRenderMath();
      }
      return rendered ?? null;
    } catch {
      return null;
    }
  };
}
