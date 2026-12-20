# Changelog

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
