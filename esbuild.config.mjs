import esbuild from "esbuild";
import { builtinModules } from "node:module";

const nodeBuiltins = [...new Set([
  ...builtinModules,
  ...builtinModules.map((mod) => (mod.startsWith("node:") ? mod : `node:${mod}`)),
])];

const prod = process.argv[2] === "production";

async function buildWorkerCode() {
  const result = await esbuild.build({
    entryPoints: ["src/core/runtime/samplingWorkerEntry.ts"],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2020",
    treeShaking: true,
    minify: prod,
  });
  const output = result.outputFiles[0];
  if (!output) throw new Error("Failed to bundle sampling worker.");
  return output.text;
}

const workerCode = await buildWorkerCode();
if (prod) {
  console.log(`sampling worker size: ${(Buffer.byteLength(workerCode, "utf8") / 1024).toFixed(1)} KB`);
}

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
    __FASTVIZ_WORKER_CODE__: JSON.stringify(workerCode),
  },
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
  metafile: true,
});

if (prod) {
  const result = await ctx.rebuild();
  const bytes = Object.values(result.metafile.outputs)[0].bytes;
  console.log(`main.js size: ${(bytes / 1024).toFixed(0)} KB`);
  if (bytes > 1.5 * 1024 * 1024) {
    console.error("main.js 超过 1.5MB 预算");
    process.exit(1);
  }
  await ctx.dispose();
} else {
  await ctx.watch();
}
