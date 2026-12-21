# FastViz

**English** | [简体中文](README.zh-CN.md)

[![Release 0.1.5](https://img.shields.io/badge/release-0.1.5-0284c7)](https://github.com/LieuxC/obsidian-fastviz/releases)
[![Obsidian 1.13.0+](https://img.shields.io/badge/obsidian-1.13.0%2B-7c3aed)](https://obsidian.md)
[![Desktop & Mobile](https://img.shields.io/badge/platform-Desktop%20%26%20Mobile-10b981)](#30-second-quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569)](LICENSE)

Interactive 2D/3D mathematical plots, Venn & Euler diagrams, trees & CS data structures, finite state automata, bitfields & struct memory alignment, matrices & 2D linear transformations, sandboxed HTML micro-experiments, and pipeline parallel schedules right inside your Obsidian notes. Built for desktop and mobile with **static-by-default rendering, on-demand WebGL pooling, zero `eval`, one-click PNG copy, and clean PDF export**.

![FastViz Overview](docs/assets/preview-hero-overview.png)

## Table of Contents

- [Why FastViz?](#why-fastviz)
- [30-Second Quick Start](#30-second-quick-start)
- [Code Blocks at a Glance](#code-blocks-at-a-glance)
- [1. 2D Math, Calculus, and Dynamical Systems](#1-2d-math-calculus-and-dynamical-systems)
- [2. 3D Surfaces, Isosurfaces, and Physical Finishes](#2-3d-surfaces-isosurfaces-and-physical-finishes)
- [3. Venn, Set Algebra, and Area-Proportional Euler Diagrams](#3-venn-set-algebra-and-area-proportional-euler-diagrams)
- [4. Trees, Self-Balancing Trees, and Heap Dual View](#4-trees-self-balancing-trees-and-heap-dual-view)
- [5. CS Data Structures, Graphs, and Finite State Automata](#5-cs-data-structures-graphs-and-finite-state-automata)
- [6. Systems Bitfields, IEEE 754, and Struct Memory Alignment](#6-systems-bitfields-ieee-754-and-struct-memory-alignment)
- [7. Matrices, Attention Heatmaps, and 2D Linear Transformations](#7-matrices-attention-heatmaps-and-2d-linear-transformations)
- [8. Sandboxed HTML Micro-Experiments](#8-sandboxed-html-micro-experiments)
- [9. Pipeline Parallel Schedules](#9-pipeline-parallel-schedules)
- [Math Expression Syntax Reference](#math-expression-syntax-reference)
- [Installation](#installation)
- [Local Development and Verification](#local-development-and-verification)
- [License](#license)

---

## Why FastViz?

Technical notes often force an awkward choice between static screenshots you cannot explore and live Three.js canvases or iframes that exhaust Chromium's WebGL context limit (8–16 contexts) and drain battery on long documents.

- **Static-by-Default & Bounded WebGL Pool**: 3D scenes open with a fast Canvas 2D preview and lease a Three.js WebGL context from a bounded pool only while active; when scrolled off-screen or idle, FastViz captures a crisp snapshot and releases the GPU context automatically.
- **Full Desktop & Mobile Gestures (`isDesktopOnly: false`)**: Universal pan & zoom across every chart and template, two-finger pinch-to-zoom, a scroll-safe touch guard on iOS/Android (tap once to interact, tap outside to release vertical note scrolling), zero-latency static 3D orbit, and mobile WebGL/DPR memory limits.
- **Zero-`eval` AST Evaluator & 3D Worker Sampling**: Every expression compiles through a custom lexer, Pratt parser, AST validator, constant folder, and closure evaluator (no `eval` or `new Function`), with gzip-embedded background Web Worker sampling (`DecompressionStream` decode with safe main-thread fallback) for `plot3d` surfaces and 3D primitives.
- **One-Click Copy PNG, Vault Export & Clean PDF Print**: Supported charts and templates provide **Copy** (system clipboard pure-figure PNG with vault fallback), **Export** (pure-figure PNG), **Export with notes** (title, visible legend/colorbar, warnings, and readouts), live **Style** switching across 5 palettes, and clean `@media print` styling for Obsidian PDF export.

---

## 30-Second Quick Start

### 1. Zero-Syntax Template Gallery

Press `Cmd/Ctrl + P` anywhere in a note and run **`FastViz: Insert visualization template...`** to fuzzy-search and insert from **30 curated bilingual templates** covering every block language.

### 2. 3-Line L1 Shorthand vs. Interactive L2 YAML

Write one formula per line for instant plots, or add YAML fields and sliders when you want interactivity:

````markdown
```plot
sin(x)
0.5 * cos(2 * x)
sinc(x)
```
````

````markdown
```plot
title: Damped Sine Wave
style: fresh
y: exp(-d * x) * sin(k * x)
x: [0, 12]
params:
  d: [0, 0.5, 0.15]
  k: [1, 8, 3]
```
````

### 3. Desktop & Mobile Interaction Cheat-Sheet

| Action | Desktop | Mobile (iOS / iPadOS / Android) |
| --- | --- | --- |
| **Pan viewport** | Click & drag canvas | Tap card to activate, then 1-finger drag |
| **Zoom viewport** | Click card, then scroll wheel (or `+` / `-` HUD) | Two-finger pinch-to-zoom (or `+` / `-` HUD) |
| **Scroll-Safe Touch Guard** | Always scroll-safe until clicked | Tap once to engage; tap outside to resume note scroll |
| **Inspect / Probe** | Hover curves, cells, regions, bits, or nodes | Tap element to pin readout; tap background to clear |
| **3D Orbit & Views** | Drag to orbit; `ISO` / `XY` / `XZ` gizmo presets | 1-finger drag (works even in static Canvas preview) |
| **Toolbar Actions** | `Style ▾` · `1:1` · `Reset` · `Copy` (PNG) · `Export` (Vault) · `Save` (writes camera/params back to note) | Compact icon toolbar with fallback vault save |

---

## Code Blocks at a Glance

FastViz registers **4 core block languages** and **5 dedicated template aliases** (every template can also be invoked inside a `fastviz` block via `@directive` or `template:`):

| Code Fence | Supported `@directives` | Core Domain | Rendering Engine |
| --- | --- | --- | --- |
| `plot` | — | 2D functions, parametric, polar, implicit curves, fills, Riemann sums, vector fields | Adaptive sampler + Marching Squares + RK4 streamlines + SVG |
| `plot3d` | — | 3D explicit, parametric & implicit isosurfaces, space curves, points & vectors | Canvas 2D fallback + on-demand Three.js WebGL + 6 PBR finishes |
| `fv-venn` | `@venn`, `@euler` | 2–4 set Venn diagrams, area-proportional Euler diagrams, SQL JOIN presets | Atomic-region boolean VM + SVG clip/mask overlays |
| `fv-tree` | `@tree`, `@bst`, `@avl`, `@rbtree`, `@trie`, `@segment`, `@btree`, `@bplustree`, `@heap` | 10 tree variants with subtree collapse, 4-order traversal & heap dual array view | Reingold–Tilford / strict L-R binary SVG layout |
| `fv-ds` | `@ds`, `@array`, `@list`, `@linked-list`, `@stack`, `@queue`, `@deque`, `@hash`, `@hash-table`, `@graph`, `@fsm` | Arrays/windows, linked lists, stacks/queues, hash tables, DAG/force graphs, DFA/ε-NFA | Deterministic Sugiyama / Fruchterman–Reingold SVG + FSM engine |
| `fv-mem` | `@mem`, `@bitfield`, `@struct`, `@memory` | 64-bit `BigInt` bitfields, IEEE 754 floats, RFC headers, C/Rust struct padding, stack/heap | Interactive SVG bit boxes + byte-grid alignment solver |
| `fv-matrix` | `@matrix`, `@transform` | Block matrices, attention heatmaps, `A × B = C` inner-product probe, 2D linear transforms | Vector SVG grids + real-time eigen & grid-morph stage |
| `fastviz-html` | — | Custom interactive HTML / Canvas / WebGL / D3 micro-experiments | `sandbox="allow-scripts"` iframe + CSP + `window.fastviz` SDK |
| `fastviz` | `@pipeline`, `@pipeline-schedule` (plus any `@directive` above) | Unified template host & parallel pipeline schedule traces | Isometric SVG topology + dual-layer Canvas timeline |

### Output & Export Capabilities

| View Type | Copy PNG (Pure Figure) | Export PNG (Pure Figure) | Export with Notes (Title / Legend / Colorbar / Warnings) | Save to Code Block | Print / PDF |
| --- | --- | --- | --- | --- | --- |
| `plot` | Yes (clipboard + vault fallback) | Yes | Yes | Yes | Full |
| `plot3d` | Yes (clipboard + vault fallback) | Yes | Yes | Yes | Full |
| `matrix` | Yes (clipboard + vault fallback) | Yes | Yes | No | Full |
| `venn` | Yes (clipboard + vault fallback) | Yes | Yes | Yes | Full |
| `tree` | Yes (clipboard + vault fallback) | Yes | Yes | No | Full |
| `ds` | Yes (clipboard + vault fallback) | Yes | Yes | No | Full |
| `mem` | Yes (clipboard + vault fallback) | Yes | Yes | No | Full |
| `pipeline` | Not supported | Not supported | Not supported | No | Full (awaits async data) |
| `sandbox` (`fastviz-html`) | Not supported (isolated author HTML) | Not supported | Not supported | No | Best-effort (iframe print) |

> **Scope note**: **Copy** and **Export** always produce a pure figure without toolbar buttons or hover crosshairs. **Export with notes** (in the `More` menu) adds the committed title, currently visible legend/dash styles, active colorbars, approximation warnings, and step/readout metadata. Isolated `fastviz-html` sandboxes do not promise generic PNG screenshots of arbitrary author HTML.

---

## 1. 2D Math, Calculus, and Dynamical Systems

![2D Calculus and Vector Field Showcase](docs/assets/preview-2d-calculus-field.png)

- **Multi-Modal Curves**: Plot explicit `y = f(x)`, `parametric`, `polar` (with optional `polarGrid: true`), and 2D `implicit` contours (`F(x, y) = c` via Marching Squares with saddle disambiguation).
- **Integrals & Region Fills**: Shade areas between curves with conditional `fill` (`where: "all" | "y1>=y2" | "y1<=y2"`) or visualize `left`, `right`, `midpoint`, and `trapezoid` Riemann sums with live `S_n`, Simpson reference `∫f(x)dx`, and `|error|` chips.
- **Dynamical Systems & Streamlines**: Render 2D `vectorField` arrows colored by magnitude and integrate RK4 `streamlines` from preset `seeds` or interactive canvas clicks.
- **Interactive Parameters & Readouts**: Attach up to 6 animated `params` sliders, 12 `presets`, 2D `vectors` / `points`, and live scalar `readout` expressions.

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
<summary>📖 <code>plot</code> Full Syntax & Field Reference</summary>

### Input Modes
- **L1 Shorthand**: One `y = f(x)` expression per line (supports `#` / `%%` comments and piecewise `if(cond, a, b)` / `step(x)` / `clamp(x, lo, hi)`).
- **L2 YAML Fields**:

| Field | Type | Description |
| --- | --- | --- |
| `y` | `string \| object \| Array` | Explicit curve(s) `y = f(x)`. Object form accepts `expr` (or `y`), `color`, `dashed`, `width`, `opacity`, `label`. |
| `parametric` | `object \| object[]` | Parametric curve `{ x, y, t: [min, max], color?, dashed?, width?, opacity?, label? }`. |
| `polar` | `string \| object \| Array` | Polar curve `r = f(theta)` (or `t`), object accepts `r`, `theta: [min, max]`, and curve style options. |
| `polarGrid` | `boolean` | Enable concentric radial circles and angle rays (`false` by default). |
| `implicit` | `string \| object \| Array` | 2D implicit contour `F(x, y) = c` (or `{ expr, iso?, resolution?, color?, dashed?, width?, opacity?, label? }`). Note: sampled on a finite grid with residual checks; poles/discontinuities are skipped rather than drawn as fake lines, and fine features or same-sign/even-multiplicity roots may not be detected — adjust `x` / `yRange` or `resolution` if the status bar reports a sampling limit. |
| `fill` | `object \| object[]` | Shaded region `{ y1, y2?, domain?: [a, b], where?: "all" \| "y1>=y2" \| "y1<=y2", color?, opacity? }`. Use `{ curve: 0 }` to explicitly reference an explicit `y` curve by 0-based index (parametric/polar/implicit curves are excluded), or a quoted string like `y2: "0"` for an explicit constant bound (legacy bare integers keep old index semantics with a non-blocking hint). |
| `riemann` | `object` | Definite integral `{ expr, domain: [a, b], n: number \| paramName, method?: "left" \| "right" \| "midpoint" \| "trapezoid", color?, opacity? }`. |
| `vectorField` | `object` | 2D ODE field `{ dx, dy, density?, scale?, color?, colorByMagnitude?, streamlines?, seeds?: [[x, y], ...] }`. |
| `vectors` / `points` | `object \| object[]` | Up to 32 geometric arrows `{ x, y, dx, dy, color?, width?, dashed?, label? }` and 32 markers `{ x, y, color?, size?, label? }`. |
| `x` / `yRange` | `[min, max]` | Viewport domain/range (supports constant expressions such as `"-2*pi"`). |
| `params` (`params.presets`) | `object` | Up to 6 sliders (`[min, max, value]` or `{ min, max, value, step }`) and up to 12 presets nested under `params.presets`. |
| `readout` | `object[]` | Up to 8 computed readouts `{ label, expr, precision? }`. |
| `style` / `height` / `title` | `string / number` | Palette (`fresh`, `ocean`, `sunset`, `academic`, `monochrome`), stage height (`200`–`1200`), card title. |

</details>

---

## 2. 3D Surfaces, Isosurfaces, and Physical Finishes

![3D Surfaces and Physical Finishes Showcase](docs/assets/preview-3d-finishes.png)

- **3 Surface Types + 3D Primitives**: Combine explicit `z = f(x, y)`, `parametric` `(x(u,v), y(u,v), z(u,v))`, and Marching-Tetrahedra 3D `implicit` isosurfaces (`F(x, y, z) = c`) with 3D `curves`, `points`, and `vectors`.
- **6 Orthogonal Physical Finishes**: Switch live between `standard`, refractive PBR `glass`, translucent wet `jelly`, procedural MatCap `clay`, Gooch `editorial`, and `holo` across all 5 color styles.
- **Spatial Aids**: Toggle anti-aliased surface `contours`, `floorProjection` contour maps, and `wireframe` right from the **Style ▾** popover.
- **Zero-Lag Static Fallback & External Legend**: Renders via an interactive software painter until activated, then seamlessly upgrades to pooled Three.js WebGL (deferred until the initial surface sample is ready, with automatic mesh rebuild if activated early). Multi-surface legends sit cleanly in an external bar below the stage so chips never overlap the `z` axis or surface peaks.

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
<summary>📖 <code>plot3d</code> Full Syntax & Field Reference</summary>

| Field | Type | Description |
| --- | --- | --- |
| `z` | `string \| object \| Array` | Explicit surface `z = f(x, y)` (object accepts `z` / `expr`, `color`, `opacity`, `wireframe`, `resolution`, `label`). |
| `parametric` | `object \| object[]` | Parametric surface `{ x, y, z, u: [min, max], v: [min, max], resolution?, color?, opacity?, label? }`. |
| `implicit` | `string \| object \| Array` | 3D isosurface `F(x, y, z) = c` (`{ expr, iso?, resolution?, color?, opacity?, label? }`). Sampled on a finite voxel grid with residual checks; poles/discontinuities are skipped and sampling-limit notices appear in the status bar when adjusting range or `resolution` may help. |
| `curves` | `object \| object[]` | 3D space curves `{ x, y, z, t: [min, max], color?, dashed?, width?, label? }`. |
| `points` / `vectors` | `object \| object[]` | 3D markers `{ x, y, z, color?, size?, label? }` and arrows `{ x, y, z, dx, dy, dz, color?, width?, dashed?, label? }`. |
| `x` / `y` / `zRange` | `[min, max]` | Axis domains (supports expressions like `"-pi"`). |
| `style` / `colormap` | `string` | `fresh \| ocean \| sunset \| academic \| monochrome`; colormaps: `fresh \| ocean \| sunset \| viridis \| coolwarm \| plasma \| ink`. |
| `finish` | `string` | `standard \| glass \| jelly \| clay \| editorial \| holo`. |
| `contours` / `floorProjection` / `wireframe` | `boolean` | Toggle surface contour lines, base-plane contour projection, and wireframe mesh. |
| `resolution` / `opacity` | `number` | Global 3D grid resolution (`10`–`200`, default `80`; per-surface explicit/parametric `2`–`200`, implicit `8`–`48`) and surface opacity (`0.05`–`1`). |
| `view` | `object` | Initial camera `{ yaw, pitch, distance, target? }` (updated automatically by toolbar **Save**). Optional `target: [x, y, z]` is the camera look-at point in fixed normalized scene box units (`x, y ∈ [-1, 1]`, `z ∈ [-0.7, 0.7]`, default `[0, 0, 0]`, identical across both Canvas 2D and WebGL backends; omitted when at origin). |
| `params` (`params.presets`) / `readout` | `object / Array` | Up to 6 interactive parameter sliders, up to 12 presets under `params.presets`, and scalar readouts. |

</details>

---

## 3. Venn, Set Algebra, and Area-Proportional Euler Diagrams

![Venn and Area-Proportional Euler Showcase](docs/assets/preview-venn-euler.png)

- **2–4 Set Venn Diagrams**: Symmetric circles for 2–3 sets and 4 tilted ellipses exposing all $2^4 = 16$ disjoint atomic regions, with optional `universe` complement box.
- **Area-Proportional Euler (`@euler`)**: Numerically optimizes circle radii and pairwise center distances to match true set cardinalities, cleanly depicting nested subsets and disjoint sets.
- **L1 Auto-Intersection**: Simply list set elements (`A: [1, 2, 3]`, `B: [2, 3, 4]`) and FastViz deduplicates and partitions every atomic region automatically.
- **Live Boolean Evaluator & SQL JOIN Presets**: Click `presets: sql-join` chips or type any boolean expression (`&`/`∩`, `|`/`∪`, `^`/`⊕`, `-`/`\`, `!`/`~`/`¬`/`'`) to shade matching regions with exact counts and percentages.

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

<details>
<summary>📖 <code>fv-venn</code> / <code>@euler</code> Full Syntax & Field Reference</summary>

### Directives & Input Modes
- **Directives**: `@venn` (default for `fv-venn`), `@euler` (area-proportional Euler layout).
- **L1 Element Shorthand**: `Frontend: [TS, React, CSS]` — one set per line; intersections are computed automatically.

| Field | Type | Description |
| --- | --- | --- |
| `layout` | `"venn" \| "euler"` | Layout mode (automatically `"euler"` when `@euler` is used). |
| `sets` | `Array` | 2–4 sets: `{ id, label?, size?, elements?, color? }`. |
| `intersections` | `Record<string, number \| object>` | Pairwise/multi-way overlaps keyed by `"A & B"` (value is `number` or `{ size, label?, elements? }`). |
| `universe` | `object` | Complement frame `{ label?, size?, elements? }`. |
| `highlight` | `string` | Initial boolean expression to highlight (e.g. `"A & B"`, `"(A \| B) - C"`, `"!(A \| B)"`). |
| `presets` | `"set-ops" \| "sql-join" \| "none" \| Array` | Preset chip bar mode or custom `[{ label, expr }]` list. |
| `style` / `height` / `title` | `string / number` | Palette, stage height, and card title. |

</details>

---

## 4. Trees, Self-Balancing Trees, and Heap Dual View

![Trees and Heap Dual View Showcase](docs/assets/preview-tree-structures.png)

- **10 Built-In Tree Variants**: `binary`, `bst`, `avl`, `rbtree`, `nary`, `trie`, `segment`, `btree`, `bplustree` (with horizontal leaf chain arrows), and `heap`.
- **Zero-Boilerplate Shorthands**: Author trees with LeetCode level-order arrays (`[13:B, 8:R, 17:R, ...]`), indented outlines (`edge: node`), or structured YAML `root`.
- **Inline Node Decorators**: Color Red-Black nodes with `:R` / `:B`, attach AVL balance badges via `(bf=+1)` or `[-1]`, and highlight target or terminal nodes with trailing `*`.
- **Interactive Exploration**: Strict left/right binary offsets, click-to-collapse subtrees, hover root-to-node ancestor trails, built-in **Pre / In / Post / Level-order** traversal playback, and `@heap` dual tree + contiguous array cross-highlighting.

````markdown
```fv-tree
@rbtree
title: Red-Black Tree (@rbtree)
nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B", null, "6:R*", null, null, null, null, "22:R", "27:R"]
```
````

<details>
<summary>📖 <code>fv-tree</code> Full Syntax, Directives & Field Reference</summary>

### Directives & Shorthands
- **Directives**: `@tree`, `@bst`, `@avl`, `@rbtree`, `@trie`, `@segment`, `@btree`, `@bplustree`, `@heap`.
- **Level-Order Array**: `[10, 5, 15, null, 7]` with inline decorators `:R` / `:B` (Red-Black), `(bf=+1)` / `[-1]` (badges), and `*` (highlight/terminal).
- **Indented Outline**: Indented parent/child lines with optional `edgeLabel: nodeLabel` (ideal for `@trie` and n-ary trees).

| Field | Type | Description |
| --- | --- | --- |
| `kind` | `string` | `binary \| bst \| avl \| rbtree \| nary \| trie \| segment \| btree \| bplustree \| heap`. |
| `nodes` | `Array` | Level-order array for binary/BST/AVL/RB/Heap trees (`null` marks empty slots). |
| `root` | `object` | Nested tree node `{ id?, label?, keys?, left?, right?, children?, color?, badge?, range?: [l, r], lazy?, edgeLabel?, highlighted?, isTerminal? }`. |
| `traverse` | `string` | Initial traversal bar mode: `none \| preorder \| inorder \| postorder \| levelorder`. |
| `leafChain` | `boolean` | Draw horizontal linked-list arrows across leaves (defaults to `true` for `bplustree`). |
| `showNullLeaves` | `boolean` | Render explicit `NIL` sentinel leaves on missing binary children. |
| `steps` | `Array` | Custom algorithm step sequence `[{ title?, caption?, highlight?, visited?, edges?, badges?, values? }]`. |

</details>

---

## 5. CS Data Structures, Graphs, and Finite State Automata

![CS Data Structures and FSM Simulator Showcase](docs/assets/preview-ds-automata.png)

- **Linear & Associative Structures**: Visualize 1D/2D **arrays** (with sliding `window` and named `pointers`), singly/doubly/circular **linked lists** (`1 -> 2 -> 3`, `A <-> B`, `cycleTo`), **stacks / queues / deques**, and **hash tables** (`chaining` collision lists and `probing` arcs with live load factor `α`).
- **Deterministic Graph Layouts**: Auto-selects Sugiyama layered DAG layout or seeded Fruchterman–Reingold force layout for weighted/unweighted directed and undirected graphs.
- **Interactive DFA / ε-NFA Simulator (`@fsm`)**: Type any test string live to step through input tape chips, ε-closures, active state sets, double-ring accept states, and `ACCEPTED / REJECTED` verdicts.
- **Universal Step Player**: Author `steps` with play/pause, playback speed, scrubbing, keyboard arrow support, and off-screen auto-pause.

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

<details>
<summary>📖 <code>fv-ds</code> / <code>@fsm</code> Full Syntax, Directives & Field Reference</summary>

### Directives & L1 Shorthands
- **Directives**: `@ds`, `@array`, `@list` / `@linked-list`, `@stack`, `@queue`, `@deque`, `@hash` / `@hash-table`, `@graph`, `@fsm`.
- **L1 Linked List**: `10 -> 20 -> 30` (singly) or `A <-> B <-> C` (doubly).
- **L1 Graph / FSM**: `-> q0` (start state), `((q2))` (accept state), `u -> v: label` (directed edge), `u -- v: weight` (undirected edge). Use `eps` or `ε` for epsilon transitions.

| Type | Key YAML Fields |
| --- | --- |
| `array` | `values` (or 2D `matrix`), `pointers: { L: 0, R: 2 }`, `window: [l, r]`, `highlight: [idx]`, `indexStart`. |
| `linked-list` | `values` (or `nodes`), `doubly: boolean`, `cycleTo: number`, `pointers`, `highlight`. |
| `stack` / `queue` / `deque` | `items: [...]`, `capacity?: number`, `highlight`. |
| `hash-table` | `mode: "chaining" \| "probing"`, `size: number`, `buckets: { 0: ["k:v"] }`, `probes: [{ from, to, label? }]`, `hashFn?`. |
| `graph` | `nodes`, `edges: [[u, v, weight?]]`, `directed: boolean`, `layout: "auto" \| "sugiyama" \| "force"`, `highlight`, `highlightEdges`. |
| `fsm` | `start` / `startState`, `accept` / `acceptStates`, `transitions` / `edges`, `input: "abba"`, `layout`. |
| **Shared (`steps`)** | `steps: [{ title?, caption?, highlight?, visited?, edges?, pointers?, window?, values? }]`. |

</details>

---

## 6. Systems Bitfields, IEEE 754, and Struct Memory Alignment

![Bitfields IEEE 754 and Struct Memory Alignment Showcase](docs/assets/preview-mem-systems.png)

- **Interactive 64-Bit Bitfields (`@bitfield`)**: Exact `BigInt` bit manipulation with built-in `ieee754-fp32`, `ieee754-fp16`, `ieee754-bf16`, `riscv-r`, `ipv4`, and `tcp` presets—click any bit cell to flip `0`/`1`, enter floats or hex directly, or jump to `-0`, `Min Sub`, `+Inf`, and `NaN`.
- **C / Rust Struct Byte Alignment (`@struct`)**: Paste raw C/Rust struct syntax to inspect exact byte offsets, hatched padding waste, `x64`/`x86` & `pack(1/4/8)` toggles, and side-by-side **Compare Optimal Reorder** byte savings.
- **Stack & Heap Topology (`@memory`)**: Diagram stack frames (`rbp`/`rsp` tags) with curved Bezier pointers pointing into heap allocations.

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

<details>
<summary>📖 <code>fv-mem</code> Full Syntax, Directives & Field Reference</summary>

### Directives & L1 Shorthands
- **`@bitfield`**: `name: width` lines, explicit bit ranges (`31: sign`, `30..23: exp`, `22..0: mantissa`), or `preset: ieee754-fp32 | ieee754-fp16 | ieee754-bf16 | riscv-r | ipv4 | tcp`.
- **`@struct`**: Paste standard C/Rust struct declarations directly (`struct Foo { char a; int b; double c; }`) or supply YAML `fields`.
- **`@memory`**: Multi-region Stack/Heap/Static/Code diagrams with cross-region pointers.

| Mode | Key YAML Fields |
| --- | --- |
| `@bitfield` | `preset`, `bits`, `bitsPerRow`, `bitOrder: "msb" \| "lsb"`, `fields: [{ name, bits, color?, description? }]`, `value` (safe integer or quoted hex/int/bin string — quote values exceeding `±(2^53 - 1)`, e.g. `value: "0xffffffffffffffff"`), `floatValue`, `ieee754: "fp32" \| "fp16" \| "bf16"`, `interactive: boolean`. |
| `@struct` | `struct` / `fields: [{ name, type, size?, align?, color?, note? }]`, `arch: "x64" \| "x86"`, `pack: "auto" \| 1 \| 2 \| 4 \| 8`, `bytesPerRow`, `compareOptimal: boolean`. |
| `@memory` | `regions: [{ id, title, kind: "stack" \| "heap" \| "static" \| "code", slots: [{ id, label, value, address?, tag?, ref?, color? }] }]`, `pointers: [{ from, to, label?, color? }]`. |

</details>

---

## 7. Matrices, Attention Heatmaps, and 2D Linear Transformations

![Matrices Attention Heatmaps and 2D Linear Transformations Showcase](docs/assets/preview-matrix-transform.png)

- **2D Linear Transformation Stage (`@transform`)**: Smoothly morph the coordinate grid from $I$ to $M$ (or composed `factors`), showing the determinant area parallelogram (warm red when $\det < 0$), transformed unit circle, eigenvector spans, custom `vectors`, and live `det / tr / rank / λ` readouts.
- **Attention & Numeric Heatmaps**: Enable `heatmap: true` with token `rowLabels` / `colLabels`, perceptually uniform colormaps (`viridis`, `coolwarm`, `plasma`, etc.), and automatic contrast-adaptive cell text.
- **Interactive Matrix Algebra (`equation`)**: Define `A`, `B`, and `op: "*"` (`"+"` / `"-"`) to auto-compute `C`; hover or tap any `C[i][j]` cell to highlight row `i` of `A`, column `j` of `B`, and expand the full dot-product sum.
- **Block Matrices & Custom Brackets**: L1 whitespace matrices support `|` / `---` partition lines and `square`, `round`, `det`, `norm`, or `none` brackets.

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

<details>
<summary>📖 <code>fv-matrix</code> / <code>@transform</code> Full Syntax & Field Reference</summary>

| Mode | Key YAML Fields |
| --- | --- |
| **Single / Block Matrix** | `data: [[...]]` (or L1 whitespace rows with `\|` and `---` splits), `brackets: "square" \| "round" \| "det" \| "norm" \| "none"`, `rowSplits`, `colSplits`, `rowLabels`, `colLabels`, `precision`, `showValues`. |
| **Heatmap** | `heatmap: true`, `colormap: "viridis" \| "coolwarm" \| "plasma" \| "fresh" \| "ocean" \| "sunset" \| "ink"`, `heatmapScale: "local" \| "shared" \| "symmetric"` (default `"local"`: per-matrix range; `"shared"` pools min–max across matrices sharing a colormap; `"symmetric"` uses a zero-centered `[-M, M]` range). |
| **Equation Explorer** | `equation: { op: "*" \| "+" \| "-", A: [[...]], B: [[...]] }` (computes `C` automatically with interactive row × column dot-product expansion). |
| **2D Transform (`@transform`)** | `matrix: [[a, b], [c, d]]`, `factors: [M1, M2, ...]` (composition), `vectors: [{ x, y, label?, color? }]`, `showUnitCircle`, `showEigenvectors`, `initialT` (`0`–`1`), `range`, `presets`. |

````markdown
```fv-matrix
title: Shared & Zero-Centered Heatmap Scales
heatmap: true
heatmapScale: shared # "local" (default) | "shared" | "symmetric"
matrices:
  - [[0, 0.5, 1], [0.1, 0.2, 0.9]]
  - [[100, 150, 200], [110, 120, 190]]
```
````

</details>

---

## 8. Sandboxed HTML Micro-Experiments

![Sandboxed HTML Black Hole Accretion Disk Showcase](docs/assets/preview-sandbox-html.png)

- **Inline or Vault-Backed HTML**: Start directly with `<` for inline micro-components, or point `src:` to a `.html` file in your vault (for example `demos/wave-lab.html`, created inside your vault) with 300 ms debounced live hot-reload.
- **Strict Iframe & CSP Isolation**: Always executes inside `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` (never `allow-same-origin`) with strict CSP. New installs default to `network: none` (offline); existing saved preferences (`none` or `cdn`) are preserved on upgrade, inline HTML blocks inherit the plugin default, and file-backed blocks may override per block with `network: none` or `network: cdn`.
- **Host Controls & Theme Sync**: Expose native Obsidian sliders, boolean toggles, and presets via YAML `params`, inject JSON `props`, and stay synced with light/dark theme switches through the injected `window.fastviz` SDK.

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

<details>
<summary>📖 <code>fastviz-html</code> Config & <code>window.fastviz</code> SDK Reference</summary>

| Field | Type | Description |
| --- | --- | --- |
| *(inline)* | HTML string | Any block starting with `<` renders directly as inline HTML inside the sandboxed iframe (inherits plugin default `sandboxDefaultNetwork`). |
| `src` | `string` | Vault-relative `.html` file path (must exist in your vault; auto hot-reloads on edit with 300 ms debounce). |
| `height` | `number` | Fixed iframe height in pixels (`120`–`2400`), or call `window.fastviz.setHeight(px)` from inside the page. |
| `network` | `"none" \| "cdn"` | Per-block CSP network override (`none` blocks all external fetches; `cdn` allows curated JS/CSS CDNs). New installs default to `none`; existing saved settings are preserved, and invalid values fail validation. |
| `params` / `presets` | `object` | Host numeric sliders (`[min, max, value]` or `{min, max, value?, step?}`) and boolean toggles (`{type: boolean, value?: true\|false}`), forwarded via `window.fastviz.onParams(cb)`. |
| `props` | `object` | Static JSON-serializable payload (≤ 64 KB) readable via `window.fastviz.props`. |
| `style` / `ui` / `title` | `string / boolean` | Color palette variables, optional built-in micro-UI stylesheet (`ui: true`), and card title. |

**Injected `window.fastviz` SDK**: `props`, `params`, `theme`, `onParams(fn)`, `onTheme(fn)`, `setHeight(px)`.

</details>

---

## 9. Pipeline Parallel Schedules

![Pipeline Parallel Schedule Showcase](docs/assets/preview-pipeline.png)

- **Synchronized Topology + Timeline**: Combines an isometric/flat SVG stage topology with a dual-layer Canvas swimlane timeline for 1F1B, GPipe, and interleaved pipeline schedules.
- **Interactive Playback & Narrative Steps**: Scrub through timestamps, adjust playback speed, toggle dependency arcs, and step through annotated pipeline phases.
- **Validated JSON Traces with Hot-Reload**: Reads Vault-relative `.json` trace files (up to 5 MB) with strict schema validation and automatic reload on save.

````markdown
```fastviz
template: pipeline-schedule
data: traces/1f1b-demo.json
height: 540
```
````

<details>
<summary>📖 <code>pipeline-schedule</code> Config Reference</summary>

| Field | Type | Description |
| --- | --- | --- |
| `template` | `"pipeline-schedule" \| "pipeline"` | Template identifier (or start the `fastviz` block with `@pipeline-schedule`). |
| `data` | `string` | Vault-relative `.json` trace file path (max 200 chars, no `..`, max 5 MB). |
| `height` | `number` | Viewport height in pixels (`120`–`2400`, default `640`). |

</details>

---

## Math Expression Syntax Reference

All `plot` and `plot3d` expressions are compiled through a custom lexer, Pratt parser, AST validator, constant folder, and closure evaluator with zero `eval` / `new Function` (`plot3d` sampling also runs in a background Web Worker when available):

| Category | Supported Syntax & Built-Ins |
| --- | --- |
| **Constants** | `pi` (also typographic `π`), `tau` ($2\pi$), `e` |
| **Operators** | `+`, `-` (also typographic `−`), `*` (also `×`), `/`, `^` (right-associative: `2^3^2 = 512`, `-2^2 = -4`), comparisons `<`, `<=`, `>`, `>=`, `==`, `!=` (lower precedence than arithmetic, yield `1` / `0`, non-finite yields `NaN`, no chaining), implicit multiplication (`2x`, `2pi`, `2π`, `3(x + 1)`, and declared variable/param before parens like `x(x + 1)`) |
| **Trig & Hyperbolic** | `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh` |
| **Exponential & Roots** | `exp`, `ln`, `log`, `log10`, `log2`, `sqrt`, `cbrt`, `pow`, `hypot` |
| **Piecewise & Clamping** | `if(cond, a, b)` & `select(cond, a, b)` (returns `a` when `cond > 0`, else `b`), `step(x)`, `clamp(x, lo, hi)`, `lerp(a, b, t)` |
| **Rounding & Helpers** | `abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `fract`, `mod`, `min`, `max`, `sinc` (`sin(x)/x` with removable singularity `sinc(0) = 1`), `deg`, `rad` |

> **Syntax notes & counterexamples**:
> - `if(cond, a, b)` tests `cond > 0`, **not** `cond != 0`: `if(x, sin(x)/x, 1)` evaluates to `1` for all `x <= 0` (e.g., at `x = -2` it yields `1`, whereas `sinc(-2) ≈ 0.45465`). Use `sinc(x)` for the removable singularity $\sin(x)/x$.
> - Unknown function calls (e.g., `sni(x)`) are rejected with `EXPR_UNKNOWN_FUNCTION`; top-level `=` is only for implicit equations (`F(x, y) = c`), not arbitrary assignments.

---

## Installation

- **Obsidian Community Plugins** *(once listed)*: Open **Settings → Community plugins → Browse**, search for **FastViz**, install, and enable.
- **BRAT Auto-Updates**: Install **BRAT** from Community Plugins → **Add Beta plugin** → enter `LieuxC/obsidian-fastviz`.
- **Manual Install**: Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/LieuxC/obsidian-fastviz/releases) and copy them into `<Vault>/.obsidian/plugins/fastviz/`.

---

## Local Development and Verification

Requires **Node.js >= 22**:

```sh
npm install
npm test                  # Run full Vitest unit, template mount, README/gallery & compliance suite (no zero-test pass)
npm run lint              # Type-checked eslint-plugin-obsidianmd + stylelint-config-obsidianmd (--max-warnings 0)
npm run build             # Type-check (tsc --noEmit), bundle main.js (UTF-8 + gzip worker), and enforce < 1,536,000 byte budget
node scripts/check-bundle-size.mjs main.js  # Shared CI/release strict bundle size gate
npm run preview:readme    # Re-render all @2x README preview screenshots via Headless Chrome
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<Vault>/.obsidian/plugins/fastviz/` to test locally. See [`docs/RELEASING.md`](docs/RELEASING.md) for the release checklist.

## License

[MIT](LICENSE)
