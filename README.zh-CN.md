# FastViz

[English](README.md) | **简体中文**

[![Release 0.1.5](https://img.shields.io/badge/release-0.1.5-0284c7)](https://github.com/LieuxC/obsidian-fastviz/releases)
[![Obsidian 1.13.0+](https://img.shields.io/badge/obsidian-1.13.0%2B-7c3aed)](https://obsidian.md)
[![Desktop & Mobile](https://img.shields.io/badge/platform-Desktop%20%26%20Mobile-10b981)](#30-秒快速上手)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569)](LICENSE)

在 Obsidian 桌面端与移动端笔记里直接构建交互式 2D/3D 数学绘图、维恩/欧拉图、树与高级数据结构、有限状态机、底层位域与内存对齐、矩阵与 2D 线性变换、隔离 HTML 微实验沙箱和流水线调度图。面向长文档与移动端深度优化：**默认静态渲染、WebGL 上下文池按需激活、零 `eval` 表达式求值引擎、一键复制 PNG、原生支持 PDF 导出**。

![FastViz 功能全景预览](docs/assets/preview-hero-overview.png)

## 目录

- [为什么选择 FastViz](#为什么选择-fastviz)
- [30 秒快速上手](#30-秒快速上手)
- [代码块速览](#代码块速览)
- [1. 2D 数学微积分与动力系统](#1-2d-数学微积分与动力系统)
- [2. 3D 曲面等值面与物理质感](#2-3d-曲面等值面与物理质感)
- [3. 维恩图集合代数与面积成比例欧拉图](#3-维恩图集合代数与面积成比例欧拉图)
- [4. 树结构自平衡树与堆双视图](#4-树结构自平衡树与堆双视图)
- [5. CS 数据结构图算法与有限状态机](#5-cs-数据结构图算法与有限状态机)
- [6. 系统位域 IEEE 754 与结构体内存对齐](#6-系统位域-ieee-754-与结构体内存对齐)
- [7. 矩阵运算注意力热力图与 2D 线性变换](#7-矩阵运算注意力热力图与-2d-线性变换)
- [8. 隔离 HTML 微实验沙箱](#8-隔离-html-微实验沙箱)
- [9. 流水线并行调度图](#9-流水线并行调度图)
- [数学表达式语法参考](#数学表达式语法参考)
- [安装方式](#安装方式)
- [本地开发与验证](#本地开发与验证)
- [开源许可证](#开源许可证)

---

## 为什么选择 FastViz

撰写数学、算法与系统底层笔记时，静态贴图无法调参探索，而每张图常驻 Three.js 或裸 iframe 又会迅速耗尽 Chromium 的 WebGL 上下文上限（8～16 个）并拖垮长笔记续航。

- **默认静态与有界 WebGL 池**：3D 图表初始以轻量 Canvas 2D 呈现，仅在交互或按需激活时从有界上下文池租借 Three.js WebGL；滚出视口或空闲超时后自动截帧并归还 GPU 上下文。
- **全面桌面端与移动端手势（`isDesktopOnly: false`）**：全图表与模板统一平移缩放、双指捏合缩放、iOS/Android 防误触滚动护栏（轻点激活交互，点击外部即恢复笔记竖向滚动）、3D 静态预览零延迟拖拽旋转，以及移动端 WebGL/DPR 内存保护。
- **零 `eval` 表达式编译与 3D Worker 采样**：所有公式均经自研词法器、Pratt 语法分析器、AST 安全校验器、常量折叠与闭包求值器执行（零 `eval` / `new Function`），`plot3d` 曲面与三维图元通过内嵌 Gzip 压缩的后台 Web Worker 采样（基于标准 `DecompressionStream` 异步解压并自动安全回退主线程）以保持界面流畅。
- **一键复制 PNG、Vault 导出与干净 PDF 打印**：支持的图表与模板均提供 **「复制」**（纯图写入剪贴板，受限时回退至 Vault 附件）、**「导出」**（纯图 PNG）、**「带说明导出」**（含标题、当前可见图例/色标、告警与读数）、5 套实时 **「外观 ▾」** 配色切换及保留数据说明的 `@media print` 打印样式。

---

## 30 秒快速上手

### 1. 零语法门槛：命令面板模板库

在任意笔记中按 `Cmd/Ctrl + P`，运行 **「FastViz: 插入可视化模板…」**，按中英文关键字模糊搜索并一键插入 **30 个精选交互模板**，无需死记任何配置字段。

### 2. 三行 L1 极简速写 vs. L2 交互式 YAML

直接一行一个公式即可出图，需要滑块调参或精细样式时无缝升级为 YAML：

````markdown
```plot
sin(x)
0.5 * cos(2 * x)
sinc(x)
```
````

````markdown
```plot
title: 阻尼正弦波
style: fresh
y: exp(-d * x) * sin(k * x)
x: [0, 12]
params:
  d: [0, 0.5, 0.15]
  k: [1, 8, 3]
```
````

### 3. 桌面端与移动端交互速查表

| 交互操作 | 桌面端 | 移动端（iOS / iPadOS / Android） |
| --- | --- | --- |
| **平移画布** | 鼠标左键按住拖拽 | 轻点卡片激活后单指拖拽 |
| **缩放视图** | 点击卡片后滚轮缩放（或右上角 `+` / `-`） | 双指捏合缩放（或右上角 `+` / `-`） |
| **滚动护栏（防误触）** | 未点击前始终允许页面滚轮滚动 | 轻点一次进入交互，轻点外部释放竖向滚动 |
| **数值探针 / 悬停检查** | 悬停曲线、矩阵单元格、集合区、位元或树节点 | 轻点元素锁定读数，轻点空白处取消 |
| **3D 轨道旋转与视角** | 拖拽旋转；点击 `ISO` / `XY` / `XZ` 视角复位 | 单指拖拽旋转（静态 Canvas 预览下同样流畅） |
| **顶栏工具** | `外观 ▾` · `1:1` · `重置` · `复制`（PNG）· `导出`（Vault）· `保存`（将当前视角/参数写回代码块） | 紧凑图标顶栏，剪贴板受限时自动回退保存至 Vault |

---

## 代码块速览

FastViz 注册了 **4 个核心语言块**与 **5 个专用模板简写块**（所有模板也可在 `fastviz` 代码块中通过 `@指令` 或 `template:` 调用）：

| 代码块 | 支持的 `@指令` | 核心领域 | 渲染引擎与亮点 |
| --- | --- | --- | --- |
| `plot` | — | 2D 函数、参数/极坐标/隐式曲线、阴影填充、黎曼和、向量场与流线 | 自适应采样 + Marching Squares + RK4 流线 + SVG |
| `plot3d` | — | 3D 显式/参数/隐式等值面、空间曲线、特征点与向量 | Canvas 2D 静态预览 + Three.js WebGL 按需池 + 6 种 PBR 质感 |
| `fv-venn` | `@venn`, `@euler` | 2～4 集合维恩图、面积成比例欧拉图、SQL JOIN 预设 | 精确原子区布尔求值器 + SVG 裁剪/遮罩高亮 |
| `fv-tree` | `@tree`, `@bst`, `@avl`, `@rbtree`, `@trie`, `@segment`, `@btree`, `@bplustree`, `@heap` | 10 种树变体、子树折叠、四序自动遍历、堆双视图 | Reingold–Tilford / 严格左右偏移 SVG 布局 |
| `fv-ds` | `@ds`, `@array`, `@list`, `@linked-list`, `@stack`, `@queue`, `@deque`, `@hash`, `@hash-table`, `@graph`, `@fsm` | 数组滑窗、链表、栈/队列、哈希表、有向/无向图、DFA/ε-NFA 自动机 | 确定性 Sugiyama / 力导向布局 + 实时字符串模拟器 |
| `fv-mem` | `@mem`, `@bitfield`, `@struct`, `@memory` | 64 位 `BigInt` 位域、IEEE 754 浮点、RFC 报文、C/Rust 字节对齐、栈/堆 | 可点击翻转位格 + 字节网格对齐与最优重排求解器 |
| `fv-matrix` | `@matrix`, `@transform` | 分块矩阵、Attention 热力图、`A × B = C` 内积探针、2D 线性变换 | 矢量 SVG 矩阵 + 实时特征分解与网格形变舞台 |
| `fastviz-html` | — | 自定义交互式 HTML / Canvas / WebGL / D3 微实验 | `sandbox="allow-scripts"` 隔离 iframe + CSP + `window.fastviz` SDK |
| `fastviz` | `@pipeline`, `@pipeline-schedule`（及上述全部 `@指令`） | 统一模板宿主与流水线并行调度轨迹 | 等轴测 SVG 拓扑 + 双层 Canvas 泳道时间轴 |

### 输出与导出能力矩阵

| 图型 | 复制 PNG（纯图） | 导出 PNG（纯图） | 带说明导出（标题 / 可见图例 / 色标 / 警告） | 保存回代码块 | 打印 / PDF |
| --- | --- | --- | --- | --- | --- |
| `plot` | 支持（剪贴板 + Vault 回退） | 支持 | 支持 | 支持 | 完整支持 |
| `plot3d` | 支持（剪贴板 + Vault 回退） | 支持 | 支持 | 支持 | 完整支持 |
| `matrix` | 支持（剪贴板 + Vault 回退） | 支持 | 支持 | 不支持 | 完整支持 |
| `venn` | 支持（剪贴板 + Vault 回退） | 支持 | 支持 | 支持 | 完整支持 |
| `tree` | 支持（剪贴板 + Vault 回退） | 支持 | 支持 | 不支持 | 完整支持 |
| `ds` | 支持（剪贴板 + Vault 回退） | 支持 | 支持 | 不支持 | 完整支持 |
| `mem` | 支持（剪贴板 + Vault 回退） | 支持 | 支持 | 不支持 | 完整支持 |
| `pipeline` | 暂不支持 | 暂不支持 | 暂不支持 | 不支持 | 完整支持（等待异步数据） |
| `sandbox`（`fastviz-html`） | 不支持（隔离作者页面） | 不支持 | 不支持 | 不支持 | 尽力渲染（iframe 打印） |

> **说明**：**「复制」** 与 **「导出」** 保持纯图语义（不含工具栏按钮与悬停十字线）；**「带说明导出」**（位于「更多」菜单）按点击时已提交快照附加标题、当前可见系列与虚线样式、有效色标、近似/域告警及当前步骤读数。隔离的 `fastviz-html` 沙箱不为任意作者 HTML 承诺通用 PNG 截图。

---

## 1. 2D 数学微积分与动力系统

![2D 数学微积分与向量场预览](docs/assets/preview-2d-calculus-field.png)

- **全形态 2D 曲线**：支持显式 `y = f(x)`、参数曲线 `parametric`、极坐标 `polar`（可选 `polarGrid: true` 极坐标网格）以及 2D 隐式等值线 `implicit`（Marching Squares + 鞍点消歧）。
- **积分与面积填充**：支持条件阴影填充 `fill`（`where: "all" | "y1>=y2" | "y1<=y2"`）与 4 种定积分黎曼和 `riemann`（`left / right / midpoint / trapezoid`），实时输出 `S_n`、Simpson 参考积分 `∫f(x)dx` 与 `|误差|`。
- **动力系统相平面**：支持 2D 向量场 `vectorField`（按模长着色箭头）与 RK4 积分流线 `streamlines`，点击画布即可交互投放自定义相轨线种子。
- **参数控制与几何图元**：支持最多 6 个可自动播放的参数滑块 `params`、12 个预设 `presets`、2D `vectors` / `points` 及标量 `readout` 读数栏。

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
<summary>📖 <code>plot</code> 完整语法与字段参考</summary>

### 输入模式
- **L1 简写**：每行一个 `y = f(x)` 公式（支持 `#` / `%%` 注释与 `if(cond, a, b)` / `step(x)` / `clamp(x, lo, hi)` 分段表达式）。
- **L2 YAML 字段**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `y` | `string \| object \| Array` | 显式曲线 `y = f(x)`；对象支持 `expr`（或 `y`）、`color`、`dashed`、`width`、`opacity`、`label`。 |
| `parametric` | `object \| object[]` | 参数曲线 `{ x, y, t: [min, max], color?, dashed?, width?, opacity?, label? }`。 |
| `polar` | `string \| object \| Array` | 极坐标曲线 `r = f(theta)`（亦可用 `t`），对象支持 `r`、`theta: [min, max]` 及曲线样式。 |
| `polarGrid` | `boolean` | 开启极坐标同心圆与射线背景网格（默认 `false`）。 |
| `implicit` | `string \| object \| Array` | 2D 隐式曲线 `F(x, y) = c`（或 `{ expr, iso?, resolution?, color?, dashed?, width?, opacity?, label? }`）。注：基于有限网格采样与残差校验，极点与间断会被跳过而不画伪直线，偶重根或细小分支可能受采样边界限制未命中，可按状态栏提示调整范围或 `resolution`。 |
| `fill` | `object \| object[]` | 区间阴影填充 `{ y1, y2?, domain?: [a, b], where?: "all" \| "y1>=y2" \| "y1<=y2", color?, opacity? }`。显式引用第 `i` 条 `y` 函数请写 `{ curve: 0 }`（仅计显式 `y` 函数，不含参数/极坐标/隐式曲线）；常量边界请写引号字符串（如 `y2: "0"`）；旧版裸整数保留原语义并给出非阻断提示。 |
| `riemann` | `object` | 黎曼和 `{ expr, domain: [a, b], n: number \| paramName, method?: "left" \| "right" \| "midpoint" \| "trapezoid", color?, opacity? }`。 |
| `vectorField` | `object` | 2D 向量场 `{ dx, dy, density?, scale?, color?, colorByMagnitude?, streamlines?, seeds?: [[x, y], ...] }`。 |
| `vectors` / `points` | `object \| object[]` | 最多 32 个向量箭头 `{ x, y, dx, dy, color?, width?, dashed?, label? }` 与 32 个标记点 `{ x, y, color?, size?, label? }`。 |
| `x` / `yRange` | `[min, max]` | 坐标范围，支持 `"-2*pi"` 等常量表达式。 |
| `params`（`params.presets`） | `object` | 最多 6 个参数滑块（`[min, max, value]` 或 `{ min, max, value, step }`），快捷预设嵌套在 `params.presets` 下（最多 12 个）。 |
| `readout` | `object[]` | 最多 8 个实时标量读数 `{ label, expr, precision? }`。 |
| `style` / `height` / `title` | `string / number` | 5 套配色（`fresh`, `ocean`, `sunset`, `academic`, `monochrome`）、高度（`200`–`1200`）与标题。 |

</details>

---

## 2. 3D 曲面等值面与物理质感

![3D 曲面与物理质感效果预览](docs/assets/preview-3d-finishes.png)

- **三大 3D 曲面 + 空间图元**：同时支持显式曲面 `z = f(x, y)`、参数曲面 `parametric` 与 Marching Tetrahedra 3D 隐式等值面 `implicit`（`F(x, y, z) = c`），并可叠加空间曲线 `curves`、特征点 `points` 与空间向量 `vectors`。
- **6 种正交物理质感**：在 5 套配色之上自由组合 `standard`、物理折射 `glass`、双层湿润 `jelly`、程序 MatCap `clay`、Gooch `editorial` 与 `holo`。
- **空间辅助层**：通过顶栏 **「外观 ▾」** 一键开关曲面抗锯齿等高线 `contours`、底面投影 `floorProjection` 与网格线框 `wireframe`。
- **零卡顿按需激活与外置图例栏**：静态视图下即可流畅拖拽预览，首轮采样完成后自动升格至有界 WebGL 池并自动回收显存（提前手动激活时也会在数据到达后自动重建网格）；多曲面图例固定置于画布下方外置图例栏中，避免遮挡 `z` 轴字母或曲面峰顶。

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
<summary>📖 <code>plot3d</code> 完整语法与字段参考</summary>

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `z` | `string \| object \| Array` | 显式曲面 `z = f(x, y)`（对象支持 `z` / `expr`、`color`、`opacity`、`wireframe`、`resolution`、`label`）。 |
| `parametric` | `object \| object[]` | 参数曲面 `{ x, y, z, u: [min, max], v: [min, max], resolution?, color?, opacity?, label? }`。 |
| `implicit` | `string \| object \| Array` | 3D 隐式等值面 `F(x, y, z) = c`（`{ expr, iso?, resolution?, color?, opacity?, label? }`）。基于有限体素网格与残差校验采样，极点或间断会被跳过，状态栏会提示受限采样边界及范围/分辨率调整建议。 |
| `curves` | `object \| object[]` | 3D 空间参数曲线 `{ x, y, z, t: [min, max], color?, dashed?, width?, label? }`。 |
| `points` / `vectors` | `object \| object[]` | 3D 特征点 `{ x, y, z, color?, size?, label? }` 与空间向量 `{ x, y, z, dx, dy, dz, color?, width?, dashed?, label? }`。 |
| `x` / `y` / `zRange` | `[min, max]` | 三轴坐标范围（支持 `"-pi"` 等常量表达式）。 |
| `style` / `colormap` | `string` | 配色：`fresh \| ocean \| sunset \| academic \| monochrome`；色带：`fresh \| ocean \| sunset \| viridis \| coolwarm \| plasma \| ink`。 |
| `finish` | `string` | 表面质感：`standard \| glass \| jelly \| clay \| editorial \| holo`。 |
| `contours` / `floorProjection` / `wireframe` | `boolean` | 曲面等高线、底面等高线投影与线框叠加开关。 |
| `resolution` / `opacity` | `number` | 全局 3D 网格分辨率（`10`–`200`，默认 `80`；单个显式/参数面 `2`–`200`，3D 隐式面 `8`–`48`）与表面透明度（`0.05`–`1`）。 |
| `view` | `object` | 初始相机视角 `{ yaw, pitch, distance, target? }`（点击顶栏「保存」可自动写回）。可选 `target: [x, y, z]` 表示固定归一化场景盒坐标系下的相机注视目标点（`x, y ∈ [-1, 1]`，`z ∈ [-0.7, 0.7]`，默认原点 `[0, 0, 0]`，软件绘制与 WebGL 后端单位一致；未平移时不写入）。 |
| `params`（`params.presets`） / `readout` | `object / Array` | 最多 6 个交互参数滑块、嵌套于 `params.presets` 的最多 12 个预设按钮与标量读数栏。 |

</details>

---

## 3. 维恩图集合代数与面积成比例欧拉图

![维恩图与面积成比例欧拉图预览](docs/assets/preview-venn-euler.png)

- **2～4 集合维恩图**：2/3 圆对称布局与 4 倾斜椭圆全 $2^4 = 16$ 原子区精确布局，支持外层全集 `universe` 补集框。
- **面积成比例欧拉图（`@euler`）**：按集合大小与两两交集数值优化圆半径与圆心距，准确表达真子集嵌套、局部交叠与完全分离。
- **L1 元素自动交集**：直接写 `A: [1, 2, 3]`、`B: [2, 3, 4]` 即可自动去重并拆分所有互斥原子区。
- **实时布尔求值与 SQL JOIN 预设**：一键点击 `presets: sql-join` 或在底部输入框输入任意集合表达式（`&`/`∩`、`|`/`∪`、`^`/`⊕`、`-`/`\`、`!`/`~`/`¬`/`'`），即时高亮目标区域并统计基数与占比。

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

<details>
<summary>📖 <code>fv-venn</code> / <code>@euler</code> 完整语法与字段参考</summary>

### 指令与输入方式
- **指令**：`@venn`（`fv-venn` 默认）、`@euler`（面积成比例欧拉图布局）。
- **L1 元素列表简写**：每行写 `Frontend: [TS, React, CSS]`，自动去重并生成全部互斥区域。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `layout` | `"venn" \| "euler"` | 布局模式（使用 `@euler` 时自动启用 `"euler"`）。 |
| `sets` | `Array` | 2～4 个集合：`{ id, label?, size?, elements?, color? }`。 |
| `intersections` | `Record<string, number \| object>` | 交集定义，键为 `"A & B"` 等表达式，值为数字或 `{ size, label?, elements? }`。 |
| `universe` | `object` | 全集外框 `{ label?, size?, elements? }`。 |
| `highlight` | `string` | 初始高亮的布尔集合表达式（如 `"A & B"`、`"(A \| B) - C"`、`"!(A \| B)"`）。 |
| `presets` | `"set-ops" \| "sql-join" \| "none" \| Array` | 预设按钮模式，或自定义 `[{ label, expr }]` 列表。 |
| `style` / `height` / `title` | `string / number` | 配色方案、画布高度与标题。 |

</details>

---

## 4. 树结构自平衡树与堆双视图

![树结构与堆双视图预览](docs/assets/preview-tree-structures.png)

- **10 种内置树变体**：覆盖 `binary`、`bst`、`avl`、`rbtree`、`nary`、`trie`、`segment`、`btree`、`bplustree`（带叶子链表箭头）与 `heap`。
- **极简输入语法**：支持 LeetCode 层序数组（`[13:B, 8:R, 17:R, ...]`）、缩进大纲（`edge: node`）与嵌套 YAML `root`。
- **行内节点标记**：通过 `:R` / `:B` 标注红黑颜色，`(bf=+1)` / `[-1]` 渲染平衡因子徽章，尾部 `*` 高亮节点或标记 Trie 词尾终止态。
- **深度交互能力**：严格左右子树偏移、点击节点折叠/展开子树、悬停高亮根到节点路径、内置 **前/中/后/层序 4 序自动遍历步进**，以及 `@heap` 树与数组双向联动高亮。

````markdown
```fv-tree
@rbtree
title: 红黑树（@rbtree）
nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B", null, "6:R*", null, null, null, null, "22:R", "27:R"]
```
````

<details>
<summary>📖 <code>fv-tree</code> 完整语法、指令与字段参考</summary>

### 指令与简写
- **指令**：`@tree`、`@bst`、`@avl`、`@rbtree`、`@trie`、`@segment`、`@btree`、`@bplustree`、`@heap`。
- **层序数组**：`[10, 5, 15, null, 7]`，支持行内标记 `:R` / `:B`（红黑）、`(bf=+1)` / `[-1]`（徽章）、`*`（高亮/终止态）。
- **缩进大纲**：按缩进层级书写父子关系，支持 `边标签: 节点名`（适合 `@trie` 与多叉树）。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `kind` | `string` | `binary \| bst \| avl \| rbtree \| nary \| trie \| segment \| btree \| bplustree \| heap`。 |
| `nodes` | `Array` | 二叉树/BST/AVL/红黑树/堆的层序数组（`null` 表示空子节点）。 |
| `root` | `object` | 嵌套树节点 `{ id?, label?, keys?, left?, right?, children?, color?, badge?, range?: [l, r], lazy?, edgeLabel?, highlighted?, isTerminal? }`。 |
| `traverse` | `string` | 初始遍历栏模式：`none \| preorder \| inorder \| postorder \| levelorder`。 |
| `leafChain` | `boolean` | 是否绘制叶子节点横向链表箭头（`bplustree` 默认为 `true`）。 |
| `showNullLeaves` | `boolean` | 是否在缺失的二叉树子节点位置显式渲染 `NIL` 哨兵叶。 |
| `steps` | `Array` | 自定义算法步进帧 `[{ title?, caption?, highlight?, visited?, edges?, badges?, values? }]`。 |

</details>

---

## 5. CS 数据结构图算法与有限状态机

![CS 数据结构与有限状态机预览](docs/assets/preview-ds-automata.png)

- **线性与散列结构**：支持 1D/2D **数组**（滑动窗口 `window` 与命名指针 `pointers`）、单/双/环形 **链表**（`1 -> 2 -> 3`、`A <-> B`、`cycleTo`）、**栈/队列/双端队列**，以及 **哈希表**（拉链法 `chaining` 与开放寻址探测弧 `probing`，自动计算负载因子 `α`）。
- **确定性图布局**：自动为有向无环图选择 Sugiyama 分层布局或确定性种子 Fruchterman–Reingold 力导向布局，清晰展现带权边与最短路松弛过程。
- **DFA / ε-NFA 交互模拟器（`@fsm`）**：内置测试串输入框、输入纸带进度片、ε 闭包子集构造、双圈接受态与实时 `ACCEPTED / REJECTED` 判定徽章。
- **通用算法步进播放器**：支持 `steps` 播放/暂停、倍速调节、拖动进度条、方向键切换与滚出视口自动暂停。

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

<details>
<summary>📖 <code>fv-ds</code> / <code>@fsm</code> 完整语法、指令与字段参考</summary>

### 指令与 L1 简写
- **指令**：`@ds`、`@array`、`@list` / `@linked-list`、`@stack`、`@queue`、`@deque`、`@hash` / `@hash-table`、`@graph`、`@fsm`。
- **L1 链表**：`10 -> 20 -> 30`（单向）或 `A <-> B <-> C`（双向）。
- **L1 图与自动机**：`-> q0`（起始态）、`((q2))`（接受态）、`u -> v: label`（有向边）、`u -- v: weight`（无向边）；使用 `eps` 或 `ε` 表示空转移。

| 类型 | 核心 YAML 字段 |
| --- | --- |
| `array` | `values`（或二维 `matrix`）、`pointers: { L: 0, R: 2 }`、`window: [l, r]`、`highlight: [idx]`、`indexStart`。 |
| `linked-list` | `values`（或 `nodes`）、`doubly: boolean`、`cycleTo: number`、`pointers`、`highlight`。 |
| `stack` / `queue` / `deque` | `items: [...]`、`capacity?: number`、`highlight`。 |
| `hash-table` | `mode: "chaining" \| "probing"`、`size: number`、`buckets: { 0: ["k:v"] }`、`probes: [{ from, to, label? }]`、`hashFn?`。 |
| `graph` | `nodes`、`edges: [[u, v, weight?]]`、`directed: boolean`、`layout: "auto" \| "sugiyama" \| "force"`、`highlight`、`highlightEdges`。 |
| `fsm` | `start` / `startState`、`accept` / `acceptStates`、`transitions` / `edges`、`input: "abba"`、`layout`。 |
| **通用步进（`steps`）** | `steps: [{ title?, caption?, highlight?, visited?, edges?, pointers?, window?, values? }]`。 |

</details>

---

## 6. 系统位域 IEEE 754 与结构体内存对齐

![系统位域 IEEE 754 与结构体对齐预览](docs/assets/preview-mem-systems.png)

- **64 位交互式位域（`@bitfield`）**：基于精确 `BigInt` 运算，内置 `ieee754-fp32`、`ieee754-fp16`、`ieee754-bf16`、`riscv-r`、`ipv4` 与 `tcp` 预设；点击任意一位即时翻转 `0`/`1`，支持直接输入浮点数/十六进制或一键跳转 `-0`、`Min Sub`、`+Inf`、`NaN`。
- **C / Rust 结构体字节对齐（`@struct`）**：直接粘贴结构体声明，自动标出字段偏移、斜纹 Padding 浪费字节，支持切换 `x64`/`x86`、`pack(1/4/8)` 以及并排 **最优重排省空间对比**。
- **栈帧与堆区指针拓扑（`@memory`）**：可视化 Stack 栈帧（`rbp`/`rsp` 寄存器标记）与跨区 Heap 堆对象间的平滑贝塞尔指针曲线。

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
<summary>📖 <code>fv-mem</code> 完整语法、指令与字段参考</summary>

### 指令与 L1 简写
- **`@bitfield`**：支持 `字段名: 位宽`、显式位区间（`31: sign`、`30..23: exp`、`22..0: mantissa`），或内置 `preset: ieee754-fp32 | ieee754-fp16 | ieee754-bf16 | riscv-r | ipv4 | tcp`。
- **`@struct`**：直接粘贴 C/Rust 结构体声明（`struct Foo { char a; int b; double c; }`），或使用 YAML `fields` 列表。
- **`@memory`**：多内存区域（Stack / Heap / Static / Code）与跨区指针拓扑。

| 模式 | 核心 YAML 字段 |
| --- | --- |
| `@bitfield` | `preset`、`bits`、`bitsPerRow`、`bitOrder: "msb" \| "lsb"`、`fields: [{ name, bits, color?, description? }]`、`value`（安全整数或带引号的十六进制/十进制/二进制字符串；超过 `±(2^53 - 1)` 的 64 位值须加引号，如 `value: "0xffffffffffffffff"`）、`floatValue`、`ieee754: "fp32" \| "fp16" \| "bf16"`、`interactive: boolean`。 |
| `@struct` | `struct` / `fields: [{ name, type, size?, align?, color?, note? }]`、`arch: "x64" \| "x86"`、`pack: "auto" \| 1 \| 2 \| 4 \| 8`、`bytesPerRow`、`compareOptimal: boolean`。 |
| `@memory` | `regions: [{ id, title, kind: "stack" \| "heap" \| "static" \| "code", slots: [{ id, label, value, address?, tag?, ref?, color? }] }]`、`pointers: [{ from, to, label?, color? }]`。 |

</details>

---

## 7. 矩阵运算注意力热力图与 2D 线性变换

![矩阵注意力热力图与 2D 线性变换预览](docs/assets/preview-matrix-transform.png)

- **2D 线性变换舞台（`@transform`）**：平滑播放网格从 $I$ 形变至 $M$（支持复合矩阵 `factors`），实时绘制行列式面积平行四边形（$\det < 0$ 时暖红定向翻转）、单位圆椭圆化、特征向量张成线、自定义向量 `vectors` 与 `det / tr / rank / λ` 读数。
- **注意力与数值热力图**：开启 `heatmap: true`，配合 Token `rowLabels` / `colLabels` 与 `viridis` / `coolwarm` / `plasma` 色带，自动按背景明度切换高对比度文字色。
- **交互矩阵运算（`equation`）**：提供 `A`、`B` 与 `op: "*"`（或 `"+"` / `"-"`）自动计算结果矩阵 `C`；悬停或点按 `C[i][j]` 即联动高亮 `A` 的第 `i` 行、`B` 的第 `j` 列并展开完整内积算式。
- **分块矩阵与多括号样式**：L1 空白矩阵支持 `|` / `---` 分块分割线与 `square` / `round` / `det` / `norm` / `none` 括号。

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

<details>
<summary>📖 <code>fv-matrix</code> / <code>@transform</code> 完整语法与字段参考</summary>

| 模式 | 核心 YAML 字段 |
| --- | --- |
| **普通 / 分块矩阵** | `data: [[...]]`（或 L1 空白矩阵搭配 `\|` 与 `---` 分块线）、`brackets: "square" \| "round" \| "det" \| "norm" \| "none"`、`rowSplits`、`colSplits`、`rowLabels`、`colLabels`、`precision`、`showValues`。 |
| **热力图** | `heatmap: true`、`colormap: "viridis" \| "coolwarm" \| "plasma" \| "fresh" \| "ocean" \| "sunset" \| "ink"`、`heatmapScale: "local" \| "shared" \| "symmetric"`（默认 `"local"` 按矩阵局部归一化；`"shared"` 在同色带矩阵间共享全局值域；`"symmetric"` 以零为中心采用 `[-M, M]` 对称域）。 |
| **矩阵运算探针** | `equation: { op: "*" \| "+" \| "-", A: [[...]], B: [[...]] }`（自动求解 `C` 并支持行列内积联动展开）。 |
| **2D 线性变换（`@transform`）** | `matrix: [[a, b], [c, d]]`、`factors: [M1, M2, ...]`（复合变换）、`vectors: [{ x, y, label?, color? }]`、`showUnitCircle`、`showEigenvectors`、`initialT`（`0`–`1`）、`range`、`presets`。 |

````markdown
```fv-matrix
title: 共享色阶与零中心热力图示例
heatmap: true
heatmapScale: shared # 可选 "local"（默认）| "shared" | "symmetric"
matrices:
  - [[0, 0.5, 1], [0.1, 0.2, 0.9]]
  - [[100, 150, 200], [110, 120, 190]]
```
````

</details>

---

## 8. 隔离 HTML 微实验沙箱

![隔离 HTML 沙箱黑洞吸积盘预览](docs/assets/preview-sandbox-html.png)

- **内联编写或引用 Vault 文件**：以 `<` 开头即可直接内联 HTML/Canvas/WebGL 代码，或通过 `src:` 引用 Vault 内自行创建的 `.html` 文件（示例中的 `demos/wave-lab.html` 需由用户在库内自行准备），享受 300 ms 防抖热重载。
- **严格 Iframe 与 CSP 隔离**：强制运行于 `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">`（绝不开启 `allow-same-origin`）。全新安装默认 `network: none`（完全离线）；老用户已保存的合法设置（`none` 或 `cdn`）在升级后保持不变；内联 HTML 继承默认设置，文件型代码块可用 `network: none` 或 `network: cdn` 按块覆盖。
- **宿主滑块与深浅主题联动**：通过 YAML `params` 自动生成原生滑块/布尔开关与预设按钮，传入 JSON `props`，并通过注入的 `window.fastviz` SDK 实时响应深浅主题切换。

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

<details>
<summary>📖 <code>fastviz-html</code> 配置与 <code>window.fastviz</code> SDK 参考</summary>

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| *(内联 HTML)* | HTML 字符串 | 以 `<` 开头的代码块将直接作为隔离沙箱页面渲染（继承插件默认网络设置 `sandboxDefaultNetwork`）。 |
| `src` | `string` | Vault 相对路径 `.html` 文件（文件须存在于当前 Vault；编辑保存后 300 ms 防抖自动热更新）。 |
| `height` | `number` | 固定 iframe 高度（`120`–`2400` px），或在页面内调用 `window.fastviz.setHeight(px)` 动态调整。 |
| `network` | `"none" \| "cdn"` | 单块 CSP 网络覆盖策略（`none` 禁止全部外链请求；`cdn` 允许常用前端 CDN 白名单）。新装默认 `none`，已有合法偏好保留，非法值直接报错。 |
| `params` / `presets` | `object` | 宿主数值滑块（`[min, max, value]` 或 `{min, max, value?, step?}`）与布尔开关（`{type: boolean, value?: true\|false}`），经由 `window.fastviz.onParams(cb)` 下发。 |
| `props` | `object` | 静态 JSON 数据载荷（≤ 64 KB），页面通过 `window.fastviz.props` 读取。 |
| `style` / `ui` / `title` | `string / boolean` | 配色 CSS 变量、`ui: true` 内置轻量控件样式表与标题。 |

**自动注入的 `window.fastviz` SDK**：`props`、`params`、`theme`、`onParams(fn)`、`onTheme(fn)`、`setHeight(px)`。

</details>

---

## 9. 流水线并行调度图

![流水线并行调度图预览](docs/assets/preview-pipeline.png)

- **拓扑与泳道双视图联动**：将等轴测/平面 SVG 阶段拓扑与双层 Canvas 调度泳道时间轴同步结合，清晰展示 1F1B、GPipe 等并行调度轨迹。
- **交互式时间轴与叙事步进**：支持时间戳拖动、倍速播放、依赖连线开关与分阶段叙事解说步进。
- **强校验 JSON 轨迹与热重载**：读取 Vault 相对路径 `.json` 数据（上限 5 MB），内置完整 Schema 校验并监听文件修改自动刷新。

````markdown
```fastviz
template: pipeline-schedule
data: traces/1f1b-demo.json
height: 540
```
````

<details>
<summary>📖 <code>pipeline-schedule</code> 配置字段参考</summary>

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `template` | `"pipeline-schedule" \| "pipeline"` | 模板名称（亦可在 `fastviz` 代码块首行写 `@pipeline-schedule`）。 |
| `data` | `string` | Vault 内相对路径 `.json` 轨迹文件（最长 200 字符、禁止 `..`、上限 5 MB）。 |
| `height` | `number` | 视图高度（`120`–`2400` px，默认 `640`）。 |

</details>

---

## 数学表达式语法参考

所有 `plot` 与 `plot3d` 公式均经自研词法器、Pratt 解析器、AST 校验器、常量折叠与闭包求值器执行，绝不使用 `eval` 或 `new Function`（其中 `plot3d` 曲面与三维图元在支持环境下还可通过后台 Web Worker 采样）：

| 分类 | 支持语法与内置函数 |
| --- | --- |
| **数学常量** | `pi`（兼容排版字符 `π`）、`tau`（$2\pi$）、`e` |
| **运算符** | `+`、`-`（兼容排版负号 `−`）、`*`（兼容乘号 `×`）、`/`、`^`（右结合：`2^3^2 = 512`，`-2^2 = -4`）、比较运算符 `<`、`<=`、`>`、`>=`、`==`、`!=`（优先级低于算术，返回 `1` / `0`，非有限输入返回 `NaN`，禁止链式比较），支持隐式乘法（`2x`、`2pi`、`2π`、`3(x + 1)` 及已声明变量/参数接括号如 `x(x + 1)`） |
| **三角与双曲** | `sin`、`cos`、`tan`、`asin`、`acos`、`atan`、`atan2`、`sinh`、`cosh`、`tanh` |
| **指数与根式** | `exp`、`ln`、`log`、`log10`、`log2`、`sqrt`、`cbrt`、`pow`、`hypot` |
| **分段与限幅** | `if(cond, a, b)`、`select(cond, a, b)`（仅 `cond > 0` 取 `a`，否则取 `b`）、`step(x)`、`clamp(x, lo, hi)`、`lerp(a, b, t)` |
| **取整与辅助** | `abs`、`sign`、`floor`、`ceil`、`round`、`trunc`、`fract`、`mod`、`min`、`max`、`sinc`（可去奇点 `sinc(0) = 1`，非零处为 `sin(x)/x`）、`deg`、`rad` |

> **语法边界与反例说明**：
> - `if(cond, a, b)` 按 `cond > 0` 判真，而非 `cond != 0`：反例 `if(x, sin(x)/x, 1)` 在所有 `x <= 0` 处均返回 `1`（如 `x = -2` 时为 `1`，而 `sinc(-2) ≈ 0.45465`）。展示 $\sin(x)/x$ 的可去奇点请使用 `sinc(x)`。
> - 未注册的函数名（如拼错的 `sni(x)`）会报 `EXPR_UNKNOWN_FUNCTION`；顶层等号 `=` 仅用于隐式方程 `F(x, y) = c`，不支持任意赋值语句。

---

## 安装方式

- **Obsidian 社区插件市场** *（上架后）*：进入 **设置 → 第三方插件 → 浏览**，搜索 **FastViz** 安装并启用。
- **BRAT 自动更新**：安装 **BRAT** 插件 → **Add Beta plugin** → 输入 `LieuxC/obsidian-fastviz`。
- **手动安装**：从最新 [GitHub Release](https://github.com/LieuxC/obsidian-fastviz/releases) 下载 `main.js`、`manifest.json` 与 `styles.css`，放入 `<Vault>/.obsidian/plugins/fastviz/`。

---

## 本地开发与验证

需要 **Node.js >= 22**：

```sh
npm install
npm test                  # 运行完整 Vitest 单元测试、模板挂载、双语 README/图库校验与合规测试（禁止零测试假成功）
npm run lint              # 类型检查版 eslint-plugin-obsidianmd + stylelint-config-obsidianmd（零警告门禁）
npm run build             # TypeScript 类型检查、UTF-8 + Gzip 内嵌 Worker 生产构建并强制 < 1,536,000 字节预算
node scripts/check-bundle-size.mjs main.js  # CI / 发布共用的严格包体门槛检查
npm run preview:readme    # 通过无头 Chrome 重新渲染全部 @2x README 预览图
```

将构建产物 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<Vault>/.obsidian/plugins/fastviz/` 即可本地加载调试。发版流程请参见 [`docs/RELEASING.md`](docs/RELEASING.md)。

## 开源许可证

[MIT](LICENSE)
