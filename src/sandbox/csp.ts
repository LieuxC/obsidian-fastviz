export type SandboxNetwork = "none" | "cdn";

const CDN_HOSTS = [
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://cdnjs.cloudflare.com",
  "https://esm.sh",
  "https://cdn.plot.ly",
  "https://d3js.org",
] as const;

export function buildCsp(network: SandboxNetwork): string {
  const cdn = network === "cdn" ? ` ${CDN_HOSTS.join(" ")}` : "";
  const fonts = network === "cdn" ? " https://fonts.gstatic.com" : "";
  const fontCss = network === "cdn" ? " https://fonts.googleapis.com" : "";
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: data:${cdn}`,
    `style-src 'unsafe-inline' blob: data:${cdn}${fontCss}`,
    `img-src data: blob:${cdn}`,
    `font-src data:${cdn}${fonts}`,
    "media-src data: blob:",
    "worker-src blob:",
    `connect-src ${network === "cdn" ? CDN_HOSTS.join(" ") : "'none'"}`,
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}
