<p align="center">
  <img src="docs/assets/fastviz-icon.svg" alt="FastViz Prism Wave icon" width="96" height="96" />
</p>

# FastViz

**English** | [简体中文](README.zh-CN.md)

[![Release 0.2.0](https://img.shields.io/badge/release-0.2.0-0284c7)](https://github.com/LieuxC/obsidian-fastviz/releases)
[![Obsidian 1.13.0+](https://img.shields.io/badge/obsidian-1.13.0%2B-7c3aed)](https://obsidian.md)
[![Desktop & Mobile](https://img.shields.io/badge/platform-Desktop%20%26%20Mobile-10b981)](#quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569)](LICENSE)

Interactive 2D/3D math plots, Venn & Euler diagrams, trees & CS data structures, finite state automata, bitfields & struct memory alignment, matrices & 2D linear transformations, sandboxed HTML micro-experiments, and pipeline parallel schedules — powered by **clean `.fastviz` asset files, zero-pollution `![[...]]` embeds, a Studio right-sidebar Inspector, and a unified Asset Manager**.

![FastViz Overview](docs/assets/preview-hero-overview.png)

## Contents

- [Core Philosophy](#core-philosophy)
- [Quick Start](#quick-start)
- [Studio Inspector & Asset Manager](#studio-inspector--asset-manager)
- [Migrating Legacy Code Blocks](#migrating-legacy-code-blocks)
- [Visualization Types & Capabilities](#visualization-types--capabilities)
- [Domain Examples](#domain-examples)
- [Commands & Settings](#commands--settings)
- [Math Expression Syntax](#math-expression-syntax)
- [Installation](#installation)
- [Development & Verification](#development--verification)
- [License](#license)

---

## Core Philosophy

Technical notes shouldn't be polluted by 60-line YAML blocks or sidecar screenshots.

- **Zero-Pollution Notes**: Embed visualizations with standard Obsidian wikilinks — `![[FastViz/fermi-surface.fastviz]]` (supports `|600` width control). Markdown files stay readable and clean in every editor.
- **Single Source of Truth**: Every config, palette, height, title, tag, and spec lives in a plain-text `.fastviz` YAML file. Saving **never** writes sidecar `.svg`/`.png` files; static images are generated only when you click **Copy** or **Export**.
- **View & Edit Separation**: Notes focus on rendering and interaction; editing happens inside the right-sidebar **Studio Inspector** with **150 ms live in-memory preview**, undo/redo, error frame preservation, and explicit save (`Cmd/Ctrl + S`).
- **Static-by-Default & Bounded WebGL Pool**: 3D scenes open in lightweight Canvas 2D and lease Three.js WebGL contexts from a bounded pool only while active, releasing GPU memory automatically when off-screen or idle.
- **Zero-`eval` Engine & Mobile Ready (`isDesktopOnly: false`)**: Expressions compile through a custom lexer, Pratt parser, AST validator, and closure evaluator (zero `eval` / `new Function`). `plot3d` sampling runs in a gzip-embedded Web Worker with safe main-thread fallback. Full touch guard and pinch-to-zoom support on iOS/iPadOS/Android.

---

## Quick Start

### 1. Create a `.fastviz` Visualization

Click the **Prism Wave** ribbon icon, click **New** in the Asset Manager, or press `Cmd/Ctrl + P` and run **`FastViz: Create new FastViz visualization...`**:

1. Opens the **Studio Draft Creator** in the right sidebar with **9 category starters** (`plot`, `plot3d`, `venn`, `tree`, `ds`, `mem`, `matrix`, `pipeline`, `html`) plus **31 optional curated presets**.
2. On desktop, a detached liquid-glass **Floating Studio Preview** pops out neatly beside the right sidebar (`460×380` Standard / `620×480` Large, draggable, double-click header to reset, auto-clamped against sidebar and viewport edges, auto-hides on tab switch). Mobile and narrow panes gracefully fall back to the docked inline preview.
3. Build via **guided point-and-click controls** (plain-language labels & hints for `x`, `yRange`, `zRange`, `params` sliders, safe subtype switching, HTML local `.html` picker vs CDN starters, and inline/external `.json` pipelines) or switch to the **Source** tab anytime for live bidirectional YAML editing.
4. Enter a filename and choose **Create & insert** (FastViz remembers the most recent Markdown note even while focused on the sidebar) or **Create file only**.

### 2. What a `.fastviz` File Looks Like

A `.fastviz` file is a clean, Git-friendly YAML envelope reusing FastViz's existing schemas:

```yaml
schemaVersion: 1
type: plot3d          # plot | plot3d | venn | tree | ds | mem | matrix | pipeline | html
title: Tight-Binding Fermi Surface
style: ocean
height: 440
tags: [physics]
spec:
  finish: glass
  contours: true
  x: [-pi, pi]
  y: [-pi, pi]
  zRange: [-pi, pi]
  implicit:
    expr: cos(x) + cos(y) + cos(z) = 0
    resolution: 32
```

For large assets (`type: html` or `type: pipeline`), `spec.src` and `spec.data` reference `.html` / `.json` files in your vault to keep `.fastviz` files small; `pipeline` also supports **inline schedules** (`topology` + `schedule`) with zero external files.

### 3. Desktop & Mobile Interactions

| Action | Desktop | Mobile (iOS / iPadOS / Android) |
| --- | --- | --- |
| **Embed width** | `![[FastViz/wave.fastviz\|600]]` | `![[FastViz/wave.fastviz\|600]]` |
| **Open Inspector** | Hover embed (bottom-right) → **Edit**, or run *Open FastViz inspector* | Tap embed → **Edit**, or open sidebar drawer |
| **Pan / Zoom** | Drag to pan; click then scroll wheel (or `+` / `-`) | Tap to engage touch guard; 1-finger drag / 2-finger pinch |
| **Inspect / Probe** | Hover curves, cells, regions, bits, or nodes | Tap element to pin readout; tap background to clear |
| **3D Orbit & Views** | Drag to orbit; `ISO` / `XY` / `XZ` gizmo presets | 1-finger drag (works even in static Canvas preview) |
| **Save / Undo / Redo** | `Cmd/Ctrl + S`, `Cmd/Ctrl + Z`, `Cmd/Ctrl + Shift + Z` | Sticky footer buttons in mobile drawer |

---

## Studio Inspector & Asset Manager

### Studio Right-Sidebar Inspector (`fastviz-inspector`)
- **Guided Form Tab**: Edit title, height (slider + synced number + `Auto` pill for HTML), interactive tag chips, visual palette swatch cards (`fresh` / `ocean` / `sunset` / `academic` / `monochrome`), 3D finish grid (`standard` / `glass` / `jelly` / `clay` / `editorial` / `holo`), aid pills (`contours` / `floorProjection` / `wireframe` — including Marching Triangles floor projection for implicit 3D meshes), plus full guided controls with plain-language help hints for every visualization type.
- **Source Tab**: Full monospace YAML editor with live validation, line/column/field error reporting, and cursor-safe bidirectional sync. Invalid drafts **never** crash the preview canvas.
- **File & Refs Tab**: Copy `![[path]]` or `![[path|600]]`, open the standalone canvas (`TextFileView`), rename the file (automatically updating all vault backlinks via `fileManager.renameFile`), and jump to every referencing note from `resolvedLinks`.
- **LaTeX Formula Popovers**: Hover curves/surfaces to inspect formulas rendered cleanly via Obsidian MathJax.
- **Safety Guards**: Switching files with unsaved changes prompts *Save & switch / Discard / Cancel*. Saving checks the disk snapshot first to prevent overwriting external edits.

### Unified Asset Manager (`fastviz-assets`)
Click the custom **Prism Wave** ribbon icon (`fastviz-prism`) or run **`FastViz: Open FastViz asset manager`**:
- Live stats pills (**Total / Orphan / Invalid**), search by filename, path, title, or tag, and compact 2×2 filters (**Scope incl. Current Note / Type / Group by folder·type·flat / Sort by modified·name·refs**).
- Collapsible groups, compact 2-line rows, progressive pagination for large vaults, and an inline **`⋯` overflow menu** (**Canvas / Rename / Delete**) alongside quick **Edit / Refs / Copy** actions (deletes warn if still referenced and use Obsidian's `fileManager.trashFile`).
- **Clean Orphans**: Review unreferenced `.fastviz` assets with checkboxes and move selected files to trash in one click.
- **Auto-Sync**: Watches vault `create / delete / rename / modify` events and metadata resolution (300 ms debounced).

---

## Migrating Legacy Code Blocks

All legacy fenced code blocks (`plot`, `plot3d`, `fv-venn`, `fv-tree`, `fv-ds`, `fv-mem`, `fv-matrix`, `fastviz`, `fastviz-html`) remain supported as a compatibility layer.

1. Run **`FastViz: Migrate legacy code blocks in current note to .fastviz...`** or **`FastViz: Scan & migrate legacy code blocks across vault...`**.
2. Inspect the preview modal listing every detected block, target `.fastviz` path, and validation status (broken blocks are flagged and safely skipped without touching your note).
3. Click **Migrate**: `.fastviz` files are created first (normalizing external `src:` / `data:` references to vault-root paths and passing round-trip validation), then the note's fences are replaced in place with `![[...]]` preserving indentation and callout prefixes.
4. Once migrated, you can disable **Enable generic fences (`plot` / `plot3d`)** or **Enable prefixed legacy fences (`fv-*` / `fastviz` / `fastviz-html`)** in Settings (reload required) to release those fence names to other plugins.

---

## Visualization Types & Capabilities

| `.fastviz` `type` | Legacy Fence | `@directives` | Core Domain | Copy / Export PNG | Print / PDF |
| --- | --- | --- | --- | --- | --- |
| `plot` | `plot` | — | 2D functions, parametric, polar, implicit contours, fills, Riemann sums, vector fields & RK4 streamlines | Yes (+ notes) | Full |
| `plot3d` | `plot3d` | — | 3D explicit, parametric & implicit isosurfaces, space curves, points, vectors, 6 PBR finishes | Yes (+ notes) | Full |
| `venn` | `fv-venn` | `@venn`, `@euler` | 2–4 set Venn, area-proportional Euler, SQL JOIN presets, live boolean set algebra | Yes (+ notes) | Full |
| `tree` | `fv-tree` | `@tree`, `@bst`, `@avl`, `@rbtree`, `@trie`, `@segment`, `@btree`, `@bplustree`, `@heap` | 10 tree variants, subtree collapse, 4-order traversal, heap dual view | Yes (+ notes) | Full |
| `ds` | `fv-ds` | `@ds`, `@array`, `@list`, `@linked-list`, `@stack`, `@queue`, `@deque`, `@hash`, `@hash-table`, `@graph`, `@fsm` | Arrays/windows, linked lists, stacks/queues, hash tables, graphs, DFA/ε-NFA simulator | Yes (+ notes) | Full |
| `mem` | `fv-mem` | `@mem`, `@bitfield`, `@struct`, `@memory` | 64-bit `BigInt` bitfields, IEEE 754, RFC headers, C/Rust struct alignment, stack/heap pointers | Yes (+ notes) | Full |
| `matrix` | `fv-matrix` | `@matrix`, `@transform` | Block matrices, attention heatmaps, `A × B = C` probe, 2D linear transforms & eigenvectors | Yes (+ notes) | Full |
| `html` | `fastviz-html` | — | Isolated `sandbox="allow-scripts"` HTML/Canvas/WebGL micro-experiments + `window.fastviz` SDK | — | Best-effort |
| `pipeline` | `fastviz` | `@pipeline`, `@pipeline-schedule` | Pipeline parallel schedule topology + dual-layer Canvas timeline | — | Full (awaits data) |

> **Scope note**: Supported views offer **Copy** / **Export** (pure figure PNG) and **Export with notes** (adds title, visible legend, colorbar, warnings, and readouts). Isolated `sandbox` (`fastviz-html`) views do not promise generic PNG screenshots of arbitrary author HTML.

---

## Domain Examples

> Examples below use legacy fence syntax so automated CI (`tests/acceptance/s10ReadmeAndGallery.test.ts`) validates every block directly against the parsers. Inside your vault, prefer creating `.fastviz` assets via **`Create new FastViz visualization...`** or migrating existing blocks with one click.

### 1. 2D Math, Calculus & Dynamical Systems

![2D Calculus and Vector Field Showcase](docs/assets/preview-2d-calculus-field.png)

````markdown
```plot
title: Damped Oscillator Phase Portrait
style: sunset
x: [-3, 3]
yRange: [-3, 3]
vectorField:
  dx: y
  dy: -x - c * y
  density: 13
  streamlines: true
  seeds: [[2.3, 0], [-2.3, 0], [0, 2.3]]
params:
  c: { min: 0, max: 1.5, value: 0.25, step: 0.05 }
height: 340
```
````

<details>
<summary>Field reference (<code>plot</code>)</summary>

- `y`: explicit curves (`string | object | Array`) with `color`, `dashed`, `width`, `opacity`, `label`.
- `parametric`: `{ x, y, t: [min, max], ... }`; `polar`: `r = f(theta)` + `polarGrid: true`.
- `implicit`: `F(x, y) = c` contours via Marching Squares (finite-grid sampling; poles/discontinuities are skipped).
- `fill`: shaded regions (`{ curve: 0 }` for explicit `y` curve ref; quote constants like `y2: "0"`).
- `riemann`: `{ expr, domain: [a, b], n, method: "left" | "right" | "midpoint" | "trapezoid" }`.
- `vectorField`: `{ dx, dy, density?, streamlines?, seeds? }`; `vectors` / `points` (up to 32 each).
- `params` (up to 6 sliders + 12 `params.presets`), `readout` (up to 8 expressions).

</details>

### 2. 3D Surfaces, Isosurfaces & Physical Finishes

![3D Surfaces and Physical Finishes Showcase](docs/assets/preview-3d-finishes.png)

````markdown
```plot3d
title: Dual-Charge Equipotential Surface
style: ocean
finish: editorial
contours: true
x: [-3.2, 3.2]
y: [-3.2, 3.2]
zRange: [-3.2, 3.2]
implicit:
  expr: 1 / sqrt((x - 1.1)^2 + y^2 + z^2 + 0.08) + 1 / sqrt((x + 1.1)^2 + y^2 + z^2 + 0.08) = V
  resolution: 30
params:
  V: [0.9, 2.2, 1.35]
height: 400
```
````

<details>
<summary>Field reference (<code>plot3d</code>)</summary>

- `z` (explicit), `parametric` (`x, y, z, u, v`), `implicit` (`F(x, y, z) = c`, Marching Tetrahedra).
- `curves`, `points`, `vectors`; `x`, `y`, `zRange`; `colormap` (`fresh | ocean | sunset | viridis | coolwarm | plasma | ink`).
- `finish`: `standard | glass | jelly | clay | editorial | holo`; aids: `contours`, `floorProjection`, `wireframe`.
- `resolution` (`10`–`200`, implicit `8`–`48`), `opacity` (`0.05`–`1`), `view` (`{ yaw, pitch, distance, target? }`).

</details>

### 3. Venn & Area-Proportional Euler Diagrams

![Venn and Area-Proportional Euler Showcase](docs/assets/preview-venn-euler.png)

````markdown
```fv-venn
title: SQL JOIN Semantics
universe: { label: "U (All Rows)", size: 200 }
sets:
  - { id: A, label: "Orders (A)", size: 120 }
  - { id: B, label: "Customers (B)", size: 90 }
intersections:
  "A & B": { size: 45, label: "Matched" }
highlight: "A & B"
presets: sql-join
height: 320
```
````

### 4. Trees, Self-Balancing Trees & Heap Dual View

![Trees and Heap Dual View Showcase](docs/assets/preview-tree-structures.png)

````markdown
```fv-tree
@rbtree
title: Red-Black Tree (@rbtree)
nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B", null, "6:R*", null, null, null, null, "22:R", "27:R"]
```
````

### 5. CS Data Structures, Graphs & Finite State Automata

![CS Data Structures and FSM Simulator Showcase](docs/assets/preview-ds-automata.png)

````markdown
```fv-ds
@fsm
title: DFA String Simulator (@fsm)
-> q0
((q2))
q0 -> q1: a
q1 -> q1: b
q1 -> q2: a
input: "abba"
```
````

### 6. Systems Bitfields, IEEE 754 & Struct Alignment

![Bitfields IEEE 754 and Struct Memory Alignment Showcase](docs/assets/preview-mem-systems.png)

````markdown
```fv-mem
@struct
struct Packet {
  char tag;
  int id;
  short flags;
  double score;
}
```
````

### 7. Matrices, Attention Heatmaps & 2D Linear Transforms

![Matrices Attention Heatmaps and 2D Linear Transformations Showcase](docs/assets/preview-matrix-transform.png)

````markdown
```fv-matrix
@transform
title: 2D Linear Transform (@transform)
matrix: [[2, -1], [-1, 2]]
vectors: [{ x: 1, y: 0.5, label: v }]
initialT: 1
height: 340
```
````

### 8. Sandboxed HTML Micro-Experiments

![Sandboxed HTML Black Hole Accretion Disk Showcase](docs/assets/preview-sandbox-html.png)

Runs inside `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` with strict CSP (`network: none` offline by default; per-block `network: cdn` allowed for curated CDNs) and auto-injected `window.fastviz` SDK (`props`, `params`, `theme`, `onParams`, `onTheme`, `setHeight`). Supports both `src:` Vault `.html` files (300 ms hot-reload) and inline `html:` / raw HTML.

````markdown
```fastviz-html
title: Wave Interference Lab
src: demos/wave-lab.html
height: 360
network: none
ui: true
params:
  freq: {min: 1, max: 8, value: 3, step: 0.5}
  damping: {type: boolean, value: true}
```
````

### 9. Pipeline Parallel Schedules

![Pipeline Parallel Schedule Showcase](docs/assets/preview-pipeline.png)

````markdown
```fastviz
template: pipeline-schedule
data: traces/1f1b-demo.json
height: 540
```
````

---

## Commands & Settings

### Command Palette

| Command ID | Name | Purpose |
| --- | --- | --- |
| `create-fastviz` | Create new FastViz visualization... | Open the right-sidebar Studio Draft Creator + Floating Preview to create & optionally insert a `.fastviz` file |
| `open-fastviz-inspector` | Open FastViz inspector | Open the right-sidebar Studio Inspector |
| `open-fastviz-assets` | Open FastViz asset manager | Open the Asset Manager (also available via ribbon icon) |
| `migrate-note-to-fastviz` | Migrate legacy code blocks in current note to .fastviz... | Preview & convert legacy blocks in active note |
| `migrate-vault-to-fastviz` | Scan & migrate legacy code blocks across vault... | Batch migrate legacy blocks across all Markdown notes |
| `insert-template` | Insert legacy code block template... | Legacy compatibility template picker |
| `show-diagnostics` | Show diagnostics | Display runtime pool/cache/listener counters |

### Key Settings

| Setting | Default | Description |
| --- | --- | --- |
| `assetStorageMode` | `folder` | Store new `.fastviz` files in a dedicated folder or follow Obsidian attachment settings |
| `assetsFolder` | `FastViz` | Vault-relative target folder (supports subfolders) |
| `defaultTemplateLocale` | `auto` | Template sample language (`auto` / `zh` / `en`) |
| `enableLegacyGenericFences` | `true` | Register unprefixed `plot` / `plot3d` fences (disable to avoid plugin conflicts; reload required) |
| `enableLegacyPrefixedFences` | `true` | Register legacy `fv-*`, `fastviz`, `fastviz-html` fences (reload required) |
| `sandboxDefaultNetwork` | `none` | Default CSP network policy for HTML sandboxes (`none` offline or `cdn`) |
| `maxLiveContexts` / `maxLiveSandboxes` | `4` / `3` | Bounded WebGL & iframe pool sizes (capped at `2` on mobile) |

---

## Math Expression Syntax

All `plot` and `plot3d` expressions use a custom lexer, Pratt parser, AST validator, constant folder, and closure evaluator (zero `eval` / `new Function`):

| Category | Built-Ins |
| --- | --- |
| **Constants** | `pi` (`π`), `tau`, `e` |
| **Operators** | `+`, `-` (`−`), `*` (`×`), `/`, `^` (right-assoc), `<`, `<=`, `>`, `>=`, `==`, `!=` (yield `1`/`0`, no chaining), implicit multiply (`2x`, `2pi`, `3(x+1)`) |
| **Trig / Hyperbolic** | `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh` |
| **Exp / Roots** | `exp`, `ln`, `log`, `log10`, `log2`, `sqrt`, `cbrt`, `pow`, `hypot` |
| **Piecewise / Clamp** | `if(cond, a, b)`, `select(cond, a, b)` (true iff `cond > 0`), `step`, `clamp`, `lerp` |
| **Rounding / Helpers** | `abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `fract`, `mod`, `min`, `max`, `sinc`, `deg`, `rad` |

> Tip: `if(cond, a, b)` tests `cond > 0` (not `cond != 0`). Use `sinc(x)` for the removable singularity $\sin(x)/x$.

---

## Installation

- **Obsidian Community Plugins** *(once listed)*: **Settings → Community plugins → Browse** → search **FastViz** → Install & Enable.
- **BRAT**: Install **BRAT** → **Add Beta plugin** → `LieuxC/obsidian-fastviz`.
- **Manual**: Download `main.js`, `manifest.json`, and `styles.css` from [GitHub Releases](https://github.com/LieuxC/obsidian-fastviz/releases) into `<Vault>/.obsidian/plugins/fastviz/`.

---

## Development & Verification

Requires **Node.js >= 22**:

```sh
npm install
npm test                  # Full Vitest suite (unit, mount, test-vault migration, README & compliance tests)
npm run lint              # eslint-plugin-obsidianmd + stylelint-config-obsidianmd (--max-warnings 0)
npm run build             # tsc --noEmit, bundle main.js (gzip-embedded worker), enforce < 1,800,000 byte budget
node scripts/check-bundle-size.mjs main.js
npm run preview:readme    # Re-render @2x README preview PNGs via Headless Chrome
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<Vault>/.obsidian/plugins/fastviz/` for local testing. See [`docs/RELEASING.md`](docs/RELEASING.md) for the release checklist.

## License

[MIT](LICENSE)
