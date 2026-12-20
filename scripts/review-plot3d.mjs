#!/usr/bin/env node
/**
 * FastViz S0.2b 3D dual-backend (Canvas 2D static vs WebGL Plot3DScene) comparison CLI.
 *
 * Examples:
 *   node scripts/review-plot3d.mjs --list
 *   node scripts/review-plot3d.mjs --mode matrix --theme both --out /tmp/fv-3d
 *   node scripts/review-plot3d.mjs --mode single --finish standard --theme light --out /tmp/fv-3d
 *   node scripts/review-plot3d.mjs --mode single --finish standard --theme light --disable-webgl --out /tmp/fv-3d
 *   node scripts/review-plot3d.mjs --mode full-card --finish standard --theme light --card-width 464 --out /tmp/fv-3d
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { CdpClient, findChromeBinary, formatScreenshotName, getPageWsUrl, launchHeadlessChrome } from "./review/cdp.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export const FINISH_ORDER = ["standard", "glass", "jelly", "clay", "editorial", "holo"];

export function formatPlot3DHelp() {
  return [
    "FastViz S0.2b 3D Dual-Backend Comparison Harness",
    "",
    "Usage:",
    "  node scripts/review-plot3d.mjs [options]",
    "",
    "Options:",
    "  --list                     List finishes and modes",
    "  --help                     Show help",
    "  --mode <matrix|single|full-card>  Comparison mode (default: matrix = 6 finishes × 2 backends × 2 themes)",
    "  --finish <name>            Finish for single/full-card mode (standard|glass|jelly|clay|editorial|holo)",
    "  --theme <light|dark|both>  Theme(s) to render (default: both for matrix, light otherwise)",
    "  --width <px>               Canvas width in CSS px (default: 448)",
    "  --height <px>              Canvas height in CSS px (default: 270)",
    "  --card-width <px>          Full-card container width in CSS px (default: 464)",
    "  --dpr <1|2>                Device scale factor (default: 1)",
    "  --disable-webgl            Force WebGL unavailable to verify honest degradation (never falls back to Canvas)",
    "  --out <dir>                Output directory (default: temp dir)",
  ].join("\n");
}

export function parsePlot3DArgs(argv) {
  const opts = {
    list: false,
    help: false,
    mode: "matrix",
    finish: "standard",
    theme: null,
    width: 448,
    height: 270,
    cardWidth: 464,
    dpr: 1,
    disableWebGL: false,
    outDir: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--list") opts.list = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--disable-webgl") opts.disableWebGL = true;
    else if (a === "--mode") opts.mode = argv[++i];
    else if (a === "--finish") opts.finish = argv[++i];
    else if (a === "--theme") opts.theme = argv[++i];
    else if (a === "--width") opts.width = Number(argv[++i]);
    else if (a === "--height") opts.height = Number(argv[++i]);
    else if (a === "--card-width") opts.cardWidth = Number(argv[++i]);
    else if (a === "--dpr") opts.dpr = Number(argv[++i]);
    else if (a === "--out") opts.outDir = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!["matrix", "single", "full-card"].includes(opts.mode)) {
    throw new Error(`Invalid --mode "${opts.mode}"`);
  }
  if (!FINISH_ORDER.includes(opts.finish)) {
    throw new Error(`Invalid --finish "${opts.finish}". Expected one of: ${FINISH_ORDER.join(", ")}`);
  }
  if (opts.theme === null) {
    opts.theme = opts.mode === "matrix" ? "both" : "light";
  }
  if (!["light", "dark", "both"].includes(opts.theme)) {
    throw new Error(`Invalid --theme "${opts.theme}"`);
  }
  return opts;
}

function buildHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>FastViz S0.2b 3D Dual-Backend Comparison</title>
  <link rel="stylesheet" href="/styles.css" />
  <style>
    body.theme-light {
      --background-primary: #ffffff;
      --background-primary-alt: #f8fafc;
      --background-secondary: #f1f5f9;
      --background-modifier-border: #e2e8f0;
      --background-modifier-hover: rgba(15, 23, 42, 0.06);
      --text-normal: #1e293b;
      --text-muted: #64748b;
      --text-faint: #94a3b8;
      --text-on-accent: #ffffff;
      --interactive-accent: #0284c7;
      --font-interface: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif;
      --font-monospace: ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace;
      background: #ffffff;
      color: var(--text-normal);
    }
    body.theme-dark {
      --background-primary: #141923;
      --background-primary-alt: #18202c;
      --background-secondary: #1e293b;
      --background-modifier-border: #334155;
      --background-modifier-hover: rgba(248, 250, 252, 0.08);
      --text-normal: #e2e8f0;
      --text-muted: #94a3b8;
      --text-faint: #64748b;
      --text-on-accent: #ffffff;
      --interactive-accent: #38bdf8;
      --font-interface: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif;
      --font-monospace: ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace;
      background: #141923;
      color: var(--text-normal);
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; font-family: var(--font-interface); }
  </style>
</head>
<body class="theme-light">
  <div id="compare-root"></div>
  <script type="module" src="/bundle.js"></script>
</body>
</html>`;
}

async function buildBundle() {
  const res = await esbuild.build({
    entryPoints: [path.join(ROOT, "scripts", "review", "plot3dCompareEntry.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    define: { __FASTVIZ_DEV__: "false" },
  });
  return res.outputFiles[0].text;
}

function startServer(bundleCode) {
  const stylesCss = readFileSync(path.join(ROOT, "styles.css"), "utf8");
  const html = buildHtml();
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0];
      if (urlPath === "/" || urlPath === "/index.html") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }
      if (urlPath === "/styles.css") {
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(stylesCss);
        return;
      }
      if (urlPath === "/bundle.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(bundleCode);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

async function run(opts) {
  const chromePath = findChromeBinary();
  if (!chromePath) {
    console.error("[review-plot3d] Chrome/Chromium not found; marking 3D comparison as unverified (未验).");
    process.exitCode = 2;
    return;
  }

  const outDir = opts.outDir ?? path.join(os.tmpdir(), "fastviz-review-plot3d");
  mkdirSync(outDir, { recursive: true });

  const bundleCode = await buildBundle();
  const { server, port } = await startServer(bundleCode);
  const chrome = await launchHeadlessChrome(chromePath, {
    windowWidth: 1100,
    windowHeight: 1900,
    dpr: opts.dpr,
    enableWebGL: !opts.disableWebGL,
  });

  const consoleErrors = [];
  const pageErrors = [];
  let cdp = null;

  try {
    const wsUrl = await getPageWsUrl(chrome.debugPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error") {
        consoleErrors.push((params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      pageErrors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? "Unknown");
    });

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1100,
      height: 1900,
      deviceScaleFactor: opts.dpr,
      mobile: false,
    });

    const loaded = cdp.waitForEvent("Page.loadEventFired");
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await loaded;

    await cdp.send("Runtime.evaluate", {
      expression: `new Promise((resolve, reject) => {
        const t0 = Date.now();
        (function poll() {
          if (typeof window.__runPlot3DCompare === "function") return resolve(true);
          if (Date.now() - t0 > 10000) return reject(new Error("3D harness init timeout"));
          setTimeout(poll, 25);
        })();
      })`,
      awaitPromise: true,
      returnByValue: true,
    });

    const themes = opts.theme === "both" ? ["light", "dark"] : [opts.theme];
    const outputs = [];

    if (opts.mode === "full-card") {
      for (const theme of themes) {
        const res = await cdp.send("Runtime.evaluate", {
          expression: `window.__mountPlot3DFullCard(${JSON.stringify({
            finish: opts.finish,
            theme,
            cardWidth: opts.cardWidth,
            dpr: opts.dpr,
          })})`,
          awaitPromise: true,
          returnByValue: true,
        });
        if (res.exceptionDetails) {
          throw new Error(`Full-card failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
        }
        const val = res.result.value;
        const vpW = Math.max(opts.cardWidth + 40, Math.ceil(val.bounds.x + val.bounds.width + 20));
        const vpH = Math.max(480, Math.ceil(val.bounds.y + val.bounds.height + 20));
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width: vpW,
          height: vpH,
          deviceScaleFactor: opts.dpr,
          mobile: false,
        });
        const shot = await cdp.send("Page.captureScreenshot", {
          format: "png",
          fromSurface: true,
          clip: {
            x: val.bounds.x,
            y: val.bounds.y,
            width: val.bounds.width,
            height: val.bounds.height,
            scale: 1,
          },
        });
        const filename = formatScreenshotName({
          scene: `plot3d-fullcard-${opts.finish}`,
          theme,
          width: opts.cardWidth,
          dpr: opts.dpr,
          backend: "canvas2d",
          state: "initial",
        });
        const screenshotPath = path.join(outDir, filename);
        writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
        outputs.push({ ...val, screenshotPath });
      }
    } else {
      const finishes = opts.mode === "matrix" ? FINISH_ORDER : [opts.finish];
      for (const theme of themes) {
        const res = await cdp.send("Runtime.evaluate", {
          expression: `window.__runPlot3DCompare(${JSON.stringify({
            theme,
            finishes,
            widthCss: opts.width,
            heightCss: opts.height,
            dpr: opts.dpr,
            disableWebGL: opts.disableWebGL,
          })})`,
          awaitPromise: true,
          returnByValue: true,
        });
        if (res.exceptionDetails) {
          throw new Error(`Compare failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
        }
        const val = res.result.value;
        const vpW = Math.max(1050, Math.ceil(val.bounds.x + val.bounds.width + 24));
        const vpH = Math.max(400, Math.ceil(val.bounds.y + val.bounds.height + 24));
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width: vpW,
          height: vpH,
          deviceScaleFactor: opts.dpr,
          mobile: false,
        });
        const shot = await cdp.send("Page.captureScreenshot", {
          format: "png",
          fromSurface: true,
          clip: {
            x: val.bounds.x,
            y: val.bounds.y,
            width: val.bounds.width,
            height: val.bounds.height,
            scale: 1,
          },
        });
        const sceneName = opts.mode === "matrix" ? "plot3d-finishes" : `plot3d-compare-${opts.finish}`;
        const filename = formatScreenshotName({
          scene: sceneName,
          theme,
          width: opts.width,
          dpr: opts.dpr,
          backend: opts.disableWebGL ? "canvas2d-only" : "dual",
          state: "stable",
        });
        const screenshotPath = path.join(outDir, filename);
        writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
        outputs.push({ ...val, screenshotPath });
      }
    }

    const allCells = outputs.flatMap((o) => o.cells ?? []);
    const report = {
      environment: {
        headless: true,
        headlessNote: "Headless Chrome software WebGL (SwiftShader) — NOT physical GPU or mobile verification",
        chromePath,
        platform: process.platform,
        nodeVersion: process.version,
        mode: opts.mode,
        widthCss: opts.width,
        heightCss: opts.height,
        dpr: opts.dpr,
        disableWebGL: opts.disableWebGL,
      },
      summary: {
        totalCells: allCells.length,
        okCells: allCells.filter((c) => c.status === "ok").length,
        unavailableCells: allCells.filter((c) => c.status === "unavailable").length,
        nonEmptyOkCells: allCells.filter((c) => c.status === "ok" && (c.pixelStats?.nonBackgroundPixels ?? 0) > 0).length,
        shaderErrorCount: allCells.reduce((acc, c) => acc + c.shaderErrors.length, 0),
        consoleErrors: consoleErrors.length,
        pageErrors: pageErrors.length,
      },
      consoleErrors,
      pageErrors,
      outputs,
    };

    const reportPath = path.join(outDir, `plot3d-${opts.mode}-${opts.theme}-report.json`);
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ reportPath, summary: report.summary, outputs: outputs.map((o) => ({ mode: o.mode, theme: o.theme, screenshotPath: o.screenshotPath })) }, null, 2));
  } finally {
    cdp?.close();
    await chrome.close();
    await new Promise((r) => server.close(() => r()));
  }
}

async function main() {
  const opts = parsePlot3DArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(formatPlot3DHelp());
    return;
  }
  if (opts.list) {
    console.log("Modes: matrix, single, full-card");
    console.log(`Finishes (in order): ${FINISH_ORDER.join(", ")}`);
    return;
  }
  await run(opts);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error("[review-plot3d] FAILED:", err);
    process.exit(1);
  });
}
