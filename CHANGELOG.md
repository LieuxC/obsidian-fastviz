# Changelog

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
