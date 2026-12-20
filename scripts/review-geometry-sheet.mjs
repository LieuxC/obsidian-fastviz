#!/usr/bin/env node
/**
 * FastViz S0.3b automated geometry checker & human review sheet generator.
 *
 * Runs a representative coverage matrix across:
 *   widths: 320, 360, 395, 600, 900 CSS px
 *   themes: light, dark
 *   DPR: 1, 2
 *   locales & font scale: en, zh, 150% font
 *   states: initial, stable
 * plus a 2-round repeatability verification on key baseline scenes.
 *
 * Usage:
 *   node scripts/review-geometry-sheet.mjs --out /tmp/fv-s0-3b
 */
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { CdpClient, findChromeBinary, formatScreenshotName, getPageWsUrl, launchHeadlessChrome } from "./review/cdp.mjs";
import { buildHarnessBundle, startReviewServer } from "./review-fastviz.mjs";
import { buildManualReviewChecklist, evaluateGeometryChecks } from "./review/geometryCheck.mjs";

export const DEFAULT_COVERAGE_SAMPLES = [
  // Known defect 1: 9-curve legend occlusion & toolbar wrap at 395px wide window
  { caseId: "defect-legend-395-light", scene: "plot2d-9curves-fresh", theme: "light", windowWidth: 1050, cardWidth: 395, dpr: 1, locale: "en", fontScale: 1, state: "stable", settleMs: 3500 },
  { caseId: "defect-legend-395-dark-dpr2", scene: "plot2d-9curves-fresh", theme: "dark", windowWidth: 1050, cardWidth: 395, dpr: 2, locale: "en", fontScale: 1, state: "initial", settleMs: 0 },
  // Known defect 2: 32-bit bitfield bit-number shrinkage at 360px / 342px narrow panel
  { caseId: "defect-bitfield-360-light", scene: "mem-bitfield-32", theme: "light", windowWidth: 360, cardWidth: 342, dpr: 1, locale: "en", fontScale: 1, state: "initial", settleMs: 0 },
  // Ultra-narrow 320px panel with Chinese locale
  { caseId: "narrow-320-zh-tree", scene: "tree-long-zh", theme: "dark", windowWidth: 320, cardWidth: 304, dpr: 1, locale: "zh", fontScale: 1, state: "initial", settleMs: 0 },
  // 150% font scale sample (600px panel, zh)
  { caseId: "font150-600-zh-matrix", scene: "matrix-two-ranges", theme: "light", windowWidth: 600, cardWidth: 584, dpr: 1, locale: "zh", fontScale: 1.5, state: "initial", settleMs: 0 },
  // Initial hint vs x-axis tick check
  { caseId: "hint-360-calculus", scene: "plot2d-calculus-field", theme: "light", windowWidth: 360, cardWidth: 342, dpr: 1, locale: "en", fontScale: 1, state: "initial", settleMs: 0 },
  // Clean unoccluded controls (600px & 900px stable single-curve plot)
  { caseId: "control-clean-600-light", scene: "plot2d-1curve", theme: "light", windowWidth: 600, cardWidth: 584, dpr: 1, locale: "en", fontScale: 1, state: "stable", settleMs: 3500 },
  { caseId: "control-clean-900-dark-dpr2", scene: "plot2d-1curve", theme: "dark", windowWidth: 900, cardWidth: 884, dpr: 2, locale: "en", fontScale: 1, state: "stable", settleMs: 3500 },
];

function parseSheetArgs(argv) {
  const opts = { outDir: path.join(os.tmpdir(), "fastviz-s0-3b") };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out") opts.outDir = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log("Usage: node scripts/review-geometry-sheet.mjs --out <dir>");
      process.exit(0);
    }
  }
  return opts;
}

async function runSingleSample(cdp, sample, outDir, saveScreenshot = true) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: sample.windowWidth,
    height: 900,
    deviceScaleFactor: sample.dpr,
    mobile: false,
  });

  const mountRes = await cdp.send("Runtime.evaluate", {
    expression: `window.__mountReviewScene(${JSON.stringify({
      sceneId: sample.scene,
      theme: sample.theme,
      cardWidth: sample.cardWidth,
      locale: sample.locale,
      fontScale: sample.fontScale,
    })})`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (mountRes.exceptionDetails) {
    throw new Error(`Mount ${sample.caseId} failed: ${mountRes.exceptionDetails.exception?.description ?? mountRes.exceptionDetails.text}`);
  }
  const initialData = mountRes.result.value;

  let targetData = initialData;
  if (sample.state === "stable") {
    await new Promise((r) => setTimeout(r, sample.settleMs ?? 3500));
    const stableRes = await cdp.send("Runtime.evaluate", {
      expression: "window.__inspectReviewScene()",
      awaitPromise: true,
      returnByValue: true,
    });
    if (stableRes.exceptionDetails) {
      throw new Error(`Stable inspect ${sample.caseId} failed: ${stableRes.exceptionDetails.text}`);
    }
    targetData = stableRes.result.value;
  }

  let screenshotPath = null;
  if (saveScreenshot) {
    const box = targetData.slotRect;
    const vpH = Math.max(900, Math.ceil(box.y + box.height + 32));
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: sample.windowWidth,
      height: vpH,
      deviceScaleFactor: sample.dpr,
      mobile: false,
    });
    const filename = formatScreenshotName({
      scene: `${sample.scene}-${sample.locale}-f${Math.round(sample.fontScale * 100)}`,
      theme: sample.theme,
      width: sample.cardWidth,
      dpr: sample.dpr,
      backend: initialData.backend,
      state: sample.state,
    });
    screenshotPath = path.join(outDir, filename);
    const shot = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      clip: {
        x: Math.max(0, box.x - 4),
        y: Math.max(0, box.y - 4),
        width: Math.min(sample.windowWidth, box.width + 8),
        height: box.height + 8,
        scale: 1,
      },
    });
    writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
  }

  const geometry = evaluateGeometryChecks(targetData.metrics);
  return {
    ...sample,
    backend: initialData.backend,
    screenshotPath,
    slotRect: targetData.slotRect,
    metricsSummary: {
      cardRect: targetData.metrics.cardRect,
      legendRect: targetData.metrics.legendRect,
      toolbarRowCount: targetData.metrics.toolbarRowCount,
      minSvgFontPx: targetData.metrics.minSvgFontPx,
      hintVisible: targetData.metrics.hint?.visible ?? false,
      horizontalOverflowPx: targetData.metrics.horizontalOverflowPx,
      svgTextCount: targetData.metrics.svgTextCount,
    },
    geometry,
  };
}

async function main() {
  const opts = parseSheetArgs(process.argv.slice(2));
  const chromePath = findChromeBinary();
  if (!chromePath) {
    console.error("[geometry-sheet] Chrome/Chromium not found; marking unverified (未验).");
    process.exitCode = 2;
    return;
  }

  mkdirSync(opts.outDir, { recursive: true });
  const bundleCode = await buildHarnessBundle();
  const { server, port } = await startReviewServer(bundleCode, 0);
  const chrome = await launchHeadlessChrome(chromePath, {
    windowWidth: 1050,
    windowHeight: 900,
    dpr: 1,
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
      if (params.type === "error") {
        consoleErrors.push((params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      pageErrors.push(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? "Unknown");
    });

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    const loaded = cdp.waitForEvent("Page.loadEventFired");
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await loaded;

    await cdp.send("Runtime.evaluate", {
      expression: `new Promise((resolve, reject) => {
        const start = Date.now();
        (function poll() {
          if (typeof window.__mountReviewScene === "function") return resolve(true);
          if (Date.now() - start > 10000) return reject(new Error("Harness init timeout"));
          setTimeout(poll, 25);
        })();
      })`,
      awaitPromise: true,
      returnByValue: true,
    });

    const samples = [];
    for (const sample of DEFAULT_COVERAGE_SAMPLES) {
      samples.push(await runSingleSample(cdp, sample, opts.outDir, true));
    }

    // Round 2 repeatability verification on key defect + clean control cases
    const repeatTargets = [
      DEFAULT_COVERAGE_SAMPLES[0], // defect-legend-395-light
      DEFAULT_COVERAGE_SAMPLES[2], // defect-bitfield-360-light
      DEFAULT_COVERAGE_SAMPLES[6], // control-clean-600-light
    ];
    const round2 = [];
    for (const sample of repeatTargets) {
      round2.push(await runSingleSample(cdp, sample, opts.outDir, false));
    }
    const repeatabilityMatches = repeatTargets.map((target, idx) => {
      const r1 = samples.find((s) => s.caseId === target.caseId);
      const r2 = round2[idx];
      return {
        caseId: target.caseId,
        metricsEqual: JSON.stringify(r1.metricsSummary) === JSON.stringify(r2.metricsSummary),
        geometryEqual: JSON.stringify(r1.geometry) === JSON.stringify(r2.geometry),
      };
    });

    const report = {
      generatedAt: new Date().toISOString(),
      environment: {
        headless: true,
        chromePath,
        platform: process.platform,
        nodeVersion: process.version,
      },
      totalConsoleErrors: consoleErrors.length,
      totalPageErrors: pageErrors.length,
      consoleErrors,
      pageErrors,
      repeatability: {
        identical: repeatabilityMatches.every((m) => m.metricsEqual && m.geometryEqual),
        cases: repeatabilityMatches,
      },
      samples,
    };

    const jsonPath = path.join(opts.outDir, "geometry-report.json");
    const checklistPath = path.join(opts.outDir, "manual-review-checklist.md");
    writeFileSync(jsonPath, JSON.stringify(report, null, 2));
    writeFileSync(checklistPath, buildManualReviewChecklist(report));

    console.log(JSON.stringify({
      jsonPath,
      checklistPath,
      repeatability: report.repeatability,
      totalConsoleErrors: report.totalConsoleErrors,
      totalPageErrors: report.totalPageErrors,
      summary: samples.map((s) => ({
        caseId: s.caseId,
        passed: s.geometry.passed,
        fails: s.geometry.findings.filter((f) => f.status === "fail").map((f) => f.checkId),
        warns: s.geometry.findings.filter((f) => f.status === "warn").map((f) => f.checkId),
        minSvgFontPx: s.metricsSummary.minSvgFontPx,
      })),
    }, null, 2));
  } finally {
    cdp?.close();
    await chrome.close();
    await new Promise((r) => server.close(() => r()));
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.error("[geometry-sheet] FAILED:", err);
    process.exit(1);
  });
}
