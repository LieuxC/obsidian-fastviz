# FastViz

**English** | [简体中文](README.zh-CN.md)

Interactive 2D/3D mathematical plots, Venn & Euler diagrams, trees & CS data structures, finite state automata, interactive bitfields & struct memory alignment, matrices & 2D linear transformations, sandboxed HTML micro-components, and pipeline schedules directly inside Obsidian desktop and mobile notes — **static-by-default, on-demand WebGL, zero `eval`, one-click PNG copy, PDF export ready**.

![FastViz 3D Surface Finishes Preview](docs/assets/preview-3d-finishes.png)

## Why FastViz?

Technical notes often get stuck between static screenshots you cannot explore and live Three.js canvases or iframes that exhaust Chromium's WebGL context limit (8–16 contexts) and drain battery on long notes.

FastViz enforces a strict, lightweight lifecycle:
- **Static-by-default, activate on demand**: 3D charts render via a Canvas 2D fallback until scrolled into view or clicked, then lease a WebGL context from a bounded pool and release it with a crisp snapshot when idle or off-screen.
- **Zero `eval` math engine**: Expressions compile via a custom lexer, Pratt parser, AST validator, and stack bytecode VM.
- **Command Palette Gallery**: Press `Cmd/Ctrl + P` and run **FastViz: Insert visualization template...** to browse and insert 30 curated interactive templates.
- **One-click PNG Copy & PDF Print**: Every chart and template toolbar includes **Copy PNG** (clipboard), **Export PNG** (vault attachment), live **Style** switching, and clean `@media print` styling for Obsidian PDF export.

> **Full Desktop & Mobile (iOS / iPadOS / Android) support (`isDesktopOnly: false`)**: universal pan & zoom across all charts and templates, two-finger pinch-to-zoom, scroll-safe tap-to-interact touch guard, tap-to-inspect readouts, zero-latency static 3D orbit, and mobile WebGL/DPR memory protection.

---

## Code Blocks at a Glance

FastViz registers 4 core block languages and 5 dedicated template aliases (every template can also be invoked inside `fastviz` via `@directive` or `template:`):

| Code Block | Purpose | Rendering & Interaction Highlights |
| --- | --- | --- |
| `plot` | 2D functions, parametric, polar & implicit curves, fills, Riemann sums, vector fields | Adaptive sampler + Marching Squares + RK4 streamlines + SVG |
| `plot3d` | 3D explicit, parametric & implicit surfaces, space curves, points & vectors | Canvas 2D fallback + on-demand Three.js WebGL + 6 finishes |
| `fv-venn` | 2–4 set Venn diagrams, area-proportional Euler (`@euler`), SQL JOIN presets | Exact atomic-region boolean evaluator + SVG clip/mask highlights |
| `fv-tree` | 10 tree variants (Binary, BST, RB, AVL, Trie, Segment, B/B+Tree, Heap dual view) | Strict L/R offsets + subtree collapse + 4-order auto-traversal |
| `fv-ds` | Arrays/windows, linked lists, stacks/queues, hash tables, graphs, DFA/ε-NFA (`@fsm`) | Deterministic Sugiyama/force layouts + live FSM string simulator |
| `fv-mem` | 64-bit bitfields/IEEE 754 (`@bitfield`), struct alignment (`@struct`), stack/heap (`@memory`) | Click-to-flip bits + RFC packet headers + optimal reorder savings |
| `fv-matrix` | Block matrices, attention heatmaps, `A × B = C` explorer, 2D linear transforms (`@transform`) | Hover row×col dot-product + animated grid morph + eigenvectors |
| `fastviz-html` | Interactive HTML / Canvas / WebGL / D3 mini-experiments | `sandbox="allow-scripts"` iframe + CSP + `window.fastviz` SDK |
| `fastviz` | Unified template host (`@euler`, `@rbtree`, `@fsm`, `@bitfield`, `@transform`, `pipeline-schedule`) | Shared toolbar, style switcher, PNG copy/export & view save |

---

## 1. 2D Math, Calculus & Dynamical Systems (`plot`)

![FastViz 2D Interactive Plot Preview](docs/assets/preview-2d-plot.png)

Supports **L1 shorthand** (one formula per line with piecewise `if` / `step` / `clamp`) and **L2 YAML** configuration:
- **Curves**: `y`, `parametric`, `polar` (+ `polarGrid: true`), and `implicit` (`F(x, y) = c` via Marching Squares with saddle disambiguation). Each curve accepts `color`, `dashed`, `width`, `opacity`, and `label`.
- **Integrals & Shading**: `fill` (`where: "all" | "y1>=y2" | "y1<=y2"`) and `riemann` (`left | right | midpoint | trapezoid`) with live `S_n`, Simpson reference `∫f(x)dx`, and `|error|` readouts.
- **Vector Fields**: `vectorField` (`dx`, `dy`, `density`, `streamlines: true`, `seeds`) with interactive click-to-drop RK4 streamlines.
- **Primitives & Controls**: `vectors`, `points`, `params` sliders + `presets`, and scalar `readout`.

````markdown
```plot
title: Interactive Riemann Sum ∫ sin(x) dx
style: fresh
x: [-0.4, 3.6]
yRange: [-0.25, 1.35]
y:
  - { expr: sin(x), color: sky, width: 2.5, label: sin(x) }
riemann:
  expr: sin(x)
  domain: [0, pi]
  n: N
  method: midpoint
params:
  N: { min: 4, max: 64, value: 12, step: 1 }
height: 340
```
````

---

## 2. 3D Surfaces & Implicit Isosurfaces (`plot3d`)

Combine **5 styles** (`fresh`, `ocean`, `sunset`, `academic`, `monochrome`), **6 physical finishes** (`standard`, `glass`, `jelly`, `clay`, `editorial`, `holo`), anti-aliased **contours**, and **floorProjection** with explicit `z`, `parametric`, and 3D `implicit` surfaces, plus 3D `curves`, `points`, and `vectors`.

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

---

## 3. Venn & Area-Proportional Euler Diagrams (`fv-venn` / `@euler`)

- **2–4 Set Venn**: Symmetric circles for 2–3 sets and 4 tilted ellipses covering all 16 regions for 4 sets.
- **L1 Auto-Intersection**: Write `A: [1, 2, 3]` and `B: [2, 3, 4]` to compute all disjoint atomic regions automatically.
- **Set Algebra & SQL JOIN Presets**: Live boolean expression input (`&`/`∩`, `|`/`∪`, `^`/`⊕`, `-`/`\`, `!`/`~`/`¬`/`'`), `universe` complement box, and `presets: sql-join`.
- **Area-Proportional Euler (`@euler`)**: Numerically solves circle radii and pairwise distances (`< 1%` error), including strict subsets and disjoint sets.

````markdown
```fv-venn
title: SQL JOIN Semantics
universe: { label: "U (All Rows)", size: 200 }
sets:
  - { id: A, label: "Orders (A)", size: 120 }
  - { id: B, label: "Customers (B)", size: 90 }
intersections:
  "A & B": { size: 45, label: "Matched" }
presets: sql-join
```
````

---

## 4. Trees & Advanced Tree Structures (`fv-tree`)

Supports **10 tree variants** (`binary`, `bst`, `avl`, `rbtree`, `trie`, `segment`, `btree`, `bplustree`, `heap`, `generic`) via `@directive` or `kind:`:
- **Shorthand inputs**: LeetCode level-order arrays (`[10:B, 5:R, 15:R, null, 7:B*]`), indented outlines (`edge: node`), or nested YAML `root`.
- **Inline decorators**: `:R` / `:B` (Red-Black), `(bf=+1)` / `[-1]` (AVL balance factors), `*` (highlight / terminal).
- **Rich interactions**: Strict binary left/right offsets, click-to-collapse subtrees, hover root-to-node ancestor path, 4-order auto-traversal playback (Pre/In/Post/Level), and `@heap` dual tree + array cross-highlighting.

````markdown
```fv-tree
@heap
[50, 30, 40, 10, 20, 35, 25]
```
````

---

## 5. CS Data Structures & Finite State Automata (`fv-ds` / `@fsm`)

Covers **arrays** (1D/2D, sliding `window`, named `pointers`), **singly/doubly/circular linked lists** (`1 -> 2 -> 3`, `A <-> B`, `cycleTo`), **stacks/queues/deques**, **hash tables** (`chaining` & open-addressing `probing`), **graphs** (deterministic Sugiyama layered DAG & seeded Fruchterman-Reingold force layouts), and **DFA / ε-NFA automata (`@fsm`)**.

- Universal `steps` player with Play/Pause, speed control, scrubbing, keyboard navigation, and off-screen auto-pause.
- `@fsm` ships with a live test-string input box, tape chips, double-ring accept states, `eps`/`ε` closure simulation, and `ACCEPTED / REJECTED` badges.

````markdown
```fv-ds
@fsm
-> q0
((q2))
q0 -> q1: a
q1 -> q1: b
q1 -> q2: a
input: "abba"
```
````

---

## 6. Systems Bitfields, IEEE 754 & Memory Alignment (`fv-mem`)

- **Interactive Bitfields (`@bitfield`)**: Exact 64-bit `BigInt` bit manipulation with `ieee754-fp32` / `fp16` / `bf16` / `riscv-r` / `ipv4` / `tcp` presets; click any bit cell to flip 0/1 live, type floats, or jump to `-0`, `Subnormal`, `Infinity`, and `NaN`.
- **Struct Byte Alignment (`@struct`)**: Paste C/Rust struct fields to inspect byte offsets, hatched padding waste, `x64`/`x86` & `pack(n)` toggles, and side-by-side **Optimal Reorder** byte savings.
- **Stack & Heap Topology (`@memory`)**: Visualize stack frames (`rbp`/`rsp`) and curved Bezier pointers into heap allocations.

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

---

## 7. Matrices, Attention Heatmaps & 2D Linear Transforms (`fv-matrix` / `@transform`)

- **Block Matrices & Heatmaps**: L1 whitespace matrices with `|` / `---` splits, custom brackets (`square`, `round`, `det`, `norm`), and `heatmap: true` with token `rowLabels`/`colLabels`.
- **Interactive Matrix Algebra (`equation`)**: Auto-computes `C = A * B` (or `+`/`-`); hover any `C[i][j]` cell to highlight row `i` of `A`, column `j` of `B`, and expand the full dot-product formula.
- **2D Linear Transformation Stage (`@transform`)**: Smoothly morphs the unit grid from $I$ to $M$ (or composed `factors`), showing the determinant parallelogram (warm red when $\det < 0$), transformed unit circle, eigenvector spans, and live `det / tr / rank / λ` readouts.

````markdown
```fv-matrix
@transform
title: Symmetric Stretch & Orthogonal Eigenvectors
matrix: [[2, 1], [1, 2]]
vectors: [{ x: 1, y: 0.4, label: v }]
initialT: 1
```
````

---

## 8. Sandboxed HTML (`fastviz-html`) & Pipeline Schedules (`pipeline-schedule`)

![FastViz Sandboxed HTML Black Hole Preview](docs/assets/preview-sandbox-html.png)

- **`fastviz-html`**: Embed inline HTML (starting with `<`) or external vault `.html` files (`src:`) with host sliders, presets, 300 ms debounced hot-reload, automatic theme sync, and strict `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` isolation (`network: none` or whitelisted `cdn`).
- **`pipeline-schedule`**: Use `template: pipeline-schedule` inside `fastviz` for synchronized isometric topologies and dual-layer Canvas swimlane schedules.

---

## Math Expression Syntax

- **Constants**: `pi`, `tau` ($2\pi$), `e`
- **Operators**: `+`, `-`, `*`, `/`, `^` (right-associative), implicit multiplication (`2x`, `2pi`, `3(x+1)`)
- **Built-in functions**:
  - Trig & hyperbolic: `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh`
  - Exponential & roots: `exp`, `ln`, `log`, `log10`, `log2`, `sqrt`, `cbrt`, `pow`, `hypot`
  - Piecewise, rounding & helpers: `if(cond, a, b)`, `select(cond, a, b)`, `step(x)`, `clamp(x, lo, hi)`, `lerp(a, b, t)`, `fract(x)`, `sinc(x)`, `deg(rad)`, `rad(deg)`, `abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `mod`, `min`, `max`

---

## Installation & Local Development

- **BRAT Auto-Updates**: Install **BRAT** from Community Plugins → **Add Beta plugin** → `LieuxC/obsidian-fastviz`.
- **Manual / Local Build** (Node.js >= 22):

```sh
npm install
npm test          # Run Vitest unit & template mount suite
npm run lint      # ESLint + architectural boundary checks
npm run build     # Type-check and bundle production main.js
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<Vault>/.obsidian/plugins/fastviz/`. See [`docs/RELEASING.md`](docs/RELEASING.md) and [`docs/DECISIONS.md`](docs/DECISIONS.md) for release and architecture details.

## License

[MIT](LICENSE)
