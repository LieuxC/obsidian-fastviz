import { buildCsp, type SandboxNetwork } from "./csp";

export function buildSrcdoc(userHtml: string, opts: { network: SandboxNetwork; sdk: string }): string {
  const head =
    `<!doctype html><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${buildCsp(opts.network)}">`
    + `<script>${opts.sdk}</script>`;
  return head + userHtml;
}
