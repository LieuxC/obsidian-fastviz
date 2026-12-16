import esbuild from "esbuild";
import { builtinModules } from "node:module";

const nodeBuiltins = [...new Set([
  ...builtinModules,
  ...builtinModules.map((mod) => (mod.startsWith("node:") ? mod : `node:${mod}`)),
])];

const prod = process.argv[2] === "production";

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
  define: { __FASTVIZ_DEV__: prod ? "false" : "true" },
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
