<p align="center">
  <img src="docs/assets/fastviz-icon.svg" alt="FastViz" width="96" height="96" />
</p>

# FastViz

[English](README.md) | **简体中文**

[![Release 0.1.5](https://img.shields.io/badge/release-0.1.5-0284c7)](https://github.com/LieuxC/obsidian-fastviz/releases)
[![Obsidian 1.13.0+](https://img.shields.io/badge/obsidian-1.13.0%2B-7c3aed)](https://obsidian.md)
[![Desktop & Mobile](https://img.shields.io/badge/platform-Desktop%20%26%20Mobile-10b981)](#快速上手)
[![License: MIT](https://img.shields.io/badge/license-MIT-475569)](LICENSE)

在 Obsidian 桌面端与移动端笔记中直接创建交互式 2D/3D 数学绘图、维恩/欧拉图、树结构、CS 数据结构、有限状态机、位域与结构体内存布局、矩阵与线性变换、隔离 HTML 微应用以及流水线调度图。

![FastViz 功能全景预览](docs/assets/preview-hero-overview.png)

## 插件简介

FastViz 让你在技术笔记里高效构建、编辑与管理各类交互式可视化，同时保持 Markdown 正文干净清爽：

- **零污染笔记与 `.fastviz` 文件**：每张图独立保存为纯文本 `.fastviz` YAML 文件，笔记里只需一行标准双链嵌入 `![[FastViz/fermi-surface.fastviz]]`（支持 `|600` 控制宽度），不会在正文中堆砌大段代码，也不会自动生成多余截图。
- **所见即所得的可视化编辑**：通过右侧检查器的向导式表单点选参数并实时预览（桌面端在面板旁弹出独立浮动预览窗，移动端自动内嵌显示），支持撤销重做与完整 YAML 源码双模编辑。
- **统一资产管理**：在一个面板里浏览、搜索、筛选、分组、排序、查看引用关系、重命名并清理未引用的 `.fastviz` 文件。
- **安全与移动端兼容**：内置无 `eval` 数学表达式引擎，HTML 微应用默认离线沙箱隔离，完整适配手机与平板触控交互。

---

## 支持的可视化类型

| 类型 | 功能说明 | PNG 导出 | PDF 打印 |
| --- | --- | --- | --- |
| `plot` | 2D 函数曲线、极坐标、参数方程、隐式等值线、阴影填充、黎曼和、向量场与流线 | 支持 | 完整 |
| `plot3d` | 3D 显式/参数/隐式曲面、空间曲线、点与向量、6 种物理材质、等高线与底面投影 | 支持 | 完整 |
| `venn` | 2～4 集合维恩图、面积成比例欧拉图、SQL JOIN 预设与布尔区域高亮 | 支持 | 完整 |
| `tree` | 二叉树、BST、AVL、红黑树、N 叉树、Trie、线段树、B 树、B+ 树、堆（树/数组双视图）与遍历播放 | 支持 | 完整 |
| `ds` | 数组与滑窗、链表、栈、队列、双端队列、哈希表、有向/带权图与 DFA/ε-NFA 自动机模拟器 | 支持 | 完整 |
| `mem` | 交互式 64 位位域、IEEE 754 浮点数、RFC 报文头、C/Rust 结构体字节对齐与栈/堆指针布局 | 支持 | 完整 |
| `matrix` | 分块矩阵、注意力热力图、`A × B = C` 内积探针与 2D 线性变换（含特征向量） | 支持 | 完整 |
| `html`（`sandbox`） | 隔离 HTML/Canvas/WebGL 微应用，支持主题同步、参数滑块、本地 `.html` 文件或按需启用 CDN 库 | — | 尽力 |
| `pipeline` | 多阶段流水线并行拓扑与交互时间轴，支持内联调度或外部 `.json` 文件 | — | 完整 |

> 支持导出的图型提供 **复制 / 导出** 纯图 PNG 以及 **带说明导出**（附加标题、图例、色标与读数）；隔离 HTML 沙箱不为任意作者 HTML 承诺通用 PNG 截图。
>
> 旧版围栏代码块（`plot`、`plot3d`、`fv-venn`、`fv-tree`、`fv-ds`、`fv-mem`、`fv-matrix`、`fastviz`、`fastviz-html`）继续兼容渲染，并提供命令一键迁移为 `.fastviz` 文件。

---

## 核心功能

### 向导式创建与实时预览
- **9 大起步分类与 31 个精选模板**，一键开始任意图型。
- **点选式表单编辑**：直观设置公式、范围（`x`、`yRange`、`zRange`）、交互滑块（`params`）、集合、树节点、图与状态机、结构体、矩阵、HTML 来源及流水线模式，附带通俗字段说明。
- **桌面端独立浮动预览窗**：紧贴右侧检查器弹出，支持标准/大图切换、自由拖动与自动避让，切走标签自动隐藏；移动端自动回退为内嵌预览。
- **配色与材质**：内置 5 套主题配色（`fresh`、`ocean`、`sunset`、`academic`、`monochrome`）与 6 种 3D 质感（`standard`、`glass`、`jelly`、`clay`、`editorial`、`holo`）。
- **LaTeX 公式悬浮窗**：悬停曲线或曲面即可查看标准排版公式。
- **安全编辑保护**：表单与 YAML 源码双向同步；语法出错时保留上一帧可用画面并定位行列；未保存修改与外部文件变动均提供确认保护。

### 资产管理与迁移
- 按名称、路径、标题或标签搜索；按范围（含 **当前笔记**）、类型、未引用、异常状态筛选；支持按目录/类型/平铺分组及按修改时间/名称/引用数排序。
- 展开查看引用该资产的所有笔记并一键跳转；支持复制嵌入链接、重命名（同步更新链接）及批量清理孤立文件至回收站。
- 支持一键扫描并迁移当前笔记或全库中的旧代码块。

---

## 快速上手

1. 点击左侧 **FastViz** 图标、打开资产管理器，或在命令面板运行 **「新建 FastViz 可视化…」**。
2. 选择起步类型或示例模板，结合实时预览点选修改参数；需要精细定制时可随时切到 **源码** 标签页编辑 YAML。
3. 输入文件名后，选择 **创建并插入笔记**（自动插入 `![[FastViz/文件名.fastviz]]`）或 **仅创建文件**。

### `.fastviz` 文件示例

```yaml
schemaVersion: 1
type: plot3d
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

### 桌面端与移动端操作

| 操作 | 桌面端 | 移动端（iOS / iPadOS / Android） |
| --- | --- | --- |
| **控制嵌入宽度** | `![[FastViz/wave.fastviz\|600]]` | `![[FastViz/wave.fastviz\|600]]` |
| **编辑可视化** | 悬停嵌入图 → **编辑**，或打开检查器 | 轻点嵌入图 → **编辑**，或展开侧边抽屉 |
| **平移 / 缩放** | 拖拽平移；点击后滚轮缩放（或 `+` / `-`） | 轻点解锁触控；单指拖拽 / 双指捏合 |
| **查看数值** | 悬停曲线、单元格、区域、位元或节点 | 轻点锁定读数，轻点空白处取消 |
| **3D 旋转** | 拖拽旋转；`ISO` / `XY` / `XZ` 视角按钮 | 单指拖拽旋转 |
| **保存 / 撤销 / 重做** | `Cmd/Ctrl + S`、`Cmd/Ctrl + Z`、`Cmd/Ctrl + Shift + Z` | 抽屉底部按钮 |

---

## 功能示例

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

### 2. 3D 曲面、等势面与物理材质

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

### 4. 树结构与堆双视图

![树结构与堆双视图预览](docs/assets/preview-tree-structures.png)

````markdown
```fv-tree
@rbtree
title: 红黑树（@rbtree）
nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B", null, "6:R*", null, null, null, null, "22:R", "27:R"]
```
````

### 5. 数据结构、图算法与有限状态机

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

### 6. 位域、IEEE 754 与结构体对齐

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

### 7. 矩阵、注意力热力图与 2D 线性变换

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

### 8. 隔离 HTML 微应用

![隔离 HTML 沙箱黑洞吸积盘预览](docs/assets/preview-sandbox-html.png)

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

## 命令与设置

| 命令 | 用途 |
| --- | --- |
| **新建 FastViz 可视化…** | 打开右侧新建向导与实时预览，创建并可选插入 `.fastviz` 文件 |
| **打开 FastViz 检查器** | 打开当前可视化的编辑检查器 |
| **打开 FastViz 资产管理器** | 浏览、搜索、筛选与清理库中的 `.fastviz` 文件 |
| **迁移当前笔记的旧代码块…** | 将当前笔记中的旧代码块转为 `.fastviz` 嵌入 |
| **扫描并批量迁移全库旧代码块…** | 批量迁移全库笔记中的旧代码块 |
| **插入旧版代码块模板…** | 插入兼容模式的旧围栏模板 |
| **显示诊断信息** | 查看运行时连接池与缓存计数 |

主要设置项：
- **资产存放位置**：统一目录（默认 `FastViz/`）或跟随 Obsidian 附件设置。
- **默认模板语言**：`auto`、`zh` 或 `en`。
- **旧围栏兼容开关**：按需开启/关闭泛用围栏（`plot` / `plot3d`）或带前缀旧围栏（`fv-*` / `fastviz` / `fastviz-html`）。
- **HTML 沙箱网络策略**：默认离线（`none`），可按需允许常用前端 CDN（`cdn`）。
- **性能上限**：可调节并发 WebGL 上下文数、沙箱数与像素比上限。

---

## 数学表达式语法

| 分类 | 内置语法与函数 |
| --- | --- |
| **常量** | `pi`（`π`）、`tau`、`e` |
| **运算符** | `+`、`-`、`*`、`/`、`^`、`<`、`<=`、`>`、`>=`、`==`、`!=`、隐式乘法（`2x`、`2pi`） |
| **三角与双曲** | `sin`、`cos`、`tan`、`asin`、`acos`、`atan`、`atan2`、`sinh`、`cosh`、`tanh` |
| **指数与根式** | `exp`、`ln`、`log`、`log10`、`log2`、`sqrt`、`cbrt`、`pow`、`hypot` |
| **分段与限幅** | `if(cond, a, b)`、`select(cond, a, b)`、`step`、`clamp`、`lerp` |
| **辅助函数** | `abs`、`sign`、`floor`、`ceil`、`round`、`trunc`、`fract`、`mod`、`min`、`max`、`sinc`、`deg`、`rad` |

---

## 安装方式

- **Obsidian 社区插件市场** *（上架后）*：**设置 → 第三方插件 → 浏览** → 搜索 **FastViz** 安装并启用。
- **BRAT**：安装 **BRAT** → **Add Beta plugin** → `LieuxC/obsidian-fastviz`。
- **手动安装**：从 [GitHub Releases](https://github.com/LieuxC/obsidian-fastviz/releases) 下载 `main.js`、`manifest.json`、`styles.css` 放入 `<Vault>/.obsidian/plugins/fastviz/`。

## 开源许可证

[MIT](LICENSE)
