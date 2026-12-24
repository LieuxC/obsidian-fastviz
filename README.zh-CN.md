<p align="center">
  <img src="docs/assets/fastviz-icon.svg" alt="FastViz Prism Wave icon" width="96" height="96" />
</p>

# FastViz

[English](README.md) | **简体中文**

[![Release 0.2.0](https://img.shields.io/badge/release-0.2.0-0284c7)](https://github.com/LieuxC/obsidian-fastviz/releases)
[![Obsidian 1.13.0+](https://img.shields.io/badge/obsidian-1.13.0%2B-7c3aed)](https://obsidian.md)
[![Desktop & Mobile](https://img.shields.io/badge/platform-Desktop%20%26%20Mobile-10b981)](#快速上手)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569)](LICENSE)

在 Obsidian 桌面端与移动端笔记里直接构建交互式 2D/3D 数学绘图、维恩/欧拉图、树与高级数据结构、有限状态机、底层位域与内存对齐、矩阵与 2D 线性变换、隔离 HTML 微实验沙箱和流水线调度图——基于 **纯 `.fastviz` 资产文件、零污染 `![[...]]` 嵌入、右侧 Studio 检查器与统一资产管理面板**。

![FastViz 功能全景预览](docs/assets/preview-hero-overview.png)

## 目录

- [核心设计理念](#核心设计理念)
- [快速上手](#快速上手)
- [Studio 检查器与资产管理](#studio-检查器与资产管理)
- [旧代码块一键迁移](#旧代码块一键迁移)
- [图型与能力速览](#图型与能力速览)
- [各图型示例](#各图型示例)
- [命令与设置说明](#命令与设置说明)
- [数学表达式语法](#数学表达式语法)
- [安装方式](#安装方式)
- [本地开发与验证](#本地开发与验证)
- [开源许可证](#开源许可证)

---

## 核心设计理念

技术笔记不该被几十行 YAML 代码块或自动生成的伴生截图污染。

- **笔记零污染**：新内容在 Markdown 里只出现标准双链嵌入 `![[FastViz/fermi-surface.fastviz]]`（支持 `|600` 控制显示宽度），在任何编辑器里都保持清爽可读。
- **单一真相源**：所有配置、配色、高度、标题、标签与源码仅存储在纯文本 `.fastviz` YAML 文件中；**保存绝不自动生成伴生 `.svg` / `.png`**，静态图仅在手动点击「复制」或「导出」时生成。
- **视图与编辑分离**：主画布专注展示与交互，编辑统一在右侧 **Studio 检查器** 完成；修改走 **150 ms 防抖内存预览**，支持撤销重做、错误保帧与显式保存（`Cmd/Ctrl + S`）。
- **默认静态与有界 WebGL 池**：3D 场景默认以轻量 Canvas 2D 打开，仅在激活时从有界上下文池租借 Three.js WebGL；滚出视野或空闲后自动截帧并释放 GPU 资源。
- **零 `eval` 引擎与移动端适配（`isDesktopOnly: false`）**：表达式经自研词法器、Pratt 解析器、AST 校验与闭包求值器执行（零 `eval` / `new Function`），`plot3d` 采样运行在内嵌 Gzip Web Worker 中并安全回退主线程；iOS/iPadOS/Android 支持防误触滚动护栏与双指捏合缩放。

---

## 快速上手

### 1. 新建 `.fastviz` 可视化

点击左侧 **Prism Wave（晶格波峰）** 图标、在资产管理器点击 **新建**，或按 `Cmd/Ctrl + P` 运行 **「FastViz: 新建 FastViz 可视化…」**：

1. 在右侧打开 **Studio 新建向导**，内置 **9 大起步类型**（`plot`、`plot3d`、`venn`、`tree`、`ds`、`mem`、`matrix`、`pipeline`、`html`）及 **31 个可选参考示例**。
2. 桌面端自动在右侧面板左缘弹出精致的磨砂玻璃 **独立浮动预览窗**（`460×380` 标准 / `620×480` 大图，支持按住顶栏自由拖动、双击复位、自动避让边栏与视口边缘、切走标签自动隐藏）；移动端与窄屏自动回退为面板内嵌预览。
3. 支持 **向导式点选表单 + 实时 YAML 双模编辑**（为 `x`、`yRange`、`zRange`、`params` 滑块等提供通俗中文说明；切换子类型自动生成合法骨架；HTML 互斥切换本地 `.html` 选择器与常用 CDN 库模板；流水线支持内联与外部 `.json` 双模式）。
4. 填写文件名后，可选择 **创建并插入笔记**（自动记忆最近活动的 Markdown 笔记）或 **仅创建文件**。

### 2. `.fastviz` 文件格式

纯文本、Git diff 友好的 YAML 信封，直接复用现有图型 Schema：

```yaml
schemaVersion: 1
type: plot3d          # plot | plot3d | venn | tree | ds | mem | matrix | pipeline | html
title: 紧束缚晶格费米面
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

对于大体积资源（`type: html` / `type: pipeline`），`spec.src` 与 `spec.data` 支持引用 Vault 内的 `.html` / `.json` 文件，避免主文件膨胀；`pipeline` 同时支持 **内联调度**（`topology` + `schedule`），开箱即用无需外部文件。

### 3. 桌面端与移动端交互速查

| 操作 | 桌面端 | 移动端（iOS / iPadOS / Android） |
| --- | --- | --- |
| **控制嵌入宽度** | `![[FastViz/wave.fastviz\|600]]` | `![[FastViz/wave.fastviz\|600]]` |
| **打开检查器** | 悬停嵌入图（右下角）→ **编辑**，或运行「打开 FastViz 检查器」 | 轻点嵌入图 → **编辑**，或展开侧边抽屉 |
| **平移 / 缩放** | 拖拽平移；点击后滚轮缩放（或 `+` / `-`） | 轻点激活护栏后单指拖拽 / 双指捏合缩放 |
| **数值探针** | 悬停曲线、单元格、区域、位元或节点 | 轻点锁定读数，轻点空白处取消 |
| **3D 轨道旋转** | 拖拽旋转；`ISO` / `XY` / `XZ` 视角按钮 | 单指拖拽旋转（静态 Canvas 下同样流畅） |
| **保存 / 撤销 / 重做** | `Cmd/Ctrl + S`、`Cmd/Ctrl + Z`、`Cmd/Ctrl + Shift + Z` | 移动端抽屉底部粘性操作栏 |

---

## Studio 检查器与资产管理

### 右侧 Studio 检查器（`fastviz-inspector`）
- **向导式表单 Tab**：编辑标题、高度（滑块与数值联动，HTML 类型支持 `自动` 胶囊）、可增删标签芯片、5 套配色色卡（`fresh` / `ocean` / `sunset` / `academic` / `monochrome`）、3D 六质感双列卡片（`standard` / `glass` / `jelly` / `clay` / `editorial` / `holo`）、辅助层开关（`contours` / `floorProjection` / `wireframe`，支持 3D 隐式网格 Marching Triangles 底面投影与等高线）以及全图型点选表单与通俗字段说明。
- **源码 Tab**：等宽 YAML 编辑器，实时校验并精确定位行/列/字段错误，双向同步不跳光标；校验失败时**保留上一帧可用画面**。
- **文件与引用 Tab**：复制 `![[路径]]` / `![[路径|600]]`、打开独立大图画布（`TextFileView`）、重命名（经 `fileManager.renameFile` 自动更新全库双链），并基于 `resolvedLinks` 列出所有引用该资产的笔记（点击直达）。
- **LaTeX 公式悬浮窗**：悬停曲线或曲面时以 Obsidian MathJax 渲染标准公式提示。
- **未保存与冲突保护**：切换文件时若有未保存修改会提示「保存并切换 / 放弃修改 / 取消」；保存前比对磁盘快照，避免覆盖外部编辑器修改。

### 统一资产管理面板（`fastviz-assets`）
点击左侧定制的 **Prism Wave（晶格波峰）** 图标（`fastviz-prism`），或运行 **「FastViz: 打开 FastViz 资产管理器」**：
- 顶部统计胶囊（**共 N 项 / 孤立 / 异常**）、关键词搜索（文件名/路径/标题/标签），以及紧凑 2×2 筛选栏（**范围含当前笔记 / 类型 / 按目录·类型·平铺分组 / 按修改时间·名称·引用数排序**）。
- 可折叠分组、紧凑双行列表、大库渐进加载，以及行内 **`⋯` 菜单**（**画布 / 重命名 / 删除**）配合快捷 **编辑 / 引用 / 复制**（删除前提示受影响笔记，统一走 `fileManager.trashFile` 可恢复移入回收站）。
- **清理孤立资产**：弹窗勾选未引用文件，一键批量移入回收站。
- **实时同步**：监听 `vault` 增删改重命名与 `metadataCache` 解析完成事件（300 ms 防抖）。

---

## 旧代码块一键迁移

所有历史代码块（`plot`、`plot3d`、`fv-venn`、`fv-tree`、`fv-ds`、`fv-mem`、`fv-matrix`、`fastviz`、`fastviz-html`）均作为兼容层保留。

1. 运行 **「FastViz: 迁移当前笔记的旧代码块为 .fastviz…」** 或 **「FastViz: 扫描并批量迁移全库旧代码块…」**。
2. 在预演弹窗中核对来源位置、目标路径与校验状态（有语法/参数错误的代码块会自动标红跳过并原样保留）。
3. 确认执行：先创建 `.fastviz` 文件（自动将外部 `src:` / `data:` 规范化为 Vault 根相对路径，并通过往返解析校验），再将笔记中的围栏原地替换为 `![[...]]`（保留缩进与 callout 引用前缀）。
4. 迁移完成后，可在设置页关闭 **启用泛用围栏（`plot` / `plot3d`）** 或 **启用带前缀旧围栏（`fv-*` / `fastviz` / `fastviz-html`）**（重载生效），避免与其他插件冲突。

---

## 图型与能力速览

| `.fastviz` `type` | 旧围栏语言 | `@指令` | 核心领域 | 复制 / 导出 PNG | 打印 / PDF |
| --- | --- | --- | --- | --- | --- |
| `plot` | `plot` | — | 2D 函数、参数/极坐标/隐式曲线、阴影填充、黎曼和、向量场与 RK4 流线 | 支持（含带说明） | 完整支持 |
| `plot3d` | `plot3d` | — | 3D 显式/参数/隐式等值面、空间曲线、点与向量、6 种 PBR 质感 | 支持（含带说明） | 完整支持 |
| `venn` | `fv-venn` | `@venn`, `@euler` | 2～4 集合维恩图、面积成比例欧拉图、SQL JOIN 预设、实时集合布尔运算 | 支持（含带说明） | 完整支持 |
| `tree` | `fv-tree` | `@tree`, `@bst`, `@avl`, `@rbtree`, `@trie`, `@segment`, `@btree`, `@bplustree`, `@heap` | 10 种树变体、子树折叠、四序自动遍历、堆双视图 | 支持（含带说明） | 完整支持 |
| `ds` | `fv-ds` | `@ds`, `@array`, `@list`, `@linked-list`, `@stack`, `@queue`, `@deque`, `@hash`, `@hash-table`, `@graph`, `@fsm` | 数组滑窗、链表、栈/队列、哈希表、图算法、DFA/ε-NFA 自动机 | 支持（含带说明） | 完整支持 |
| `mem` | `fv-mem` | `@mem`, `@bitfield`, `@struct`, `@memory` | 64 位 `BigInt` 位域、IEEE 754、RFC 报文、C/Rust 字节对齐、栈/堆指针 | 支持（含带说明） | 完整支持 |
| `matrix` | `fv-matrix` | `@matrix`, `@transform` | 分块矩阵、注意力热力图、`A × B = C` 内积探针、2D 线性变换 | 支持（含带说明） | 完整支持 |
| `html` | `fastviz-html` | — | 隔离 `sandbox="allow-scripts"` HTML/Canvas/WebGL 微实验 + `window.fastviz` SDK | — | 尽力渲染 |
| `pipeline` | `fastviz` | `@pipeline`, `@pipeline-schedule` | 流水线并行调度拓扑 + 双层 Canvas 时间轴 | — | 完整支持（等待数据） |

> **说明**：支持的图型提供 **「复制」/「导出」**（纯图 PNG）与 **「带说明导出」**（附加标题、可见图例、色标、告警与读数）。隔离的 `sandbox`（`fastviz-html`）视图不为任意作者 HTML 承诺通用 PNG 截图。

---

## 各图型示例

> 以下示例沿用旧围栏语法，便于 CI（`tests/acceptance/s10ReadmeAndGallery.test.ts`）直接校验每一段示例均可解析。日常使用建议通过 **「新建 FastViz 可视化…」** 创建 `.fastviz` 资产，或用一键迁移命令转换旧笔记。

### 1. 2D 数学微积分与动力系统

![2D 数学微积分与向量场预览](docs/assets/preview-2d-calculus-field.png)

````markdown
```plot
title: 阻尼谐振子相平面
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
<summary>常用字段（<code>plot</code>）</summary>

- `y`：显式曲线（`string | object | Array`），支持 `color`、`dashed`、`width`、`opacity`、`label`。
- `parametric`：`{ x, y, t: [min, max], ... }`；`polar`：`r = f(theta)` 与 `polarGrid: true`。
- `implicit`：`F(x, y) = c` 隐式等值线（Marching Squares 有限网格采样，自动跳过极点与间断）。
- `fill`：区间填充（显式引用曲线用 `{ curve: 0 }`，常量边界请加引号如 `y2: "0"`）。
- `riemann`：`{ expr, domain: [a, b], n, method: "left" | "right" | "midpoint" | "trapezoid" }`。
- `vectorField`：`{ dx, dy, density?, streamlines?, seeds? }`；`vectors` / `points`（各最多 32 个）。
- `params`（最多 6 个滑块 + 12 个 `params.presets`）、`readout`（最多 8 个读数表达式）。

</details>

### 2. 3D 曲面等值面与物理质感

![3D 曲面与物理质感效果预览](docs/assets/preview-3d-finishes.png)

````markdown
```plot3d
title: 双点电荷等势面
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
<summary>常用字段（<code>plot3d</code>）</summary>

- `z`（显式面）、`parametric`（`x, y, z, u, v`）、`implicit`（`F(x, y, z) = c`，Marching Tetrahedra）。
- `curves`、`points`、`vectors`；`x`、`y`、`zRange`；`colormap`（`fresh | ocean | sunset | viridis | coolwarm | plasma | ink`）。
- `finish`：`standard | glass | jelly | clay | editorial | holo`；辅助层：`contours`、`floorProjection`、`wireframe`。
- `resolution`（`10`–`200`，隐式面 `8`–`48`）、`opacity`（`0.05`–`1`）、`view`（`{ yaw, pitch, distance, target? }`）。

</details>

### 3. 维恩图与面积成比例欧拉图

![维恩图与面积成比例欧拉图预览](docs/assets/preview-venn-euler.png)

````markdown
```fv-venn
title: SQL JOIN 连接语义
universe: { label: "U (全库记录)", size: 200 }
sets:
  - { id: A, label: "Orders (A)", size: 120 }
  - { id: B, label: "Customers (B)", size: 90 }
intersections:
  "A & B": { size: 45, label: "匹配行" }
highlight: "A & B"
presets: sql-join
height: 320
```
````

### 4. 树结构、自平衡树与堆双视图

![树结构与堆双视图预览](docs/assets/preview-tree-structures.png)

````markdown
```fv-tree
@rbtree
title: 红黑树（@rbtree）
nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B", null, "6:R*", null, null, null, null, "22:R", "27:R"]
```
````

### 5. CS 数据结构、图算法与有限状态机

![CS 数据结构与有限状态机预览](docs/assets/preview-ds-automata.png)

````markdown
```fv-ds
@fsm
title: DFA 字符串模拟器（@fsm）
-> q0
((q2))
q0 -> q1: a
q1 -> q1: b
q1 -> q2: a
input: "abba"
```
````

### 6. 系统位域、IEEE 754 与结构体内存对齐

![系统位域 IEEE 754 与结构体对齐预览](docs/assets/preview-mem-systems.png)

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

### 7. 矩阵运算、注意力热力图与 2D 线性变换

![矩阵注意力热力图与 2D 线性变换预览](docs/assets/preview-matrix-transform.png)

````markdown
```fv-matrix
@transform
title: 2D 线性变换与特征向量（@transform）
matrix: [[2, -1], [-1, 2]]
vectors: [{ x: 1, y: 0.5, label: v }]
initialT: 1
height: 340
```
````

### 8. 隔离 HTML 微实验沙箱

![隔离 HTML 沙箱黑洞吸积盘预览](docs/assets/preview-sandbox-html.png)

运行于 `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` 与严格 CSP 下（默认 `network: none` 离线；可单块覆盖 `network: cdn` 访问常用前端 CDN），自动注入 `window.fastviz` SDK（`props`、`params`、`theme`、`onParams`、`onTheme`、`setHeight`）。同时支持 `src:` Vault `.html` 文件（300 ms 防抖热重载）与内联 `html:` / HTML 源码。

````markdown
```fastviz-html
title: 波动干涉实验室
src: demos/wave-lab.html
height: 360
network: none
ui: true
params:
  freq: {min: 1, max: 8, value: 3, step: 0.5}
  damping: {type: boolean, value: true}
```
````

### 9. 流水线并行调度图

![流水线并行调度图预览](docs/assets/preview-pipeline.png)

````markdown
```fastviz
template: pipeline-schedule
data: traces/1f1b-demo.json
height: 540
```
````

---

## 命令与设置说明

### 命令面板

| 命令 ID | 命令名称 | 用途 |
| --- | --- | --- |
| `create-fastviz` | 新建 FastViz 可视化… | 打开右侧 Studio 新建向导与独立浮动预览窗，创建并可选插入 `.fastviz` 文件 |
| `open-fastviz-inspector` | 打开 FastViz 检查器 | 打开右侧 Studio 检查器 |
| `open-fastviz-assets` | 打开 FastViz 资产管理器 | 打开资产管理面板（也可点击左侧 Ribbon 图标） |
| `migrate-note-to-fastviz` | 迁移当前笔记的旧代码块为 .fastviz… | 预演并迁移当前笔记中的旧代码块 |
| `migrate-vault-to-fastviz` | 扫描并批量迁移全库旧代码块… | 扫描并批量迁移全库 Markdown 笔记 |
| `insert-template` | 插入旧版代码块模板（兼容）… | 旧版围栏模板选择器 |
| `show-diagnostics` | 显示诊断信息 | 查看运行时连接池、缓存与监听计数 |

### 核心设置项

| 设置项 | 默认值 | 说明 |
| --- | --- | --- |
| `assetStorageMode` | `folder` | 新建 `.fastviz` 文件放入统一目录，或跟随 Obsidian 附件设置 |
| `assetsFolder` | `FastViz` | 统一目录模式下的 Vault 相对路径（支持子目录） |
| `defaultTemplateLocale` | `auto` | 默认模板语言（`auto` / `zh` / `en`） |
| `enableLegacyGenericFences` | `true` | 是否注册无前缀 `plot` / `plot3d` 围栏（关闭可避免冲突，需重载插件） |
| `enableLegacyPrefixedFences` | `true` | 是否注册旧版 `fv-*` / `fastviz` / `fastviz-html` 围栏（需重载插件） |
| `sandboxDefaultNetwork` | `none` | HTML 沙箱默认网络策略（`none` 离线 / `cdn` 常用 CDN） |
| `maxLiveContexts` / `maxLiveSandboxes` | `4` / `3` | WebGL 与 iframe 并发上限（移动端自动限制为 `2`） |

---

## 数学表达式语法

所有 `plot` 与 `plot3d` 公式均经自研词法器、Pratt 解析器、AST 校验器、常量折叠与闭包求值器执行，零 `eval` / `new Function`：

| 分类 | 内置语法与函数 |
| --- | --- |
| **常量** | `pi`（`π`）、`tau`、`e` |
| **运算符** | `+`、`-`（`−`）、`*`（`×`）、`/`、`^`（右结合）、`<`、`<=`、`>`、`>=`、`==`、`!=`（返回 `1`/`0`，禁止链式比较）、隐式乘法（`2x`、`2pi`、`3(x+1)`） |
| **三角与双曲** | `sin`、`cos`、`tan`、`asin`、`acos`、`atan`、`atan2`、`sinh`、`cosh`、`tanh` |
| **指数与根式** | `exp`、`ln`、`log`、`log10`、`log2`、`sqrt`、`cbrt`、`pow`、`hypot` |
| **分段与限幅** | `if(cond, a, b)`、`select(cond, a, b)`（仅 `cond > 0` 取 `a`）、`step`、`clamp`、`lerp` |
| **取整与辅助** | `abs`、`sign`、`floor`、`ceil`、`round`、`trunc`、`fract`、`mod`、`min`、`max`、`sinc`、`deg`、`rad` |

> 提示：`if(cond, a, b)` 按 `cond > 0` 判真（非 `cond != 0`）；展示 $\sin(x)/x$ 的可去奇点请使用 `sinc(x)`。

---

## 安装方式

- **Obsidian 社区插件市场** *（上架后）*：**设置 → 第三方插件 → 浏览** → 搜索 **FastViz** 安装并启用。
- **BRAT**：安装 **BRAT** → **Add Beta plugin** → `LieuxC/obsidian-fastviz`。
- **手动安装**：从 [GitHub Releases](https://github.com/LieuxC/obsidian-fastviz/releases) 下载 `main.js`、`manifest.json`、`styles.css` 放入 `<Vault>/.obsidian/plugins/fastviz/`。

---

## 本地开发与验证

需要 **Node.js >= 22**：

```sh
npm install
npm test                  # 运行全量 Vitest（单元、挂载、test-vault 迁移、双语 README 与合规门禁）
npm run lint              # eslint-plugin-obsidianmd + stylelint-config-obsidianmd（零警告门禁）
npm run build             # tsc --noEmit、生产构建 main.js（内嵌 Gzip Worker），强制 < 1,800,000 字节预算
node scripts/check-bundle-size.mjs main.js
npm run preview:readme    # 通过无头 Chrome 重新渲染 @2x README 预览图
```

将 `main.js`、`manifest.json` 与 `styles.css` 复制到 `<Vault>/.obsidian/plugins/fastviz/` 即可本地加载调试。发版流程见 [`docs/RELEASING.md`](docs/RELEASING.md)。

## 开源许可证

[MIT](LICENSE)
