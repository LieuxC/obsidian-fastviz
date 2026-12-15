# FastViz

在 Obsidian 桌面端笔记里直接画可交互的 2D 函数、3D 曲面、隔离 HTML 演示和流水线调度图。

写数学或计算机笔记时经常遇到两个麻烦：静态贴图没法改参数、换视角；但如果每个代码块都直接塞一个常驻的 Three.js 实例或裸 iframe，一页笔记有十来张图时，Chromium 的 WebGL 上下文上限（通常 8～16 个）就会把前面的图挤掉，后台还会一直空转耗电。

FastViz 的做法是**默认静态、按需激活、闲置回收**：滚出视口或空闲超时后，3D 图会自动截帧退回轻量的静态预览并归还 WebGL 上下文，HTML 演示也会暂停帧循环并按策略卸载。所有数学表达式都经内置词法/语法分析器编译成栈式字节码求值，不使用 `eval` 或 `new Function`。

> 仅支持桌面端（`isDesktopOnly: true`）。

---

## 代码块速览

插件注册了四个代码块语言标识：

| 代码块 | 用途 | 渲染方式 |
| --- | --- | --- |
| `plot` | 2D 函数、参数曲线、向量与标记点 | 自适应采样 + SVG |
| `plot3d` | 3D 曲面、空间曲线、特征点与向量 | Canvas 2D 静态预览 + Three.js WebGL 按需激活 |
| `fastviz-html` | 自定义交互式 HTML / Canvas / JS 小实验 | `sandbox="allow-scripts"` 隔离 iframe + CSP |
| `fastviz` | 结构化工程可视化模板（目前内置 `pipeline-schedule`） | SVG 等轴测拓扑 + 双层 Canvas 时间轴 |

`plot` 和 `plot3d` 都支持两种写法：

- **简写模式（L1）**：不写 YAML 键名，一行一个公式，适合随手画图（支持 `#` 或 `%%` 注释）。
- **配置模式（L2）**：标准 YAML 键值，适合加参数滑块、限定坐标范围、改配色或保存视角。

---

## 1. 2D 函数与参数曲线（`plot`）

### 随手画（简写模式）

````markdown
```plot
sin(x)
cos(x)
0.25 * x
```
````

也可以带 `y =` 前缀。采样器会自动加密高曲率区段，并在 `tan(x)`、`1/x` 这类渐近线或定义域边界处自动断开，不会把正负无穷连成一条竖线。

### 带参数滑块、向量与读数（YAML 模式）

````markdown
```plot
title: 李萨如图形与旋转向量
style: fresh
x: [-pi, pi]
yRange: [-1.6, 1.6]
y:
  - a * sin(k * x)
parametric:
  - x: sin(3 * t)
    y: sin(2 * t)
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
  a: [0.2, 1.4, 1.0]
  k:
    min: 1
    max: 6
    value: 2
    step: 0.1
  theta: [0, 6.28, 0.8]
  presets:
    基础谐波: { a: 1.0, k: 2, theta: 0.8 }
    高频对齐: { a: 1.2, k: 4, theta: 1.57 }
readout:
  - label: 向量模长
    expr: a
    precision: 2
height: 340
```
````

### `plot` 支持的字段

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `y` | `string \| string[]` | — | 显式函数 `y = f(x)`，变量为 `x` 及 `params` 中声明的参数 |
| `parametric` | `object \| object[]` | — | 参数曲线 `{ x, y, t: [min, max] }`，变量为 `t` 及参数（可与 `y` 同时使用，总数 ≤ 8） |
| `vectors` | `object \| object[]` | — | 2D 向量箭头 `{ x?, y?, dx, dy, color?, width?, dashed?, label? }`（≤ 32 个；`x`/`y` 默认 `"0"`；可单独构图无需曲线） |
| `points` | `object \| object[]` | — | 2D 标记点 `{ x, y, color?, size?, label? }`（≤ 32 个；`size` `2`–`18`；可单独构图无需曲线） |
| `x` | `[min, max]` | `[-10, 10]` | 横轴初始范围；端点可写常量表达式（如 `"-2*pi"`）。仅含参数曲线/向量/标记点且未写 `x` 时会自动适配范围 |
| `yRange` | `[min, max]` | 自动 | 纵轴初始范围；省略时按曲线分位数及向量/点范围自动留白 |
| `params` | `Record<string, ...>` | `{}` | 数值参数滑块（最多 6 个），支持 `[min, max, value]` 或 `{ min, max, value?, step? }`；另可写 `presets`（最多 12 个快捷按钮） |
| `readout` | `object \| Array \| Record` | — | 只读标量读数栏（≤ 8 项），支持 `{ label, expr, precision? }`、数组或 `{ 标签: 表达式 }` 简写（`precision` 为 `0`–`8` 的整数） |
| `style` | `string` | 跟随设置 | 配色预设：`fresh` / `ocean` / `sunset` / `academic` / `monochrome` |
| `height` | `number` | `320` | 图表高度（`200`–`1200` 像素） |
| `title` | `string` | `null` | 标题（≤ 100 字符） |

---

## 2. 3D 曲面（`plot3d`）

### 随手画（简写模式）

````markdown
```plot3d
sin(sqrt(x^2 + y^2)) / (1 + 0.15 * (x^2 + y^2))
```
````

最多可以叠加 4 张曲面（每行一个表达式，可带 `z =`）。

### 参数曲面与视角配置（YAML 模式）

````markdown
```plot3d
title: 环面（Torus）
style: ocean
parametric:
  x: (R + r * cos(v)) * cos(u)
  y: (R + r * cos(v)) * sin(u)
  z: r * sin(v)
  u: [0, 2*pi]
  v: [0, 2*pi]
zRange: [-1.5, 1.5]
params:
  R: [1.2, 3.0, 2.0]
  r: [0.3, 1.2, 0.7]
resolution: 72
wireframe: false
view:
  yaw: -42
  pitch: 28
  distance: 3.1
height: 400
```
````

也可以省略曲面或叠加 `vectors`、`params.presets` 与 `readout` 演示三维向量与标量读数：

````markdown
```plot3d
title: 空间向量与标量读数
x: [-2, 2]
y: [-2, 2]
zRange: [0, 3]
vectors:
  - dx: a * cos(phi)
    dy: a * sin(phi)
    dz: h
    color: rose
    label: v
params:
  a: [0.5, 2.0, 1.4]
  phi: [0, 6.28, 0.8]
  h: [0.5, 2.5, 1.5]
  presets:
    - label: 水平参考
      values: { a: 1.5, phi: 0, h: 0.5 }
    - label: 高仰角
      values: { a: 1.2, phi: 1.57, h: 2.2 }
readout:
  模长: sqrt(a^2 + h^2)
```
````

### `plot3d` 支持的字段

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `z` | `string \| object \| Array` | — | 显式曲面 `z = f(x, y)`；写成对象 `{ expr, color?, opacity?, resolution?, wireframe?, label? }` 可单独定制外观 |
| `parametric` | `object \| object[]` | — | 参数曲面 `{ x, y, z, u, v, color?, opacity?, resolution?, wireframe?, label? }`（曲面总数 ≤ 4；YAML 模式下也可不写曲面，仅绘制空间曲线/点/向量） |
| `implicit` | `string \| object \| Array` | — | 3D 隐式等值面 $F(x, y, z) = c$；支持简写字符串（含 `F(x,y,z) = c` 等式）或对象 `{ expr, iso?, color?, opacity?, resolution?, wireframe?, label? }`（体素细分度 `8`–`48`，默认 `28`，拖动滑块自动降至 `18`；适合费米面、原子/分子轨道与极小曲面） |
| `curves` | `object \| object[]` | — | 3D 空间参数曲线 `{ x, y, z, t: [min, max], color?, dashed?, width?, label? }`（≤ 8 条，适合画投影垂线、交线或轨迹） |
| `points` | `object \| object[]` | — | 3D 空间特征点 `{ x, y, z, color?, size?, label? }`（≤ 16 个，适合标注切点、极值点） |
| `vectors` | `object \| object[]` | — | 3D 空间向量箭头 `{ x?, y?, z?, dx, dy, dz, color?, width?, dashed?, label? }`（≤ 32 个；`x`/`y`/`z` 默认 `"0"`，WebGL 与 Canvas 2D 静态渲染器同步支持） |
| `x`, `y` | `[min, max]` | `[-5, 5]` | 显式曲面的采样区间，支持 `"pi/2"` 等常量表达式（无曲面场景中也可用于显式指定轴范围） |
| `zRange` | `[min, max]` | 自动 | 固定 Z 轴色带与坐标框范围；省略时自动过滤奇点尖峰，并在含参数滑块时锁定包络量纲防止跳动 |
| `params` | `Record<string, ...>` | `{}` | 数值参数滑块定义（≤ 6 个），支持 `[min, max, value]` 或 `{ min, max, value?, step? }`；另支持 `presets` 快捷按钮（≤ 12 个） |
| `readout` | `object \| Array \| Record` | — | 只读标量读数栏（≤ 8 项），支持 `{ label, expr, precision? }`、数组或 `{ 标签: 表达式 }` 简写（`precision` 为 `0`–`8` 的整数） |
| `resolution` | `number` | `80` | 全局网格细分度（`10`–`200`）；微元贴片可在各自曲面内单独写 `resolution: 6` |
| `style` | `string` | 跟随设置 | 视觉风格预设（见下表） |
| `finish` | `string` | 跟随设置（`standard`） | 3D 表面渲染质感：`standard`（标准）/ `glass`（液态玻璃）/ `clay`（雕塑陶瓷）/ `editorial`（科学插画）/ `holo`（全息微光） |
| `contours` | `boolean` | `false` | 是否在 3D 曲面上叠加屏幕空间抗锯齿等高线（也可在顶栏「外观 ▾」面板实时切换） |
| `floorProjection` | `boolean` | `false` | 是否在底部坐标网格面上投影 2D 色彩与等高线（也可在顶栏「外观 ▾」面板实时切换） |
| `colormap` | `string` | 跟随风格 | 色带：`fresh` / `ocean` / `sunset` / `viridis` / `coolwarm` / `plasma` / `ink` |
| `opacity` | `number` | 单面 `1` / 多面 `0.8` | 主显式曲面透明度（`0.05`–`1`），便于透视观察切平面或底面投影 |
| `wireframe` | `boolean` | `false` | 是否加密显示等参网格线（无三角剖分对角线干扰，也可在工具栏直接切换） |
| `view` | `{ yaw, pitch, distance }` | `{-45, 30, 2.6}` | 相机方位角（度）、俯仰角（`-89`～`89`）、归一化距离（`1.2`–`10`） |
| `height` | `number` | `420` | 舞台高度（`200`–`1200` 像素） |
| `title` | `string` | `null` | 标题（≤ 100 字符） |

---

## 视觉风格预设与 3D 质感

默认使用 `fresh`（清新薄荷）配色与 `standard`（标准）3D 质感，可以在插件设置里改全局默认值，也可以点击单张图顶栏的 **「外观 ▾」** 轻液态玻璃面板实时试配配色、3D 质感与空间辅助开关，满意后点「保存」写回代码块：

| `style` 值 | 名称 | 2D 曲线特征 | 默认 3D 色带 | 适用场景 |
| --- | --- | --- | --- | --- |
| `fresh` | 清新薄荷（默认） | 天青 / 翠绿 / 珊瑚红，带柔和描边光晕 | `fresh`（深蓝→青绿→柔黄） | 日常笔记、讲义演示 |
| `ocean` | 蔚蓝深海 | 深海蓝 / 青色 / 靛蓝冷色系 | `ocean` | 波动方程、流场、复变函数 |
| `sunset` | 暖霞柔光 | 玫瑰红 / 琥珀橙 / 紫罗兰暖色系 | `sunset` | 能量分布、热力学、势能面 |
| `academic` | 经典学术 | Okabe-Ito 色盲友好调色板，无光晕锐利线条 | `viridis` | 论文草稿、打印或导出 PDF |
| `monochrome` | 极简墨韵 | 石墨灰阶 + 单点冰蓝强调，带细密等高网格 | `ink` | 几何结构、线框分析 |

3D 图表（`plot3d`）还支持 5 种与配色正交组合的表面质感（`finish`），并可自由叠加 `contours: true`（曲面等高线）与 `floorProjection: true`（底面等高线投影），WebGL 与 Canvas 2D 静态兜底同步支持：

| `finish` 值 | 名称 | 视觉特征 |
| --- | --- | --- |
| `standard` | 标准（默认） | 经典 Phong 光照与柔和高光 |
| `glass` | 液态玻璃 | 菲涅尔边缘通透高光 + 轻薄膜色散 + 细蚀刻线，多层透视层次极佳 |
| `clay` | 雕塑陶瓷 | 程序化工作室 MatCap 哑光陶瓷/石膏质感，去塑料感 |
| `editorial` | 科学插画 | Gooch 冷暖色调 + 轮廓墨线，背光面永不发黑，适合讲义与论文配图 |
| `holo` | 全息微光 | 深邃半透基底 + 边缘微光与发光等高环，暗色主题尤为惊艳 |

全部颜色均针对 Obsidian 亮色与暗色主题分别调校，切换主题时图表和导出 PNG 背景会自动同步。

---

## 数学表达式语法

表达式解析器支持常规数学书写习惯，包括**隐式乘法**：

- **常量**：`pi`、`tau`（`2π`）、`e`
- **运算符**：`+`、`-`、`*`、`/`、`^`（右结合，`2^3^2 = 512`；一元负号优先级低于幂，`-x^2 = -(x^2)`）
- **隐式乘法**：`2x`、`2pi`、`(x+1)(x-1)`、`3(x+1)`、`2 sin(x)` 均合法（注意两个字母标识符之间如 `x y` 仍需写 `x * y`，以免与多字母变量混淆）
- **内置函数**：
  - 三角与双曲：`sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`, `sinh`, `cosh`, `tanh`
  - 指数与对数：`exp`, `ln`, `log`（自然对数）, `log10`, `log2`, `sqrt`, `cbrt`, `pow(x, y)`, `hypot(x, y)`
  - 取整与裁剪：`abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `mod(a, b)`（数学正余数，`mod(-1, 3) = 2`）, `min(...)`, `max(...)`, `clamp(x, lo, hi)`

注意：参数名不能覆盖当前图表的坐标变量或常量名（`x`, `y`, `u`, `v`, `t`, `pi`, `e`, `tau`）。

---

## 交互操作说明

- **2D 图（`plot`）**
  - 鼠标悬停：显示十字准星，靠近曲线时自动吸附并计算精确函数值 `(x, y)`。
  - 多条曲线时，左上角会浮现图例胶囊，点击可单独隐藏或显示某条曲线。
  - 拖拽平移画布；先点击一次图表激活滚轮缩放（避免正常滚动阅读笔记时误触缩放）；双击恢复初始视野。
  - 工具栏 `1:1` 按钮可将横纵轴单位像素长度对齐，画圆或正交向量场时不会变形。
- **3D 图（`plot3d`）**
  - 鼠标移入或点击自动切换至 WebGL 交互模式；拖拽旋转，点击后滚轮缩放，双击重置。
  - 右上角悬浮**三维方向指示器**：点击 `X`、`Y`、`Z` 轴端点或下方 `ISO` / `XY` / `XZ` 按钮可快速切到俯视、正视或等轴测视角。
  - 键盘焦点在图表上时：`↑` `↓` `←` `→` 微调旋转/平移，`+` / `-` 缩放，`0` 重置。
- **参数栏**
  - 每行参数左侧带有 `▶` 按钮，点击后参数会在 `[min, max]` 区间平滑往复变化；手动拖动滑块或右侧直接输入数字会立即接管并停止自动播放。
- **导出与保存**
  - **导出**：将当前画面（含当前主题背景色）保存为 PNG 附件，路径遵循 Obsidian 的附件存放设置。
  - **保存**：仅替换当前代码块内的配置文本（保留代码块缩进与换行风格）；若代码块在外部已被改动，会放弃写入并提示冲突。

---

## 3. 隔离 HTML 沙箱（`fastviz-html`）

适合嵌入自己写的 Canvas / WebGL / D3 / p5 小脚本。既可以直接内联写 HTML，也可以引用库内 `.html` 文件。

### 内联或引用文件

````markdown
```fastviz-html
<!doctype html>
<canvas id="c" style="width:100%;height:220px;display:block"></canvas>
<script>
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");
  let t = 0;
  function draw() {
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = width * devicePixelRatio;
    canvas.height = height * devicePixelRatio;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.beginPath();
    for (let x = 0; x < width; x++) {
      const y = height / 2 + Math.sin(x * 0.04 + t) * 50;
      x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent") || "#0ea5e9";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    t += 0.04;
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
</script>
```
````

或者用 YAML 引用 Vault 里的文件，传入 `props`、宿主参数栏 `params`、配色 `style` 与轻量控件样式 `ui`：

````markdown
```fastviz-html
src: visualizations/pendulum.html
title: 双摆相空间
height: auto
network: none
style: ocean
ui: true
props:
  damping: 0.02
  trailLength: 180
params:
  g: [1, 20, 9.8]
  showPhase:
    type: boolean
    value: true
  presets:
    地球重力: { g: 9.8, showPhase: true }
    月球重力: { g: 1.62, showPhase: false }
```
````

### YAML 配置字段（`fastviz-html`）

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `src` | `string` | — | 必填（YAML 模式），Vault 内 `.html` / `.htm` 相对路径（最大 2 MB）。磁盘文件修改后经 **300 ms 防抖自动热重载**，并保留当前参数栏状态 |
| `title` | `string` | `"交互式 HTML 演示"` | 卡片标题（≤ 200 字符） |
| `height` | `number \| "auto"` | `"auto"` | 高度（`120`–`2400` 像素或 `"auto"` 自适应） |
| `network` | `"none" \| "cdn"` | 跟随设置 | CSP 策略：`none` 完全断网，`cdn` 仅放行常用 CDN 的 HTTPS 资源 |
| `props` | `Record<string, unknown>` | `null` | 静态配置对象（可 JSON 序列化，序列化后 ≤ 64 KB），脚本通过 `window.fastviz.props` 读取 |
| `params` | `Record<string, ...>` | `{}` | 宿主参数控制栏（≤ 12 个参数 + ≤ 12 个 `presets`），支持数值滑块（含 `▶` 自动播放）与布尔开关 `{ type: "boolean", value? }` |
| `style` | `string` | 跟随设置 | 视觉风格预设（`fresh` / `ocean` / `sunset` / `academic` / `monochrome`），注入完整 `--fv-*` 调色板变量 |
| `ui` | `boolean` | `false` | 为 `true` 时自动注入轻量 `.fv-*` 基础样式（`.fv-root`、`.fv-card`、`.fv-panel`、`.fv-row`、`.fv-col`、`.fv-grid`、`.fv-btn`、`.fv-btn-primary`、`.fv-input`、`.fv-select`、`.fv-range`、`.fv-badge`、`.fv-chip`、`.fv-label`、`.fv-muted`、`.fv-mono`、`.fv-stat`） |

### 沙箱机制与内置 `window.fastviz` SDK

- iframe 固定为 `sandbox="allow-scripts"`（**不**含 `allow-same-origin`），内部脚本无法读取外层 Obsidian DOM、本地文件或 Node/Electron API；工具栏仅保留「重新加载」（不提供参数写回源码）。
- `network: none` 时注入严格 CSP（`default-src 'none'`），完全断网；`network: cdn` 时仅放行 `unpkg.com`、`cdn.jsdelivr.net`、`cdnjs.cloudflare.com`、`esm.sh` 的 HTTPS 资源。
- **CSS 变量与主题属性（双向兼容）**：
  - `:root` 属性：`data-fastviz-theme="light|dark"`、`data-theme="light|dark"`、`data-fastviz-style="<style>"`。
  - 核心变量（`--fv-*` 与短别名同步写入）：`--fv-bg` / `--bg`、`--fv-text` / `--fg`、`--fv-muted` / `--muted`、`--fv-grid` / `--grid`、`--fv-accent` / `--accent`、`--fv-font` / `--font`。
  - 调色板扩展变量：`--fv-surface`、`--fv-panel`、`--fv-border`、`--fv-c1`～`--fv-c6`（对应当前 `style` 的前 6 个主题色）。
- **内置 `window.fastviz` API**：
  - 只读状态属性：`window.fastviz.props`（静态配置对象，默认 `{}`）、`window.fastviz.params`（当前参数浅拷贝）、`window.fastviz.style`（当前风格名称）、`window.fastviz.theme`（当前主题对象）、`window.fastviz.suspended`（是否处于挂起状态）。
  - 事件订阅与控制：`window.fastviz.onParams(cb)`（参数初始化与每次更新时触发）、`window.fastviz.onTheme(cb)`（同步支持 `window` 上的 `CustomEvent("fastviz:theme")`）、`window.fastviz.onVisibility(cb)`、`window.fastviz.setHeight(px)`、`window.fastviz.onSuspend(cb)`、`window.fastviz.onResume(cb)`。
- 沙箱滚出视口时自动拦截 `requestAnimationFrame` 暂停动画（同时暂停宿主参数自动播放），重新进入视口后恢复。
- **已知限制**：`setInterval` / `setTimeout` 驱动的循环不会被自动暂停；卸载前的静态快照仅自动截取页面中面积最大的 `<canvas>`，纯 DOM/SVG 页面卸载后显示占位卡片。

---

## 4. 流水线调度模板（`fastviz`）

用于展示分布式训练流水线（如 GPipe / 1F1B）或多阶段硬件调度的精确事件轨迹。插件只忠实绘制 JSON 中的事件，不自行推断或补全调度。

````markdown
```fastviz
template: pipeline-schedule
data: visualizations/pipeline-demo.json
height: 640
```
````

- 上半部分为 SVG 等轴测（`isometric`）或平面（`flat`）设备拓扑，下半部分为双层 Canvas 泳道时间轴，底部支持播放/暂停、倍速（`0.25x`–`4x`）、分步叙事（`narrative`）与依赖连线开关。
- 当笔记引用的 `.json` 数据文件在磁盘上更新时，视图会在 300ms 防抖后自动热重载，并保留当前时间点与步骤位置。
- 完整的数据结构与示例见 [`test-vault/06 流水线.md`](test-vault/06%20流水线.md) 与 [`test-vault/visualizations/pipeline-demo.json`](test-vault/visualizations/pipeline-demo.json)（可用 `node scripts/gen-pipeline-demo.mjs` 重新生成示例数据）。

---

## 安装与本地开发

环境要求：Node.js >= 22，npm。

```sh
npm install
npm run test      # 运行单元测试（Vitest）
npm run lint      # 静态检查与模块依赖边界校验
npm run build     # 类型检查并打包生产环境 main.js
```

### 在 Obsidian 中加载测试

1. 执行 `npm run build`，项目根目录会生成 `main.js`。
2. 在你的笔记库插件目录创建 `<Vault>/.obsidian/plugins/fastviz/`，将 `main.js`、`manifest.json`、`styles.css` 三个文件复制进去。
3. 打开 Obsidian「设置 → 第三方插件」，启用 **FastViz**。
4. 仓库自带一套覆盖全部特性的测试库 [`test-vault/`](test-vault/)，可直接用 Obsidian 作为库打开体验；排障时可通过命令面板执行 **FastViz: 显示诊断信息** 查看实时实例数、监听器、定时器与 WebGL 租约计数。

详细的模块分层、资源池状态机与安全约束记录在 [`docs/FastViz_Obsidian_架构与实现规格.md`](docs/FastViz_Obsidian_架构与实现规格.md) 与 [`docs/DECISIONS.md`](docs/DECISIONS.md)。
