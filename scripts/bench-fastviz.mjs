#!/usr/bin/env node
/**
 * FastViz S9.1b Reproducible Microbenchmark & Long-Note Benchmark CLI.
 *
 * Usage:
 *   node scripts/bench-fastviz.mjs --suite all --out /tmp/fastviz-bench
 *   node scripts/bench-fastviz.mjs --suite node --out /tmp/fastviz-bench
 *   node scripts/bench-fastviz.mjs --suite browser --out /tmp/fastviz-bench
 *   node scripts/bench-fastviz.mjs --suite long-note --rounds 3 --out /tmp/fastviz-bench
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { CdpClient, findChromeBinary, getPageWsUrl, launchHeadlessChrome } from "./review/cdp.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = { suite: "all", rounds: 3, outDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--suite") opts.suite = argv[++i];
    else if (a === "--rounds") opts.rounds = Math.max(1, Number(argv[++i]) || 3);
    else if (a === "--out") opts.outDir = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log("Usage: node scripts/bench-fastviz.mjs [--suite all|node|browser|long-note] [--rounds 3] [--out <dir>]");
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function runNodeMicrobenchmarks() {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "fastviz-node-bench-"));
  const outFile = path.join(tmpDir, "nodeBench.mjs");
  try {
    await esbuild.build({
      stdin: {
        contents: `
          export { parsePlot2D } from "./src/core/config/plot2dConfig";
          export { samplePlot2D } from "./src/core/runtime/plotModel";
          export { simulateFsm } from "./src/templates/ds/fsmSimulator";
        `,
        resolveDir: ROOT,
        loader: "ts",
      },
      bundle: true,
      format: "esm",
      platform: "node",
      target: "es2020",
      outfile: outFile,
      define: { __FASTVIZ_DEV__: "false" },
    });
    const mod = await import(pathToFileURL(outFile).href);

    // 1. 2D implicit sin(3*x)+cos(3*y)=i/6, i=0..k-1, [-10,10], res 180, warmup 4, measure 11
    const plot2dResults = {};
    for (const count of [1, 6]) {
      const implicit = Array.from({ length: count }, (_, i) => ({
        expr: `sin(3*x)+cos(3*y)=${i}/6`,
        resolution: 180,
      }));
      const compiled = mod.parsePlot2D("x: [-10, 10]\nyRange: [-10, 10]\n", () => ({
        implicit,
        x: [-10, 10],
        yRange: [-10, 10],
      }));
      const warmup = 4;
      const runs = 11;
      const samples = [];
      let totalPoints = 0;
      for (let iter = 0; iter < warmup + runs; iter += 1) {
        const t0 = performance.now();
        const data = mod.samplePlot2D(compiled, [], compiled.spec.x, compiled.spec.y);
        const dt = performance.now() - t0;
        totalPoints = data.reduce((acc, c) => acc + c.points.length / 2, 0);
        if (iter >= warmup) samples.push(Number(dt.toFixed(3)));
      }
      plot2dResults[`implicit_${count}`] = {
        curves: count,
        resolution: 180,
        axes: [-10, 10],
        warmup,
        runs,
        totalPoints,
        medianMs: Number(median(samples).toFixed(3)),
        rawMs: samples,
      };
    }

    // 2. FSM single state a self-loop, input "a".repeat(n), warmup 2, measure 7
    const fsmSpec = {
      type: "fsm",
      title: "bench",
      nodes: [{ id: "a", label: "a" }],
      edges: [{ from: "a", to: "a", label: "a" }],
      startState: "a",
      acceptStates: ["a"],
      directed: true,
    };
    const fsmResults = {};
    for (const len of [128, 512, 1024, 2048]) {
      const input = "a".repeat(len);
      const warmup = 2;
      const runs = 7;
      const samples = [];
      let verified = false;
      for (let iter = 0; iter < warmup + runs; iter += 1) {
        const t0 = performance.now();
        const res = mod.simulateFsm(fsmSpec, input, "zh");
        const dt = performance.now() - t0;
        if (iter === 0) {
          verified = res.accepted === true
            && res.steps.length === len + 1
            && res.steps.every((st, idx) =>
              st.activeStates.length === 1
              && st.activeStates[0] === "a"
              && (idx === 0 ? st.traversedEdges.length === 0 : (st.traversedEdges.length === 1 && st.traversedEdges[0][0] === "a" && st.traversedEdges[0][1] === "a"))
              && (idx === len ? st.verdict === "accepted" : st.verdict === "running"),
            );
          if (!verified) throw new Error(`FSM verification failed at len=${len}`);
        }
        if (iter >= warmup) samples.push(Number(dt.toFixed(3)));
      }
      fsmResults[`len_${len}`] = {
        length: len,
        warmup,
        runs,
        verified,
        medianMs: Number(median(samples).toFixed(3)),
        rawMs: samples,
      };
    }

    return { plot2dImplicit: plot2dResults, fsm: fsmResults };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runBrowserBenchmarks({ runStatic3D, runLongNote, rounds }) {
  const chromePath = findChromeBinary();
  if (!chromePath) {
    return { unavailable: true, reason: "Chrome/Chromium binary not found" };
  }
  const bundleResult = await esbuild.build({
    entryPoints: [path.join(ROOT, "scripts/review/benchBrowserEntry.ts")],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2020",
    minify: true,
    define: { __FASTVIZ_DEV__: "false" },
  });
  const jsCode = bundleResult.outputFiles[0].text;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>FastViz Bench</title></head><body><script src="/bench.js"></script></body></html>`;

  const server = http.createServer((req, res) => {
    if (req.url === "/bench.js") {
      res.writeHead(200, { "Content-Type": "application/javascript" });
      res.end(jsCode);
    } else {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();

  let chrome = null;
  let cdp = null;
  try {
    chrome = await launchHeadlessChrome(chromePath, {
      windowWidth: 800,
      windowHeight: 420,
      dpr: 1,
      enableWebGL: false,
    });
    const wsUrl = await getPageWsUrl(chrome.debugPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    const loaded = cdp.waitForEvent("Page.loadEventFired", 15_000);
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await loaded;

    const out = { environment: { chromePath, width: 800, height: 420, dpr: 1, gpu: "disabled" } };
    if (runStatic3D) {
      const evalRes = await cdp.send("Runtime.evaluate", {
        expression: "JSON.stringify(window.__fastvizBench.runStatic3DWorkloads())",
        returnByValue: true,
      });
      if (evalRes.exceptionDetails) {
        throw new Error(`Browser static3D error: ${JSON.stringify(evalRes.exceptionDetails)}`);
      }
      out.static3d = JSON.parse(evalRes.result.value);
    }
    if (runLongNote) {
      const evalRes = await cdp.send("Runtime.evaluate", {
        expression: `JSON.stringify(window.__fastvizBench.runLongNoteBrowserBenchmark([1, 10, 30], ${rounds}))`,
        returnByValue: true,
      });
      if (evalRes.exceptionDetails) {
        throw new Error(`Browser long-note error: ${JSON.stringify(evalRes.exceptionDetails)}`);
      }
      out.longNote = JSON.parse(evalRes.result.value);
    }
    return out;
  } finally {
    if (cdp) {
      try { cdp.close(); } catch { /* ignore */ }
    }
    if (chrome) await chrome.close();
    await new Promise((r) => server.close(r));
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const report = {
    timestamp: new Date().toISOString(),
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    command: `node scripts/bench-fastviz.mjs ${process.argv.slice(2).join(" ")}`.trim(),
    suite: opts.suite,
    unavailableHosts: ["Obsidian Desktop Electron Host", "Obsidian Mobile iOS/Android Host"],
  };

  if (opts.suite === "all" || opts.suite === "node") {
    report.node = await runNodeMicrobenchmarks();
  }
  if (opts.suite === "all" || opts.suite === "browser" || opts.suite === "long-note") {
    report.browser = await runBrowserBenchmarks({
      runStatic3D: opts.suite === "all" || opts.suite === "browser",
      runLongNote: opts.suite === "all" || opts.suite === "long-note",
      rounds: opts.rounds,
    });
  }

  const json = JSON.stringify(report, null, 2);
  if (opts.outDir) {
    mkdirSync(opts.outDir, { recursive: true });
    const outPath = path.join(opts.outDir, "bench-report.json");
    writeFileSync(outPath, `${json}\n`, "utf8");
    console.log(`Report written to ${outPath}`);
  }
  console.log(json);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
