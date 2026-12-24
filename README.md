<p align="center">
  <img src="docs/assets/fastviz-icon.svg" alt="FastViz" width="96" height="96" />
</p>

# FastViz

**English** | [简体中文](README.zh-CN.md)

[![Release 0.1.5](https://img.shields.io/badge/release-0.1.5-0284c7)](https://github.com/LieuxC/obsidian-fastviz/releases)
[![Obsidian 1.13.0+](https://img.shields.io/badge/obsidian-1.13.0%2B-7c3aed)](https://obsidian.md)
[![Desktop & Mobile](https://img.shields.io/badge/platform-Desktop%20%26%20Mobile-10b981)](#quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569)](LICENSE)

Interactive math plots, 3D surfaces, Venn & Euler diagrams, trees, CS data structures, automata, bitfields & struct memory layouts, matrices & linear transformations, sandboxed HTML micro-apps, and pipeline parallel schedules — right inside your Obsidian notes on desktop and mobile.

![FastViz Overview](docs/assets/preview-hero-overview.png)

## What Is FastViz?

FastViz turns static technical notes into interactive visual documents without cluttering your Markdown:

- **Clean notes with `.fastviz` assets** — Store each diagram in a plain-text `.fastviz` YAML file and embed it with a standard wikilink: `![[FastViz/fermi-surface.fastviz]]` (supports `|600` width). No sprawling YAML blocks in your notes and no automatic sidecar screenshots.
- **Visual editing & live preview** — Create and edit diagrams through a guided right-sidebar inspector with plain-language controls, instant preview (floating beside the sidebar on desktop, inline on mobile), undo/redo, and a full YAML source tab.
- **Built-in asset management** — Browse, search, filter, group, sort, rename, check backlinks, and clean up unused `.fastviz` files in one place.
- **Safe & mobile ready** — Expressions run in a custom math engine with zero `eval`, HTML widgets stay isolated inside a strict sandbox, and touch interactions support both phones and tablets.

---

## Visualization Types

| Type | What You Can Build | PNG Export | PDF Print |
| --- | --- | --- | --- |
| `plot` | 2D functions, parametric/polar curves, implicit contours, shaded fills, Riemann sums, vector fields & streamlines | Yes | Full |
| `plot3d` | 3D explicit, parametric & implicit surfaces, curves, points, vectors, 6 material finishes, contours & floor projection | Yes | Full |
| `venn` | 2–4 set Venn diagrams, area-proportional Euler diagrams, SQL JOIN presets & boolean region highlighting | Yes | Full |
| `tree` | Binary, BST, AVL, Red-Black, N-ary, Trie, Segment Tree, B-Tree, B+Tree & Heap (tree + array dual view) with traversal playback | Yes | Full |
| `ds` | Arrays & sliding windows, linked lists, stacks, queues, deques, hash tables, directed/weighted graphs & DFA/ε-NFA simulator | Yes | Full |
| `mem` | Interactive 64-bit bitfields, IEEE 754 floats, RFC packet headers, C/Rust struct alignment & stack/heap pointer layouts | Yes | Full |
| `matrix` | Block matrices, attention heatmaps, `A × B = C` dot-product explorer & 2D linear transformation stage with eigenvectors | Yes | Full |
| `html` (`sandbox`) | Sandboxed HTML/Canvas/WebGL micro-apps with theme sync, live parameter sliders, local `.html` files or optional CDN libraries | — | Best-effort |
| `pipeline` | Multi-stage pipeline parallel topology & interactive timeline from inline schedules or external `.json` traces | — | Full |

> Supported views offer **Copy** / **Export** PNG and **Export with notes** (adding title, legend, colorbar, and readouts). Isolated HTML sandboxes do not promise generic PNG screenshots of arbitrary author HTML.
>
> Legacy fenced code blocks (`plot`, `plot3d`, `fv-venn`, `fv-tree`, `fv-ds`, `fv-mem`, `fv-matrix`, `fastviz`, `fastviz-html`) remain supported and can be converted to `.fastviz` files with a single command.

---

## Key Features

### Guided Creator & Studio Inspector
- **9 starter categories & 31 templates** to launch any diagram quickly.
- **Point-and-click form builder** with clear explanations for ranges (`x`, `yRange`, `zRange`), interactive slider parameters (`params`), sets, tree nodes, graphs, FSMs, structs, matrices, HTML sources, and pipeline schedules.
- **Live floating preview** on desktop that stays beside the right sidebar (standard or large size, draggable, auto-clamped to stay clear of the form and viewport), with seamless inline fallback on mobile.
- **Instant themes & 3D finishes** — 5 palettes (`fresh`, `ocean`, `sunset`, `academic`, `monochrome`) and 6 3D surface finishes (`standard`, `glass`, `jelly`, `clay`, `editorial`, `holo`).
- **LaTeX formula popovers** rendered via MathJax when hovering curves and surfaces.
- **Safe editing** — Live YAML tab stays synchronized with the form; invalid syntax keeps the last valid preview intact and shows exact line/column feedback. Unsaved-change and external-edit prompts protect your work.

### Asset Manager & Migration
- Search by name, path, title, or tag; filter by scope (including **Current note**), type, orphan, or invalid state; group by folder, type, or flat list; sort by modified time, name, or reference count.
- Inspect every note referencing a `.fastviz` file, jump directly to notes, copy embed links, rename safely (preserving links), or batch-clean unused assets to trash.
- Preview and migrate legacy fenced code blocks in the active note or across the entire vault.

---

## Quick Start

1. Click the **FastViz** ribbon icon, open the Asset Manager, or run **`Create new FastViz visualization...`** from the Command Palette.
2. Pick a starter category or example template, customize parameters with the live preview, and switch to **Source** anytime if you prefer YAML.
3. Enter a file name and choose **Create & insert** (inserts `![[FastViz/name.fastviz]]` into your recent note) or **Create file only**.

### Example `.fastviz` File

```yaml
schemaVersion: 1
type: plot3d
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

### Desktop & Mobile Controls

| Action | Desktop | Mobile (iOS / iPadOS / Android) |
| --- | --- | --- |
| **Embed width** | `![[FastViz/wave.fastviz\|600]]` | `![[FastViz/wave.fastviz\|600]]` |
| **Edit diagram** | Hover embed → **Edit**, or open Inspector | Tap embed → **Edit**, or open sidebar drawer |
| **Pan / Zoom** | Drag to pan; click then scroll wheel (or `+` / `-`) | Tap to unlock touch; 1-finger drag / 2-finger pinch |
| **Inspect values** | Hover curves, cells, regions, bits, or nodes | Tap element to pin readout; tap background to clear |
| **3D orbit** | Drag to rotate; `ISO` / `XY` / `XZ` presets | 1-finger drag |
| **Save / Undo / Redo** | `Cmd/Ctrl + S`, `Cmd/Ctrl + Z`, `Cmd/Ctrl + Shift + Z` | Drawer footer buttons |

---

## Visual Showcase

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

### 2. 3D Surfaces, Isosurfaces & Material Finishes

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

### 4. Trees & Heap Dual View

![Trees and Heap Dual View Showcase](docs/assets/preview-tree-structures.png)

````markdown
```fv-tree
@rbtree
title: Red-Black Tree (@rbtree)
nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B", null, "6:R*", null, null, null, null, "22:R", "27:R"]
```
````

### 5. Data Structures, Graphs & Finite State Automata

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

### 6. Bitfields, IEEE 754 & Struct Alignment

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

### 8. Sandboxed HTML Micro-Apps

![Sandboxed HTML Black Hole Accretion Disk Showcase](docs/assets/preview-sandbox-html.png)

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

| Command | Purpose |
| --- | --- |
| **Create new FastViz visualization...** | Open the right-sidebar creator with live preview to create and optionally insert a `.fastviz` file |
| **Open FastViz inspector** | Open the editing inspector for the active visualization |
| **Open FastViz asset manager** | Browse, search, filter, and clean up `.fastviz` files in your vault |
| **Migrate legacy code blocks in current note...** | Convert fenced code blocks in the active note into `.fastviz` embeds |
| **Scan & migrate legacy code blocks across vault...** | Batch-migrate legacy code blocks across your vault |
| **Insert legacy code block template...** | Insert a compatibility fenced code block template |
| **Show diagnostics** | Show runtime context pool and cache counters |

Key settings:
- **Asset storage** — Save new `.fastviz` files in a dedicated folder (default `FastViz/`) or follow Obsidian's attachment settings.
- **Default template language** — `auto`, `zh`, or `en`.
- **Legacy fence toggles** — Enable or disable generic (`plot` / `plot3d`) and prefixed (`fv-*` / `fastviz` / `fastviz-html`) code blocks.
- **HTML sandbox network** — Offline (`none`) by default; optionally allow curated CDNs (`cdn`).
- **Performance limits** — Configure concurrent WebGL contexts, HTML sandboxes, and pixel ratio caps.

---

## Math Expression Syntax

| Category | Built-Ins |
| --- | --- |
| **Constants** | `pi` (`π`), `tau`, `e` |
| **Operators** | `+`, `-`, `*`, `/`, `^`, `<`, `<=`, `>`, `>=`, `==`, `!=`, implicit multiply (`2x`, `2pi`) |
| **Trig / Hyperbolic** | `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh` |
| **Exp / Roots** | `exp`, `ln`, `log`, `log10`, `log2`, `sqrt`, `cbrt`, `pow`, `hypot` |
| **Piecewise / Clamp** | `if(cond, a, b)`, `select(cond, a, b)`, `step`, `clamp`, `lerp` |
| **Helpers** | `abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `fract`, `mod`, `min`, `max`, `sinc`, `deg`, `rad` |

---

## Installation

- **Community Plugins** *(once listed)*: **Settings → Community plugins → Browse** → search **FastViz** → Install & Enable.
- **BRAT**: Install **BRAT** → **Add Beta plugin** → `LieuxC/obsidian-fastviz`.
- **Manual**: Download `main.js`, `manifest.json`, and `styles.css` from [GitHub Releases](https://github.com/LieuxC/obsidian-fastviz/releases) into `<Vault>/.obsidian/plugins/fastviz/`.

## License

[MIT](LICENSE)
