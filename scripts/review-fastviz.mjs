#!/usr/bin/env node
/**
 * FastViz S0 unstyled-override browser review CLI.
 *
 * Loads the unmodified repository `styles.css` with authentic Obsidian light/dark
 * CSS tokens and DOM helpers (no promotional overrides, no hidden hints/toolbars).
 *
 * Examples:
 *   node scripts/review-fastviz.mjs --list
 *   node scripts/review-fastviz.mjs --help
 *   node scripts/review-fastviz.mjs --scene plot2d-9curves-fresh --window-width 1050 --card-width 395 --theme light --dpr 1 --state both --out /tmp/fv-review
 *   node scripts/review-fastviz.mjs --scene plot2d-9curves-fresh --action hide-curve-0 --state initial --out /tmp/fv-review
 *   node scripts/review-fastviz.mjs --scene mem-bitfield-32 --window-width 360 --card-width 342 --state initial --out /tmp/fv-review
 *   node scripts/review-fastviz.mjs --serve --port 4173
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

export const REVIEW_SCENES_META = [
  { id: "plot2d-9curves-fresh", backend: "svg", description: "9-curve 2D plot (fresh preset)" },
  { id: "plot2d-9curves-ocean", backend: "svg", description: "9-curve 2D plot (ocean preset)" },
  { id: "plot2d-9curves-sunset", backend: "svg", description: "9-curve 2D plot (sunset preset)" },
  { id: "plot2d-9curves-academic", backend: "svg", description: "9-curve 2D plot (academic preset)" },
  { id: "plot2d-9curves-monochrome", backend: "svg", description: "9-curve 2D plot (monochrome preset)" },
  { id: "plot2d-9curves", backend: "svg", description: "Alias for plot2d-9curves-fresh" },
  { id: "plot2d-1curve", backend: "svg", description: "Single-curve 2D plot (unoccluded control)" },
  { id: "plot2d-12curves", backend: "svg", description: "12-curve 2D plot" },
  { id: "plot2d-calculus-field", backend: "svg", description: "2D Riemann sum + curve (initial hint check)" },
  { id: "matrix-two-ranges", backend: "svg", description: "Two-matrix heatmap [0,1] and [100,200]" },
  { id: "matrix-zero", backend: "svg", description: "Zero 2x2 transformation matrix" },
  { id: "matrix-transform-overlap", backend: "svg", description: "2D linear transformation overlay vs basis labels" },
  { id: "tree-rbtree", backend: "svg", description: "Red-Black Tree (7 nodes)" },
  { id: "tree-long-zh", backend: "svg", description: "Tree with long Chinese labels" },
  { id: "venn-euler-triple-0", backend: "svg", description: "3-set Euler diagram (triple intersection = 0)" },
  { id: "venn-euler-triple-20", backend: "svg", description: "3-set Euler diagram (triple intersection = 20)" },
  { id: "mem-bitfield-64-all-ones", backend: "svg", description: "64-bit quoted all-ones bitfield" },
  { id: "mem-bitfield-32", backend: "svg", description: "32-bit bitfield register (342px shrinkage check)" },
  { id: "ds-empty", backend: "svg", description: "Empty stack boundary fixture" },
  { id: "ds-long-fsm", backend: "svg", description: "Long FSM tape (256-char self-loop)" },
  { id: "ds-fsm-accept", backend: "svg", description: "Accepting FSM verdict badge vs zoom controls" },
  { id: "duplicate-blocks-plot3d", backend: "canvas2d", description: "Two identical plot3d blocks with fixed params" },
  { id: "pipeline-slow-read", backend: "svg", description: "Controlled slow-read pipeline schedule (synthetic JSON)" },
];

export function formatHelpText() {
  return [
    "FastViz S0 Unstyled-Override Browser Review Harness",
    "",
    "Usage:",
    "  node scripts/review-fastviz.mjs [options]",
    "",
    "Options:",
    "  --list                   List all selectable scene IDs and exit",
    "  --help                   Show this help text and exit",
    "  --scene <id>             Scene ID to mount (default: plot2d-9curves-fresh)",
    "  --action <id>            Optional interaction action after mount (e.g. hide-curve-0)",
    "  --theme <light|dark>     Obsidian theme mode (default: light)",
    "  --window-width <px>      Browser viewport width in CSS px (default: 1050)",
    "  --window-height <px>     Browser viewport height in CSS px (default: 900)",
    "  --card-width <px>        Card container width in CSS px (default: 342 for <=420px windows, else 395)",
    "  --dpr <1|2>              Device scale factor (default: 1)",
    "  --locale <en|zh>         UI locale (default: en)",
    "  --font-scale <number>    Root font scale multiplier, e.g. 1 or 1.5 (default: 1)",
    "  --state <initial|stable|both>  Capture initial hint-visible frame, settled stable frame, or both (default: both)",
    "  --settle-ms <ms>         Wait duration before stable capture (default: 3500)",
    "  --out <dir>              Output directory for PNGs and JSON report (default: temp dir)",
    "  --no-screenshot          Skip PNG capture and output JSON metrics only",
    "  --serve                  Start local interactive review server (Ctrl-C to exit)",
    "  --port <number>          Port for --serve mode (default: 0 = ephemeral)",
    "",
    "Screenshot naming:",
    "  <scene>-<theme>-w<cardWidth>-dpr<dpr>-<backend>-<state>.png",
  ].join("\n");
}

export function parseArgs(argv) {
  const opts = {
    list: false,
    help: false,
    serve: false,
    port: 0,
    scene: "plot2d-9curves-fresh",
    action: null,
    theme: "light",
    windowWidth: 1050,
    windowHeight: 900,
    cardWidth: null,
    dpr: 1,
    locale: "en",
    fontScale: 1,
    state: "both",
    settleMs: 3500,
    outDir: null,
    screenshot: true,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--list") opts.list = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--serve") opts.serve = true;
    else if (arg === "--no-screenshot") opts.screenshot = false;
    else if (arg === "--scene") opts.scene = argv[++i];
    else if (arg === "--action") opts.action = argv[++i];
    else if (arg === "--theme") opts.theme = argv[++i];
    else if (arg === "--window-width" || arg === "--width") opts.windowWidth = Number(argv[++i]);
    else if (arg === "--window-height") opts.windowHeight = Number(argv[++i]);
    else if (arg === "--card-width") opts.cardWidth = Number(argv[++i]);
    else if (arg === "--dpr") opts.dpr = Number(argv[++i]);
    else if (arg === "--locale") opts.locale = argv[++i];
    else if (arg === "--font-scale") opts.fontScale = Number(argv[++i]);
    else if (arg === "--state") opts.state = argv[++i];
    else if (arg === "--settle-ms") opts.settleMs = Number(argv[++i]);
    else if (arg === "--out") opts.outDir = argv[++i];
    else if (arg === "--port") opts.port = Number(argv[++i]);
    else throw new Error(`Unknown option: ${arg}`);
  }

  if (opts.cardWidth === null) {
    opts.cardWidth = opts.windowWidth <= 420 ? Math.max(280, opts.windowWidth - 18) : 395;
  }
  if (opts.theme !== "light" && opts.theme !== "dark") {
    throw new Error(`Invalid --theme "${opts.theme}". Expected "light" or "dark".`);
  }
  if (!["initial", "stable", "both"].includes(opts.state)) {
    throw new Error(`Invalid --state "${opts.state}". Expected "initial", "stable", or "both".`);
  }
  return opts;
}

function buildHtmlPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>FastViz S0 Unstyled-Override Review Harness</title>
  <link rel="stylesheet" href="/styles.css" />
  <style>
    /* Authentic Obsidian theme tokens only — zero overrides of .fastviz* rules */
    body.theme-light {
      --background-primary: #ffffff;
      --background-primary-alt: #f8fafc;
      --background-secondary: #f1f5f9;
      --background-modifier-border: #e2e8f0;
      --background-modifier-hover: rgba(15, 23, 42, 0.06);
      --background-modifier-error: #dc2626;
      --text-normal: #1e293b;
      --text-muted: #64748b;
      --text-faint: #94a3b8;
      --text-on-accent: #ffffff;
      --text-error: #dc2626;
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
      --background-modifier-error: #f87171;
      --text-normal: #e2e8f0;
      --text-muted: #94a3b8;
      --text-faint: #64748b;
      --text-on-accent: #ffffff;
      --text-error: #f87171;
      --interactive-accent: #38bdf8;
      --font-interface: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif;
      --font-monospace: ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace;
      background: #141923;
      color: var(--text-normal);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: var(--font-interface);
      -webkit-font-smoothing: antialiased;
    }
    #review-root {
      padding: 8px;
      display: flex;
      justify-content: flex-start;
      align-items: flex-start;
    }
    .fv-review-slot {
      min-width: 0;
      flex: 0 0 auto;
    }
  </style>
</head>
<body class="theme-light">
  <div id="review-root"></div>
  <script type="module" src="/bundle.js"></script>
</body>
</html>`;
}

export async function buildHarnessBundle() {
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, "scripts", "review", "harnessEntry.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    define: {
      __FASTVIZ_DEV__: "false",
    },
  });
  return result.outputFiles[0].text;
}

export function startReviewServer(bundleCode, listenPort = 0) {
  const stylesCss = readFileSync(path.join(ROOT, "styles.css"), "utf8");
  const html = buildHtmlPage();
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
    server.listen(listenPort, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function runCapture(opts) {
  const chromePath = findChromeBinary();
  if (!chromePath) {
    console.error("[review] Chrome/Chromium not found; marking browser capture as unverified (未验).");
    process.exitCode = 2;
    return;
  }

  const outDir = opts.outDir ?? path.join(os.tmpdir(), "fastviz-review-out");
  mkdirSync(outDir, { recursive: true });

  const bundleCode = await buildHarnessBundle();
  const { server, port } = await startReviewServer(bundleCode, 0);
  const chrome = await launchHeadlessChrome(chromePath, {
    windowWidth: opts.windowWidth,
    windowHeight: opts.windowHeight,
    dpr: opts.dpr,
    enableWebGL: false,
  });

  const consoleErrors = [];
  const pageErrors = [];
  let cdp = null;

  try {
    const wsUrl = await getPageWsUrl(chrome.debugPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    cdp.on("Runtime.consoleAPICalled", (params) => {
      if (params.type === "error" || params.type === "warning") {
        const text = (params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ");
        consoleErrors.push({ type: params.type, text });
      }
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      const details = params.exceptionDetails;
      pageErrors.push(details?.exception?.description ?? details?.text ?? "Unknown page exception");
    });

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: opts.windowWidth,
      height: opts.windowHeight,
      deviceScaleFactor: opts.dpr,
      mobile: false,
    });

    const loaded = cdp.waitForEvent("Page.loadEventFired");
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await loaded;

    const initRes = await cdp.send("Runtime.evaluate", {
      expression: `new Promise((resolve, reject) => {
        const start = Date.now();
        (function poll() {
          if (typeof window.__mountReviewScene === "function") return resolve(true);
          if (Date.now() - start > 10000) return reject(new Error("Review harness did not initialize"));
          setTimeout(poll, 25);
        })();
      })`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (initRes.exceptionDetails) {
      throw new Error(`Harness init failed: ${initRes.exceptionDetails.text}`);
    }

    const mountRes = await cdp.send("Runtime.evaluate", {
      expression: `window.__mountReviewScene(${JSON.stringify({
        sceneId: opts.scene,
        theme: opts.theme,
        cardWidth: opts.cardWidth,
        locale: opts.locale,
        fontScale: opts.fontScale,
      })})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (mountRes.exceptionDetails) {
      const desc = mountRes.exceptionDetails.exception?.description ?? mountRes.exceptionDetails.text;
      throw new Error(`Mount failed: ${desc}`);
    }

    const initialData = mountRes.result.value;
    const captures = {};

    const captureState = async (stateName, inspectData) => {
      const box = inspectData.slotRect;
      const vpH = Math.max(opts.windowHeight, Math.ceil(box.y + box.height + 32));
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: opts.windowWidth,
        height: vpH,
        deviceScaleFactor: opts.dpr,
        mobile: false,
      });
      let screenshotPath = null;
      if (opts.screenshot) {
        const filename = formatScreenshotName({
          scene: opts.scene,
          theme: opts.theme,
          width: opts.cardWidth,
          dpr: opts.dpr,
          backend: initialData.backend,
          state: stateName,
        });
        screenshotPath = path.join(outDir, filename);
        const shot = await cdp.send("Page.captureScreenshot", {
          format: "png",
          fromSurface: true,
          clip: {
            x: Math.max(0, box.x - 4),
            y: Math.max(0, box.y - 4),
            width: Math.min(opts.windowWidth, box.width + 8),
            height: box.height + 8,
            scale: 1,
          },
        });
        writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
      }
      captures[stateName] = {
        screenshotPath,
        slotRect: inspectData.slotRect,
        metrics: inspectData.metrics,
      };
    };

    if (opts.state === "initial" || opts.state === "both") {
      await captureState("initial", initialData);
    }

    if (opts.action) {
      const actionRes = await cdp.send("Runtime.evaluate", {
        expression: `window.__runReviewAction(${JSON.stringify(opts.action)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (actionRes.exceptionDetails) {
        const desc = actionRes.exceptionDetails.exception?.description ?? actionRes.exceptionDetails.text;
        throw new Error(`Action ${opts.action} failed: ${desc}`);
      }
      await captureState(`after-${opts.action}`, actionRes.result.value);
    }

    if (opts.state === "stable" || opts.state === "both") {
      await new Promise((r) => setTimeout(r, opts.settleMs));
      const stableRes = await cdp.send("Runtime.evaluate", {
        expression: "window.__inspectReviewScene()",
        awaitPromise: true,
        returnByValue: true,
      });
      if (stableRes.exceptionDetails) {
        throw new Error(`Stable inspect failed: ${stableRes.exceptionDetails.text}`);
      }
      await captureState("stable", stableRes.result.value);
    }

    const report = {
      environment: {
        headless: true,
        chromePath,
        platform: process.platform,
        nodeVersion: process.version,
        windowWidth: opts.windowWidth,
        cardWidth: opts.cardWidth,
        dpr: opts.dpr,
        theme: opts.theme,
        locale: opts.locale,
        fontScale: opts.fontScale,
      },
      sceneId: opts.scene,
      action: opts.action,
      backend: initialData.backend,
      resolvedTheme: initialData.theme,
      consoleErrors,
      pageErrors,
      captures,
    };

    const reportPath = path.join(
      outDir,
      `${opts.scene}-${opts.theme}-w${opts.cardWidth}-dpr${opts.dpr}-report.json`,
    );
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ reportPath, ...report }, null, 2));
  } finally {
    cdp?.close();
    await chrome.close();
    await new Promise((r) => server.close(() => r()));
  }
}

async function runServe(opts) {
  const bundleCode = await buildHarnessBundle();
  const { server, port } = await startReviewServer(bundleCode, opts.port);
  console.log(`[review] Interactive server listening at http://127.0.0.1:${port}/`);
  console.log("[review] Open DevTools console and call window.__mountReviewScene({ sceneId: 'plot2d-9curves-fresh', theme: 'light', cardWidth: 395, locale: 'en', fontScale: 1 })");
  console.log("[review] Press Ctrl-C to stop.");
  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(formatHelpText());
    return;
  }
  if (opts.list) {
    for (const s of REVIEW_SCENES_META) {
      console.log(`${s.id}\t(${s.backend})\t${s.description}`);
    }
    return;
  }
  if (opts.serve) {
    await runServe(opts);
    return;
  }
  await runCapture(opts);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error("[review] FAILED:", err);
    process.exit(1);
  });
}
