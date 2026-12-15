import type { PlotStyle, ThemeInfo } from "../core/types";
import type { SandboxPalette } from "../render/styles";
import { buildCsp, type SandboxNetwork } from "./csp";
import { SANDBOX_UI_CSS } from "./uiStyles";

export interface BuildSrcdocOptions {
  network: SandboxNetwork;
  sdk: string;
  props?: Record<string, unknown> | null;
  initialParams?: Record<string, number | boolean>;
  style?: PlotStyle;
  ui?: boolean;
  initialTheme?: ThemeInfo;
  initialPalette?: SandboxPalette;
}

function escapeEmbeddedJsonLiteral(value: unknown): string {
  const json = JSON.stringify(value);
  const safeJson = (json === undefined ? "{}" : json)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return JSON.stringify(safeJson);
}

function escapeStyleContent(css: string): string {
  return css.replace(/<\/style/gi, "\\3C /style");
}

export function buildSrcdoc(userHtml: string, opts: BuildSrcdocOptions): string {
  const bootstrapLiteral = escapeEmbeddedJsonLiteral({
    props: opts.props ?? {},
    params: opts.initialParams ?? {},
    style: opts.style ?? opts.initialPalette?.style ?? null,
    theme: opts.initialTheme ?? null,
    palette: opts.initialPalette ?? null,
  });
  const styleTag = opts.ui === true ? `<style>${escapeStyleContent(SANDBOX_UI_CSS)}</style>` : "";
  const head =
    `<!doctype html><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${buildCsp(opts.network)}">`
    + styleTag
    + `<script>window.__FASTVIZ_BOOTSTRAP__=${bootstrapLiteral};${opts.sdk}</script>`;
  return head + userHtml;
}
