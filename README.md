# FastViz

**English** | [简体中文](README.zh-CN.md)

Interactive 2D/3D mathematical plots, sandboxed HTML demos, and engineering pipeline schedules directly inside Obsidian desktop notes — **static-by-default, on-demand WebGL, zero `eval`**.

![FastViz 3D Surface Finishes Preview](docs/assets/preview-3d-finishes.png)

## Why FastViz?

Technical notes often get stuck between two bad choices: static screenshots you cannot rotate or tweak, or live Three.js canvases and raw iframes that quickly exhaust Chromium's WebGL context limit (8–16 contexts) and drain battery on long notes.

FastViz solves this with a strict lifecycle:
- **Static-by-default, activate on demand**: 3D charts render via a lightweight Canvas 2D fallback until scrolled into view or clicked, then seamlessly lease a WebGL context from a bounded pool.
- **Idle & off-screen eviction**: When a 3D chart goes idle or scrolls off-screen, FastViz captures a crisp snapshot and releases the WebGL context. HTML sandboxes pause `requestAnimationFrame` off-screen and unload after a configurable delay.
- **Safe math engine**: All expressions are compiled by a custom lexer, Pratt parser, AST validator, and stack bytecode VM — never `eval` or `new Function`.
- **Print & PDF export ready**: 2D SVG plots, 3D static previews, pipeline views, and embedded `fastviz-html` blocks all render cleanly when exporting notes to PDF.

> Desktop only (`isDesktopOnly: true`).

---

## Code Blocks at a Glance

| Code Block | Purpose | Rendering Engine |
| --- | --- | --- |
| `plot` | 2D explicit functions, parametric curves, vectors & markers | Adaptive sampler + SVG |
| `plot3d` | 3D explicit, parametric & implicit surfaces, curves, points & vectors | Canvas 2D fallback + on-demand Three.js WebGL |
| `fastviz-html` | Interactive HTML / Canvas / WebGL / D3 mini-experiments | `sandbox="allow-scripts"` iframe + CSP + `window.fastviz` SDK |
| `fastviz` | Structured engineering templates (`pipeline-schedule`) | Isometric SVG topology + dual-layer Canvas timeline |

Both `plot` and `plot3d` support **shorthand mode** (one formula per line, `#` / `%%` comments allowed) and **YAML configuration mode** (sliders, presets, readouts, styles, finishes, saved views).

---

## 1. 3D Surfaces & Implicit Isosurfaces (`plot3d`)

FastViz ships with **5 color styles** (`fresh`, `ocean`, `sunset`, `academic`, `monochrome`) and **6 orthogonal 3D surface finishes** (`standard`, `glass`, `jelly`, `clay`, `editorial`, `holo`), plus toggleable anti-aliased **surface contours** (`contours: true`) and **floor contour projections** (`floorProjection: true`). All options can be live-previewed from the top-right **Appearance** popover and saved back to Markdown.

| Finish | Name | Visual Character |
| --- | --- | --- |
| `standard` | Standard | Classic Phong shading with soft specular highlights |
| `glass` | Liquid Glass | Real Three.js PBR transmission & refraction, RGB prism dispersion, HDR studio softbox reflections |
| `jelly` | Translucent Jelly | Dual-layer PBR gel: blurred translucent core + backlit subsurface glow + crisp wet clearcoat |
| `clay` | Sculpted Clay | Procedural studio MatCap matte porcelain & plaster finish |
| `editorial` | Editorial | Gooch warm/cool tone shading with crisp ink silhouettes — ideal for papers & lectures |
| `holo` | Hologram | Translucent glowing contour rings with Fresnel rim highlights |

### Quick Example (YAML Mode)

````markdown
```plot3d
title: Translucent Jelly Wave
style: sunset
finish: jelly
floorProjection: true
z: 1.35 * exp(-0.35 * (x^2 + y^2)) + 0.32 * cos(1.6 * x) * cos(1.6 * y)
x: [-2.6, 2.6]
y: [-2.6, 2.6]
height: 400
```
````

Or plot 3D implicit isosurfaces $F(x, y, z) = c$ (marching cubes with smooth gradient normals), parametric surfaces, 3D curves, points, and vectors:

````markdown
```plot3d
title: Dual-Charge Equipotential Surface
style: sunset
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

## 2. 2D Functions, Parametric Curves & Vectors (`plot`)

![FastViz 2D Interactive Plot Preview](docs/assets/preview-2d-plot.png)

Adaptive curvature subdivision automatically splits at asymptotes (`tan(x)`, `1/x`) and domain boundaries without drawing spurious vertical lines. Hover to snap to exact `(x, y)` coordinates, drag to pan, click to enable scroll zoom, and click `1:1` for equal aspect ratio.

````markdown
```plot
title: Lissajous Curve & Rotating Vector
style: fresh
x: [-pi, pi]
yRange: [-1.55, 1.55]
y:
  - a * sin(k * x)
parametric:
  - x: 1.25 * sin(3 * t)
    y: 1.15 * sin(2 * t)
    t: [-pi, pi]
vectors:
  - dx: a * cos(theta)
    dy: a * sin(theta)
    color: rose
    label: v
points:
  - x: a * cos(theta)
    y: a * sin(theta)
    color: sky
    label: P
params:
  a: [0.3, 1.4, 1.05]
  k: { min: 1, max: 6, value: 2, step: 0.1 }
  theta: [0, 6.28, 0.85]
  presets:
    Harmonic: { a: 1.05, k: 2, theta: 0.85 }
    Aligned: { a: 1.2, k: 4, theta: 1.57 }
readout:
  - { label: "|v|", expr: a, precision: 2 }
  - { label: "P.x", expr: a * cos(theta), precision: 2 }
  - { label: "P.y", expr: a * sin(theta), precision: 2 }
height: 320
```
````

---

## 3. Sandboxed Interactive HTML (`fastviz-html`)

![FastViz Sandboxed HTML Black Hole Preview](docs/assets/preview-sandbox-html.png)

Embed inline HTML or reference `.html` files inside your vault with host-managed parameter sliders, presets, automatic theme syncing, 300 ms debounced disk hot-reload, and PDF export support.

````markdown
```fastviz-html
src: visualizations/black-hole.html
title: Relativistic Black Hole Accretion Disk
height: 420
network: none
style: ocean
ui: true
params:
  spin: [0, 0.99, 0.88]
  inclination: [0.04, 0.65, 0.14]
  doppler:
    type: boolean
    value: true
  presets:
    Gargantua: { spin: 0.92, inclination: 0.12, doppler: true }
    Schwarzschild: { spin: 0, inclination: 0.28, doppler: true }
```
````

### Security & Network Disclosure
- Every sandbox runs in `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` (**without** `allow-same-origin`), and the injected SDK clears Electron/Node globals (`require`, `process`, `Buffer`, etc.) inside the frame.
- **`network: none`**: Enforces `default-src 'none'` CSP — completely offline.
- **`network: cdn`** (configurable default in Settings): Only permits HTTPS resources from these 8 whitelisted public CDN/font domains: `cdn.jsdelivr.net`, `unpkg.com`, `cdnjs.cloudflare.com`, `esm.sh`, `cdn.plot.ly`, `d3js.org`, `fonts.googleapis.com`, and `fonts.gstatic.com`. You can switch the default to **Block network (offline)** in **Settings → FastViz** for zero outbound requests by default.

---

## 4. Pipeline Schedule Template (`fastviz`)

![FastViz Pipeline Schedule Preview](docs/assets/preview-pipeline.png)

Visualize distributed training schedules (such as GPipe / 1F1B) or multi-stage hardware execution traces from validated JSON files with synchronized isometric topology, swimlane timelines, playback controls, dependency arrows, and narrative stepping.

````markdown
```fastviz
template: pipeline-schedule
data: visualizations/pipeline-demo.json
height: 540
```
````

---

## Math Expression Syntax

- **Constants**: `pi`, `tau` ($2\pi$), `e`
- **Operators**: `+`, `-`, `*`, `/`, `^` (right-associative, `-x^2 = -(x^2)`), implicit multiplication (`2x`, `2pi`, `3(x+1)`, `2 sin(x)`)
- **Built-in functions**:
  - Trig & hyperbolic: `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`, `sinh`, `cosh`, `tanh`
  - Exponential & roots: `exp`, `ln`, `log`, `log10`, `log2`, `sqrt`, `cbrt`, `pow(x, y)`, `hypot(x, y)`
  - Rounding & clamping: `abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `mod(a, b)`, `min(...)`, `max(...)`, `clamp(x, lo, hi)`

For the complete field-by-field reference of all 4 block types and `window.fastviz` SDK APIs, see the detailed documentation in [README.zh-CN.md](README.zh-CN.md) or the sample vault in [`test-vault/`](test-vault/).

---

## Installation & Auto-Updates

### Option 1: Obsidian Community Plugins (Recommended once listed)
1. Open **Settings → Community plugins → Browse**.
2. Search for **FastViz**, click **Install**, then **Enable**.
3. Update anytime via **Settings → Community plugins → Check for updates**.

### Option 2: BRAT Auto-Updates (Available immediately)
1. Install and enable the **BRAT** plugin from Community Plugins.
2. Open BRAT settings → **Add Beta plugin** → enter `LieuxC/obsidian-fastviz`.
3. Enable **FastViz** in Community Plugins. BRAT will automatically pull new GitHub Releases on startup.

### Option 3: Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/LieuxC/obsidian-fastviz/releases/latest).
2. Place them in `<Vault>/.obsidian/plugins/fastviz/` and enable **FastViz** in Obsidian Settings.

---

## Local Development

Requires Node.js >= 22 and npm.

```sh
npm install
npm test          # Run Vitest unit & acceptance suite
npm run lint      # ESLint + architectural boundary checks
npm run build     # Type-check and bundle production main.js
```

Open [`test-vault/`](test-vault/) in Obsidian to test all features across light and dark themes. See [`docs/RELEASING.md`](docs/RELEASING.md) for the automated release workflow.

## License

[MIT](LICENSE)
