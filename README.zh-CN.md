# FastViz

[English](README.md) | **简体中文**

在 Obsidian 桌面端笔记里直接画可交互的 2D 函数、3D 物理材质曲面、隔离 HTML 演示和流水线调度图——**默认静态、按需激活 WebGL、零 `eval`、支持 PDF 导出**。

![FastViz 3D 表面质感效果预览](docs/assets/preview-3d-finishes.png)

写数学或计算机笔记时经常遇到两个麻烦：静态贴图没法改参数、换视角；但如果每个代码块都直接塞一个常驻的 Three.js 实例或裸 iframe，一页笔记有十来张图时，Chromium 的 WebGL 上下文上限（通常 8～16 个）就会把前面的图挤掉，后台还会一直空转耗电。

FastViz 的做法是**默认静态、按需激活、闲置回收**：滚出视口或空闲超时后，3D 图会自动截帧退回轻量的静态预览并归还 WebGL 上下文，HTML 演示也会暂停帧循环并按策略卸载。所有数学表达式都经内置词法/语法分析器编译成栈式字节码求值，不使用 `eval` 或 `new Function`。

> 仅支持桌面端（`isDesktopOnly: true`）。

---

## 代码块速览

插件注册了四个代码块语言标识：

| 代码块 | 用途 | 渲染方式 |
| --- | --- | --- |
| `plot` | 2D 函数、参数曲线、向量与标记点 | 自适应采样 + SVG |
| `plot3d` | 3D 显式/参数/隐式曲面、空间曲线、特征点与向量 | Canvas 2D 静态预览 + Three.js WebGL 按需激活 |
| `fastviz-html` | 自定义交互式 HTML / Canvas / WebGL / D3 小实验 | `sandbox="allow-scripts"` 隔离 iframe + CSP + `window.fastviz` SDK |
| `fastviz` | 结构化工程可视化模板（目前内置 `pipeline-schedule`） | SVG 等轴测拓扑 + 双层 Canvas 时间轴 |

`plot` 和 `plot3d` 都支持两种写法：
- **简写模式（L1）**：不写 YAML 键名，一行一个公式，适合随手画图（支持 `#` 或 `%%` 注释）。
- **配置模式（L2）**：标准 YAML 键值，适合加参数滑块、限定坐标范围、改配色/质感或保存视角。

---

## 1. 2D 函数与参数曲线（`plot`）

![FastViz 2D 交互函数图预览](docs/assets/preview-2d-plot.png)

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
  k:
    min: 1
    max: 6
    value: 2
    step: 0.1
  theta: [0, 6.28, 0.85]
  presets:
    基础谐波: { a: 1.05, k: 2, theta: 0.85 }
    高频对齐: { a: 1.2, k: 4, theta: 1.57 }
readout:
  - label: "|v|"
    expr: a
    precision: 2
height: 320
```
````

### `plot` 支持的字段

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `y` | `string \| string[]` | — | 显式函数 `y = f(x)`，变量为 `x` 及 `params` 中声明的参数 |
| `parametric` | `object \| object[]` | — | 参数曲线 `{ x, y, t: [min, max] }`，变量为 `t` 及参数（可与 `y` 同时使用，总数 ≤ 8） |
| `vectors` | `object \| object[]` | — | 2D 向量箭头 `{ x?, y?, dx, dy, color?, width?, dashed?, label? }`（≤ 32 个；`x`/`y` 默认 `"0"`；可单独构图无需曲线） |
| `points` | `object \| object[]` | — | 2D 标记点 `{ x, y, color?, size?, label? }`（≤ 32 个；`size` `2`–`18`；可单独构图无需曲线） |
| `x` | `[min, max]` | `[-10, 10]` | 横轴初始范围；端点可写常量表达式（如 `"-2*pi"`） |
| `yRange` | `[min, max]` | 自动 | 纵轴初始范围；省略时按曲线分位数及向量/点范围自动留白 |
| `params` | `Record<string, ...>` | `{}` | 数值参数滑块（最多 6 个），支持 `[min, max, value]` 或 `{ min, max, value?, step? }`；另可写 `presets`（最多 12 个快捷按钮） |
| `readout` | `object \| Array \| Record` | — | 只读标量读数栏（≤ 8 项），支持 `{ label, expr, precision? }`、数组或 `{ 标签: 表达式 }` 简写 |
| `style` | `string` | 跟随设置 | 配色预设：`fresh` / `ocean` / `sunset` / `academic` / `monochrome` |
| `height` | `number` | `320` | 图表高度（`200`–`1200` 像素） |
| `title` | `string` | `null` | 标题（≤ 100 字符） |

---

## 2. 3D 曲面与隐式等值面（`plot3d`）

### 随手画（简写模式）

````markdown
```plot3d
sin(sqrt(x^2 + y^2)) / (1 + 0.15 * (x^2 + y^2))
```
````

最多可以叠加 4 张曲面（每行一个表达式，可带 `z =`）。

### 物理质感曲面与隐式等值面（YAML 模式）

````markdown
```plot3d
title: 凝脂果冻波峰曲面
style: sunset
finish: jelly
floorProjection: true
z: 1.35 * exp(-0.35 * (x^2 + y^2)) + 0.32 * cos(1.6 * x) * cos(1.6 * y)
x: [-2.6, 2.6]
y: [-2.6, 2.6]
height: 400
```
````

````markdown
```plot3d
title: 双点电荷等势面（隐式曲面）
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

### `plot3d` 支持的字段

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `z` | `string \| object \| Array` | — | 显式曲面 `z = f(x, y)`；写成对象 `{ expr, color?, opacity?, resolution?, wireframe?, label? }` 可单独定制外观 |
| `parametric` | `object \| object[]` | — | 参数曲面 `{ x, y, z, u, v, color?, opacity?, resolution?, wireframe?, label? }`（曲面总数 ≤ 4） |
| `implicit` | `string \| object \| Array` | — | 3D 隐式等值面 $F(x, y, z) = c$（体素细分度 `8`–`48`，默认 `28`，拖动滑块自动降至 `18`） |
| `curves` | `object \| object[]` | — | 3D 空间参数曲线 `{ x, y, z, t: [min, max], color?, dashed?, width?, label? }`（≤ 8 条） |
| `points` | `object \| object[]` | — | 3D 空间特征点 `{ x, y, z, color?, size?, label? }`（≤ 16 个） |
| `vectors` | `object \| object[]` | — | 3D 空间向量箭头 `{ x?, y?, z?, dx, dy, dz, color?, width?, dashed?, label? }`（≤ 32 个） |
| `x`, `y` | `[min, max]` | `[-5, 5]` | 采样区间，支持 `"pi/2"` 等常量表达式 |
| `zRange` | `[min, max]` | 自动 | 固定 Z 轴色带与坐标框范围 |
| `params` | `Record<string, ...>` | `{}` | 数值参数滑块（≤ 6 个）及 `presets` 快捷按钮（≤ 12 个） |
| `readout` | `object \| Array \| Record` | — | 只读标量读数栏（≤ 8 项） |
| `resolution` | `number` | `80` | 全局网格细分度（`10`–`200`） |
| `style` | `string` | 跟随设置 | 配色预设：`fresh` / `ocean` / `sunset` / `academic` / `monochrome` |
| `finish` | `string` | 跟随设置（`standard`） | 3D 表面质感：`standard` / `glass` / `jelly` / `clay` / `editorial` / `holo` |
| `contours` | `boolean` | `false` | 屏幕空间抗锯齿曲面等高线 |
| `floorProjection` | `boolean` | `false` | 底部坐标网格面 2D 色彩与等高线投影 |
| `colormap` | `string` | 跟随风格 | 色带：`fresh` / `ocean` / `sunset` / `viridis` / `coolwarm` / `plasma` / `ink` |
| `opacity` | `number` | 单面 `1` / 多面 `0.8` | 透明度（`0.05`–`1`） |
| `wireframe` | `boolean` | `false` | 是否加密显示等参网格线 |
| `view` | `{ yaw, pitch, distance }` | `{-45, 30, 2.6}` | 初始相机视角 |
| `height` | `number` | `420` | 舞台高度（`200`–`1200` 像素） |
| `title` | `string` | `null` | 标题（≤ 100 字符） |

---

## 视觉风格预设与 3D 质感

默认使用 `fresh`（清新薄荷）配色与 `standard`（标准）3D 质感，可在插件设置中修改全局默认值，也可点击每张图顶栏 **「外观 ▾」** 实时试配并点「保存」写回代码块：

| `style` 值 | 名称 | 适用场景 |
| --- | --- | --- |
| `fresh` | 清新薄荷（默认） | 日常笔记、讲义演示 |
| `ocean` | 蔚蓝深海 | 波动方程、流场、复变函数 |
| `sunset` | 暖霞柔光 | 能量分布、热力学、势能面 |
| `academic` | 经典学术 | Okabe-Ito 色盲友好调色板，适合论文草稿与打印 |
| `monochrome` | 极简墨韵 | 石墨灰阶 + 单点冰蓝强调，适合几何结构分析 |

3D 图表（`plot3d`）支持 6 种与配色正交组合的表面质感（`finish`）：

| `finish` 值 | 名称 | 视觉特征 |
| --- | --- | --- |
| `standard` | 标准（默认） | 经典 Phong 光照与柔和高光 |
| `glass` | 液态玻璃 | Three.js 物理透射折射（真实弯折背景网格与底面投影）+ RGB 棱镜色散 + HDR 摄影棚灯带反光 |
| `jelly` | 凝脂果冻 | 双层物理材质：内层柔焦模糊折射与背光次表面透亮 + 外层独立湿润水膜清漆高光 |
| `clay` | 雕塑陶瓷 | 程序化工作室 MatCap 哑光陶瓷/石膏质感，去塑料感 |
| `editorial` | 科学插画 | Gooch 冷暖色调 + 轮廓墨线，背光面永不发黑，适合讲义与论文配图 |
| `holo` | 全息微光 | 深邃半透基底 + 边缘微光与发光等高环，暗色主题尤为惊艳 |

---

## 3. 隔离 HTML 沙箱（`fastviz-html`）

![FastViz 隔离 HTML 沙箱黑洞吸积盘预览](docs/assets/preview-sandbox-html.png)

适合嵌入自己写的 Canvas / WebGL / D3 / p5 小脚本，支持内联 HTML 或引用 Vault 内 `.html` 文件，提供宿主参数栏、预设按钮、300 ms 防抖磁盘热重载、主题联动与 PDF 导出。

````markdown
```fastviz-html
src: visualizations/black-hole.html
title: 广义相对论黑洞吸积盘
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

### 安全隔离与网络白名单说明
- iframe 固定为 `sandbox="allow-scripts"`（**不**含 `allow-same-origin`）且 `referrerpolicy="no-referrer"`，内置 SDK 会屏蔽 Electron 可能暴露的 Node 全局变量。
- `network: none` 注入严格 CSP（`default-src 'none'`），完全断网。
- `network: cdn` 仅放行以下 8 个白名单 HTTPS 域名：`cdn.jsdelivr.net`、`unpkg.com`、`cdnjs.cloudflare.com`、`esm.sh`、`cdn.plot.ly`、`d3js.org`、`fonts.googleapis.com`、`fonts.gstatic.com`（可在「设置 → FastViz」中将默认策略改为「完全禁用网络（离线）」）。

---

## 4. 流水线调度模板（`fastviz`）

![FastViz 流水线调度模板预览](docs/assets/preview-pipeline.png)

用于展示分布式训练流水线（如 GPipe / 1F1B）或多阶段硬件调度的精确事件轨迹。上半部分为 SVG 等轴测/平面拓扑，下半部分为双层 Canvas 泳道时间轴，支持播放/暂停、倍速、分步叙事与依赖连线开关。

````markdown
```fastviz
template: pipeline-schedule
data: visualizations/pipeline-demo.json
height: 540
```
````

---

## 数学表达式语法

- **常量**：`pi`、`tau`（$2\pi$）、`e`
- **运算符**：`+`、`-`、`*`、`/`、`^`（右结合，`-x^2 = -(x^2)`），支持隐式乘法（`2x`、`2pi`、`3(x+1)`、`2 sin(x)`）
- **内置函数**：
  - 三角与双曲：`sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`, `sinh`, `cosh`, `tanh`
  - 指数与对数：`exp`, `ln`, `log`, `log10`, `log2`, `sqrt`, `cbrt`, `pow(x, y)`, `hypot(x, y)`
  - 取整与裁剪：`abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `mod(a, b)`, `min(...)`, `max(...)`, `clamp(x, lo, hi)`

---

## 安装、自动更新与本地开发

### 方式 1：Obsidian 社区插件市场（上架后推荐）
打开「设置 → 第三方插件 → 浏览」，搜索 **FastViz** 安装并启用，后续通过「检查更新」一键升级。

### 方式 2：通过 BRAT 自动更新（当前立即可用）
1. 在 Obsidian 社区插件市场安装并启用 **BRAT**（Obsidian42 - BRAT）。
2. 打开 BRAT 设置 → 点击 **Add Beta plugin** → 输入 `LieuxC/obsidian-fastviz` 并添加。
3. 启用 **FastViz** 后，每次启动 Obsidian 时 BRAT 会自动检测并更新最新 GitHub Release。

### 方式 3：手动安装与本地构建
从 [GitHub Releases](https://github.com/LieuxC/obsidian-fastviz/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css` 放入 `<Vault>/.obsidian/plugins/fastviz/`，或在本地构建（Node.js >= 22）：

```sh
npm install
npm test          # 运行单元测试（Vitest）
npm run lint      # 静态检查与模块依赖边界校验
npm run build     # 类型检查并打包生产环境 main.js
```

发版与上架流程见 [`docs/RELEASING.md`](docs/RELEASING.md)，架构规格见 [`docs/FastViz_Obsidian_架构与实现规格.md`](docs/FastViz_Obsidian_架构与实现规格.md)。

## 开源许可证

[MIT](LICENSE)
