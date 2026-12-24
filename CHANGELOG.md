# Changelog

## 0.2.0

- **`.fastviz` Asset Architecture & Zero-Pollution Embeds**:
  - Introduced plain-text `.fastviz` YAML asset files (`schemaVersion: 1`) with native `![[path.fastviz]]` and `![[path.fastviz|width]]` embed rendering (`obsidian/fastvizEmbed.ts`, `obsidian/fastvizFileView.ts`), standalone `TextFileView` canvas, and conflict-safe disk persistence.
  - Added pure document model, starters, edit session, and expression-to-LaTeX modules (`src/core/config/document.ts`, `src/core/config/starters.ts`, `src/core/state/editSession.ts`, `src/core/expr/toLatex.ts`).
- **Studio Right-Sidebar Inspector & Floating Preview**:
  - Added `fastviz-inspector` sidebar view with Guided Form tab, live bidirectional Source YAML tab, and File & Refs tab (copy embed links, open canvas, rename with backlink updates, jump to referencing notes), plus 150 ms live preview, undo/redo, and unsaved-change / external-edit guards.
  - Added the **Studio Draft Creator** with 9 category starters and 31 curated presets, plus a desktop liquid-glass detached **Floating Studio Preview** (`obsidian/fastvizFloatingPreview.ts`) with responsive inline fallback on mobile and narrow panes.
  - Added LaTeX formula popovers rendered via Obsidian MathJax (`src/render/ui/formulaPopover.ts`, `obsidian/mathRenderer.ts`).
- **Unified Asset Manager & Legacy Migration**:
  - Added `fastviz-assets` manager (`obsidian/fastvizAssetManager.ts`) with live Total/Orphan/Invalid stats, search, scope/type/group/sort filters, collapsible groups, pagination, overflow menu actions, orphan cleanup, and debounced vault auto-sync.
  - Added current-note and vault-wide legacy code-block migration (`obsidian/fastvizMigration.ts`) with preview validation and safe in-place replacement to `![[...]]`, plus settings toggles for generic (`plot`/`plot3d`) and prefixed legacy fences.
- **3D Rendering, Icons & Documentation**:
  - Added Marching Triangles floor contour projection for implicit 3D meshes (`src/render/floorContour.ts`), improved 3D materials/surface geometry/software painter, and introduced the Prism Wave icon (`docs/assets/fastviz-icon.svg`, `docs/assets/fastviz-icon.png`, `obsidian/fastvizIcons.ts`).
  - Removed unused `src/templates/matrix/transformLabelLayout.ts`, updated `README.md` / `README.zh-CN.md` and `src/core/i18n.ts`, and added unit tests covering document, edit session, starters, LaTeX conversion, inspector, asset manager, embeds, floating preview, migration, renderer host, and formula popover.
  - Added `@codemirror/state` and `@codemirror/view` to `peerDependencies` and raised the production bundle size budget in `scripts/check-bundle-size.mjs` to `< 1,800,000` bytes.

## 0.1.5

- **CI & Review Scanner Compliance**:
  - Increased Vitest timeouts on ESLint/Stylelint acceptance tests (`obsidianGuidelines.test.ts`) to 30s for reliable CI execution on `ubuntu-latest`.
  - Replaced dynamic `import(specifier)`, triple-slash reference, and extraneous `js-yaml` import in test fixture `fixtures/s0/yamlHelper.ts` with a clean relative ESM bridge (`yamlBridge.mjs` + `yamlBridge.d.mts`).

## 0.1.4

- **Safe Save-to-Block & Original Formatting Preservation**:
  - Separated persistence precision from display tick rounding in `plot` / `plot3d` serialization (`[0, 0.00001]`, `step: 0.00001`, tiny non-zero `iso`, negative values, and `pi` expressions survive repeated saves without truncation; non-finite values fail with explicit field paths).
  - Preserved explicit `colormap` (including explicit defaults) and three-state style/finish override semantics across camera-only and style-change saves.
  - Added pre-save candidate re-parse & field-level semantic validation, byte-preserving atomic section replacement with concurrent-edit conflict protection, protected Venn write-back, offset-based safe partial YAML editing, and an interactive conversion preview dialog (confirm/cancel/copy) for L1-to-L2 or complex YAML blocks.
- **Offline-by-Default HTML Sandbox & Migration Notes**:
  - Changed `sandboxDefaultNetwork` default on fresh installs and missing/invalid settings from `"cdn"` to `"none"` (offline). Existing users with a previously persisted `"cdn"` or `"none"` setting retain their saved preference on upgrade.
  - Fixed `README.md` and `README.zh-CN.md` `fastviz-html` parameter examples to valid object syntax (`freq: {min: 1, max: 8, value: 3, step: 0.5}`, `damping: {type: boolean, value: true}`).
- **Numerical, Geometry & Visual Correctness (S3–S9)**:
  - Fixed axis tick formatting, adaptive Simpson Riemann reference integrals (discontinuity/pole/budget diagnostics), scale-invariant 2×2 matrix rank/eigenvalue analysis, per-block heatmap scales with ≥ 4.5:1 text contrast, and Euler atomic-region area honesty notices with region tables.
  - Added residual-verified implicit edge root finding (2D Marching Squares & 3D Marching Tetrahedra), eliminated Canvas 2D gap bridging on undefined domains, unified camera pitch/distance/target handling, and fixed instance isolation (`compileKey` vs `instanceId` vs versioned frame commits), off-screen playback pausing, incremental FSM simulation, and byte-budgeted shared caching.
  - Polished responsive layouts across 2D, 3D, and all built-in templates (adaptive bitfield row wrapping, external 2D/3D legend bars preventing `z`-axis overlap, unified appearance popover & toolbar, and annotated PNG export / print recovery).
- **Live Host Fix & 3D Scene Rebuild**:
  - Fixed a deferred-sampling WebGL race where `Plot3DController` could auto-activate `Plot3DScene` before the initial Worker sample populated `model.data`, leaving only empty axes (`geometries: 2`). `Plot3DController` now defers auto-activation until initial data arrives, and `Plot3DScene.updateData()` cleanly rebuilds mesh/curve/point/vector entries whenever counts mismatch.
  - Moved 3D multi-surface legend chips into the external `.fastviz-legend-bar` below the stage (matching 2D plots) so legends never overlap the `z` axis or surface peaks.
- **Architecture, Engineering & Bundle Budget (S10)**:
  - Extracted pure shared `compilePlot3DSpec`, narrowed `TemplateServices` (decoupled from `src/main.ts`), relocated the pipeline factory into `src/templates/pipeline/`, unified template metadata & capability catalog (`templateCatalog.ts`), and split pure helpers from `transform2dView` and DS/Tree/Venn parsers.
  - Removed all `as unknown as Partial<S>` assertions from `TimelineController`, added structured bilingual error keys/templates (`formatErrorMessage`), added owner-window RAF/timer isolation (`FrameScheduler.requestFor` / `disposeWindow` and `ResourceBag` `TimerHost`).
  - Enabled transitive Worker dependency watching in `esbuild.config.mjs`, unified strict `< 1,536,000`-byte bundle checking across build/CI/release (`scripts/check-bundle-size.mjs`), disabled `passWithNoTests`, added continuous bilingual README & gallery verification tests (`s10ReadmeAndGallery.test.ts`), and reduced production `main.js` size via UTF-8 output + gzip-embedded Worker (`DecompressionStream` decode with safe sync fallback) to **1,521,302 bytes** (14,698 bytes headroom under budget).

## 0.1.3

- **Obsidian Community Plugin Zero-Warning Compliance**: Eliminated all TypeScript unsafe `any` assignments (`@typescript-eslint/no-unsafe-assignment`), redundant type assertions (`@typescript-eslint/no-unnecessary-type-assertion`), useless regex escapes (`no-useless-escape`), and `styles.css` `multicolumn` (`break-inside`) / `!important` review warnings without lint suppressions.
- **Official Dual-Linter & CI Guardrail**: Integrated official type-checked `eslint-plugin-obsidianmd` and `stylelint-config-obsidianmd` with `--max-warnings 0` in `npm run lint`, expanded Vitest compliance tests (`obsidianGuidelines.test.ts`), and added `.github/workflows/ci.yml` for automated push/PR checks.
- **Bilingual 3-Layer Visual README Overhaul**: Rewrote `README.md` and `README.zh-CN.md` with consistent 3-layer documentation (30-Second Quick Start, 9 visual module showcases, and collapsible `<details>` reference drawers) backed by a reproducible `@2x` Headless Chrome preview generator (`scripts/gen-readme-previews.mjs`) covering every visualization domain.

## 0.1.2

- **New Visualization Templates & Code Blocks**: Added dedicated block aliases (`fv-venn`, `fv-tree`, `fv-ds`, `fv-mem`, `fv-matrix`) and unified `@directive` syntax inside `fastviz` blocks covering 2–4 set Venn/Euler & SQL JOIN diagrams, 10 tree variants (Binary, BST, AVL, RB, Trie, Segment, B/B+Tree, Heap), CS data structures & finite state automata (`@fsm`), 64-bit bitfields / IEEE 754 / struct memory alignment / stack-heap diagrams, and block matrices / attention heatmaps / 2D linear transformations (`@transform`).
- **Command Palette Template Gallery**: Added **FastViz: Insert visualization template...** modal to browse and insert curated interactive templates with localized labels (`src/core/i18n.ts`).
- **Advanced 2D Math (`plot`)**: Added polar curves & polar grids, implicit curves (`F(x, y) = c`) via Marching Squares with saddle disambiguation, curve fills, Riemann sums (`left`/`right`/`midpoint`/`trapezoid`) with live error readouts, and vector fields with interactive click-to-drop RK4 streamlines.
- **Desktop & Mobile Support (`isDesktopOnly: false`)**: Enabled mobile support (iOS / iPadOS / Android) with universal pan & zoom, two-finger pinch-to-zoom, scroll-safe tap-to-interact touch guard, zero-latency static 3D orbit, and mobile WebGL/DPR memory protection.
- **Worker Sampling & Modular Rendering**: Added sampling worker pool with fallback (`samplingWorkerPool.ts`), refactored 2D/3D/software renderers into focused modules (`plot2dPrimitives.ts`, `plot2dSnap.ts`, `plot3dHud.ts`, `plot3dScene.ts`, `plot3dStaticOrbit.ts`, `softwareAxes.ts`, `threeSubset.ts`), and added unified PNG Copy/Export services (`exportService.ts`, `vaultFiles.ts`).
- **Tests & Documentation**: Expanded unit and acceptance test suites (including Obsidian guidelines checks), updated English and Chinese READMEs, and updated `manifest.json` description.

## 0.1.1

- **Obsidian 1.13.0 Declarative Settings API**: Migrated `FastVizSettingTab` to `getSettingDefinitions()`, `getControlValue()`, and `setControlValue()` (making all settings searchable in Obsidian's settings search), replaced deprecated `display()`/`setDynamicTooltip()`, and adopted Obsidian's `getLanguage()` and `moment` APIs.
- **Obsidian Plugin Guidelines Compliance**: Raised `minAppVersion` to `1.13.0`, migrated all DOM construction to Obsidian's `createEl` helpers, moved static slider CSS variable defaults into `styles.css`, qualified timers/rAF with `window.*` for popout window compatibility, replaced `builtin-modules` with Node's `node:module`, removed redundant startup `console.log`, and resolved all TypeScript/ESLint review warnings.
- **Release Security**: Added GitHub Artifact Attestations (`actions/attest-build-provenance@v4`) for `main.js` and `styles.css` in the release workflow.

## 0.1.0

- **3D Plots (`plot3d`)**: Explicit, parametric, and implicit marching-cubes isosurfaces, plus 3D curves, points, vectors, interactive parameter sliders/presets, readouts, anti-aliased surface contours, floor contour projections, and 6 orthogonal finishes (`standard`, PBR refractive `glass`, dual-layer wet `jelly`, procedural MatCap `clay`, Gooch `editorial`, and `holo`) with bounded on-demand WebGL pooling.
- **2D Plots (`plot`)**: Adaptive-subdivision SVG curves, parametric plots, 2D vectors & markers, hover snapping, pan/zoom, equal-aspect `1:1` mode, and parameter animation.
- **Sandboxed HTML (`fastviz-html`)**: Isolated `sandbox="allow-scripts"` iframe demos with strict CSP, host parameter controls, theme syncing, disk hot-reload, and PDF export rendering.
- **Pipeline Schedule (`fastviz`)**: Validated JSON trace viewer with isometric/flat SVG topology, dual-layer Canvas timeline, playback, and narrative stepping.
- **Settings & Release Automation**: Grouped bilingual Settings UI with collapsible Advanced & Performance controls, MIT license, switchable EN/ZH-CN READMEs with preview screenshots, and automated GitHub Actions releases for BRAT and Obsidian Community Plugins.
