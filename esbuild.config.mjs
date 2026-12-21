import esbuild from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { builtinModules } from "node:module";
import { checkBundleSizeBytes } from "./scripts/check-bundle-size.mjs";

const nodeBuiltins = [...new Set([
  ...builtinModules,
  ...builtinModules.map((mod) => (mod.startsWith("node:") ? mod : `node:${mod}`)),
])];

const prod = process.argv[2] === "production";
const workerEntry = path.resolve("src/core/runtime/samplingWorkerEntry.ts");
const workerPoolSuffix = path.normalize("src/core/runtime/samplingWorkerPool.ts");
const WORKER_EXPR = /return\s+typeof\s+__FASTVIZ_WORKER_CODE__\s*===\s*"string"\s*\?\s*__FASTVIZ_WORKER_CODE__\s*:\s*"";/;

let lastWorkerBytes = 0;

async function buildWorkerBundle() {
  const result = await esbuild.build({
    entryPoints: [workerEntry],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2020",
    treeShaking: true,
    minify: prod,
    charset: "utf8",
    legalComments: "none",
    metafile: true,
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error("Failed to bundle sampling worker.");
  const watchFiles = Object.keys(result.metafile.inputs).map((file) => path.resolve(file));
  if (!watchFiles.includes(workerEntry)) watchFiles.push(workerEntry);
  const rawBytes = Buffer.byteLength(output.text, "utf8");
  const embedded = prod
    ? `gz:${zlib.gzipSync(output.text, { level: 9 }).toString("base64")}`
    : output.text;
  lastWorkerBytes = Buffer.byteLength(embedded, "utf8");
  return { code: embedded, watchFiles, bytes: lastWorkerBytes, rawBytes };
}

/**
 * Rebuilds the embedded sampling worker whenever any of its transitive dependencies change.
 * Uses esbuild's onLoad watchFiles graph so watch mode stays consistent without restarting.
 */
const samplingWorkerInjectPlugin = {
  name: "fastviz-sampling-worker-inject",
  setup(build) {
    let lastKnownWatchFiles = [workerEntry];
    build.onLoad({ filter: /samplingWorkerPool\.ts$/ }, async (args) => {
      if (!path.normalize(args.path).endsWith(workerPoolSuffix)) return null;
      const source = await fs.readFile(args.path, "utf8");
      if (!WORKER_EXPR.test(source)) {
        throw new Error(`Expected __FASTVIZ_WORKER_CODE__ injection site in ${args.path}.`);
      }
      try {
        const worker = await buildWorkerBundle();
        lastKnownWatchFiles = worker.watchFiles;
        const replaced = source.replace(WORKER_EXPR, () => `return ${JSON.stringify(worker.code)};`);
        return {
          contents: replaced,
          loader: "ts",
          watchFiles: worker.watchFiles,
        };
      } catch (error) {
        return {
          errors: [{
            text: `Failed to bundle sampling worker: ${error instanceof Error ? error.message : String(error)}`,
          }],
          watchFiles: lastKnownWatchFiles,
        };
      }
    });
  },
};

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian", "electron",
    "@codemirror/autocomplete", "@codemirror/collab", "@codemirror/commands",
    "@codemirror/language", "@codemirror/lint", "@codemirror/search",
    "@codemirror/state", "@codemirror/view",
    "@lezer/common", "@lezer/highlight", "@lezer/lr",
    ...nodeBuiltins,
  ],
  format: "cjs",
  target: "es2020",
  define: {
    __FASTVIZ_DEV__: prod ? "false" : "true",
  },
  plugins: [samplingWorkerInjectPlugin],
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  charset: "utf8",
  legalComments: "none",
  outfile: "main.js",
  metafile: true,
});

if (prod) {
  const result = await ctx.rebuild();
  const bytes = Object.values(result.metafile.outputs)[0].bytes;
  const check = checkBundleSizeBytes(bytes, {
    label: "main.js",
    workerBytes: lastWorkerBytes,
  });
  await ctx.dispose();
  if (check.ok) {
    console.log(check.message);
  } else {
    console.error(check.message);
    process.exit(1);
  }
} else {
  await ctx.watch();
}
