import { addIcon } from "obsidian";

export const ICON_FASTVIZ_PRISM = "fastviz-prism";
export const ICON_FASTVIZ_CANVAS = "fastviz-canvas";
export const ICON_FASTVIZ_INSPECTOR = "fastviz-inspector";
export const ICON_FASTVIZ_ASSETS = "fastviz-assets";

const PRISM_WAVE_SVG = `<polygon points="50,9 87,30 87,70 50,91 13,70 13,30" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linejoin="round"/><path d="M50 9 L50 48 M50 48 L13 70 M50 48 L87 70" fill="none" stroke="currentColor" stroke-width="3.5" stroke-opacity="0.35" stroke-linecap="round"/><path d="M16 61 C30 61 36 28 50 28 C64 28 70 58 84 44" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><circle cx="87" cy="30" r="6" fill="currentColor"/>`;

const CANVAS_SVG = `<polygon points="50,14 82,32 82,68 50,86 18,68 18,32" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/><path d="M21 60 C33 60 38 33 50 33 C62 33 67 57 79 45" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/><circle cx="82" cy="32" r="5" fill="currentColor"/><path d="M8 22 L8 8 L22 8 M78 8 L92 8 L92 22 M92 78 L92 92 L78 92 M22 92 L8 92 L8 78" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.72"/>`;

const INSPECTOR_SVG = `<polygon points="36,12 64,28 64,60 36,76 8,60 8,28" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/><path d="M11 52 C21 52 25 29 36 29 C47 29 51 49 61 40" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M74 20 L92 20 M74 44 L92 44 M74 68 L92 68" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/><circle cx="80" cy="20" r="4.5" fill="currentColor"/><circle cx="88" cy="44" r="4.5" fill="currentColor"/><circle cx="80" cy="68" r="4.5" fill="currentColor"/>`;

const ASSETS_SVG = `<rect x="10" y="10" width="34" height="34" rx="7" fill="none" stroke="currentColor" stroke-width="6"/><rect x="56" y="10" width="34" height="34" rx="7" fill="none" stroke="currentColor" stroke-width="6"/><rect x="10" y="56" width="34" height="34" rx="7" fill="none" stroke="currentColor" stroke-width="6"/><polygon points="73,54 90,64 90,82 73,92 56,82 56,64" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linejoin="round"/><path d="M59 75 C64 75 67 64 73 64 C79 64 81 74 87 69" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>`;

export const FASTVIZ_ICONS: ReadonlyArray<readonly [string, string]> = Object.freeze([
  [ICON_FASTVIZ_PRISM, PRISM_WAVE_SVG],
  [ICON_FASTVIZ_CANVAS, CANVAS_SVG],
  [ICON_FASTVIZ_INSPECTOR, INSPECTOR_SVG],
  [ICON_FASTVIZ_ASSETS, ASSETS_SVG],
]);

export function registerFastVizIcons(): void {
  if (typeof addIcon !== "function") return;
  for (const [id, svg] of FASTVIZ_ICONS) {
    addIcon(id, svg);
  }
}
