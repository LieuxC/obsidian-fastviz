# FastViz

[English](README.md) | **简体中文**

在 Obsidian 桌面端与移动端笔记里直接构建交互式 2D/3D 数学绘图、维恩/欧拉图、树与高级数据结构、有限状态机、底层位域与内存对齐、矩阵与 2D 线性变换、隔离 HTML 沙箱和流水线调度图——**默认静态、按需激活 WebGL、零 `eval`、一键复制 PNG、支持 PDF 导出**。

![FastViz 3D 表面质感效果预览](docs/assets/preview-3d-finishes.png)

写数学、算法或系统底层笔记时，静态贴图难以交互调参，而每张图常驻 Three.js 或裸 iframe 又会迅速耗尽 Chromium 的 WebGL 上下文上限（8～16 个）并导致后台空转。

FastViz 采用**默认静态、按需激活、闲置回收**架构：滚出视口或空闲超时后自动退回轻量预览并归还 WebGL 上下文；HTML 沙箱与动画播放器在滚出视口时自动暂停；所有数学表达式均经内置词法/语法分析器编译为栈式字节码 VM 求值，绝不使用 `eval` 或 `new Function`。

> **全面支持桌面端与移动端（iOS / iPadOS / Android，`isDesktopOnly: false`）**：全图表统一平移与缩放、双指捏合缩放、防误触滚动护栏（轻点激活交互，避免抢占笔记竖向滚动）、点按探针读数、3D 静态视图零延迟预览拖拽，以及移动端 WebGL 池/DPR 内存保护。支持通过命令面板 **「FastViz: 插入可视化模板…」**（30 个精选交互模板）一键插入代码块。

---

## 代码块速览

FastViz 注册了 4 个核心语言块与 5 个模板简写块（所有模板也可通过 `fastviz` 代码块配合 `@指令` 或 `template:` 调用）：

| 代码块 | 用途 | 渲染与交互亮点 |
| --- | --- | --- |
| `plot` | 2D 函数、参数/极坐标/隐式曲线、阴影填充、黎曼和、2D 向量场与流线 | 自适应采样 + Marching Squares + RK4 流线 + SVG |
| `plot3d` | 3D 显式/参数/隐式等值面、空间曲线、特征点与向量 | Canvas 2D 静态预览 + Three.js WebGL 按需激活 + 6 种质感 |
| `fv-venn` | 2～4 集合维恩图、面积成比例欧拉图（`@euler`）、SQL JOIN 预设 | 精确原子区布尔表达式求值 + SVG 裁剪/遮罩高亮 |
| `fv-tree` | 二叉树/BST/红黑树/AVL/Trie/线段树/B+ 树/堆双视图等 10 种树 | 严格左右偏移 + 子树折叠 + 四序自动遍历 + 堆数组联动 |
| `fv-ds` | 数组滑窗、链表、栈/队列、哈希表、图布局、DFA/ε-NFA 自动机（`@fsm`） | 确定性 Sugiyama/力导向布局 + 实时字符串模拟 + 步进播放 |
| `fv-mem` | 64 位位域/IEEE 754（`@bitfield`）、Struct 字节对齐（`@struct`）、栈/堆（`@memory`） | 点击位翻转解码 + RFC 多行报文 + 最优重排省空间对比 |
| `fv-matrix` | 分块矩阵、Attention 热力图、`A × B = C` 内积探针、2D 线性变换（`@transform`） | 悬停行×列内积展开 + 网格形变动画 + 特征向量解析 |
| `fastviz-html` | 自定义交互式 HTML / Canvas / WebGL / D3 微组件 | `sandbox="allow-scripts"` 隔离 iframe + CSP + `window.fastviz` SDK |
| `fastviz` | 统一模板宿主（支持 `@euler` / `@rbtree` / `@fsm` / `@bitfield` / `@transform` 与 `pipeline-schedule`） | 统一顶栏外观切换、PNG 复制/导出与源码保存 |

---

## 1. 2D 数学与微积分（`plot`）

![FastViz 2D 交互函数图预览](docs/assets/preview-2d-plot.png)

支持 **L1 简写模式**（一行一个公式，支持 `if` / `step` / `clamp` 分段函数与 `#`/`%%` 注释）与 **L2 YAML 配置模式**。

### 极坐标、隐式曲线、黎曼和与向量场示例

````markdown
```plot
title: 定积分中点黎曼和逼近 ∫ sin(x) dx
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

````markdown
```plot
title: 阻尼谐振子相空间（点击画布可投放自定义流线种子）
style: sunset
x: [-3, 3]
yRange: [-3, 3]
vectorField:
  dx: y
  dy: -x - c * y
  density: 14
  streamlines: true
  seeds: [[2.2, 0], [-2.2, 0]]
params:
  c: { min: 0, max: 1.5, value: 0.25, step: 0.05 }
height: 360
```
````

### `plot` 支持的字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `y` | `string \| object \| Array` | 显式函数 `y = f(x)`；对象形式支持 `color` / `dashed` / `width` / `opacity` / `label` |
| `parametric` | `object \| object[]` | 参数曲线 `{ x, y, t: [min, max], color?, dashed?, width?, opacity?, label? }`（自适应曲率细分） |
| `polar` | `string \| object \| Array` | 极坐标曲线 `r = f(theta)`（亦可用 `t`），对象支持 `theta` 范围与单曲线样式 |
| `polarGrid` | `boolean` | 开启极坐标同心圆与角度射线背景网格（默认 `false`） |
| `implicit` | `string \| object \| Array` | 2D 隐式等值曲线 `F(x, y) = c`（Marching Squares + 鞍点消歧 + 曲线样式） |
| `fill` | `object \| object[]` | 区间阴影填充 `{ y1, y2?, domain?, where?: "all" \| "y1>=y2" \| "y1<=y2", color?, opacity? }` |
| `riemann` | `object` | 定积分黎曼和 `{ expr, domain: [a, b], n, method?: "left" \| "right" \| "midpoint" \| "trapezoid" }`，自动输出 `S_n`、`∫f(x)dx` 与 `\|误差\|` |
| `vectorField` | `object` | 2D 向量场 `{ dx, dy, density?, scale?, streamlines?, seeds? }`；开启 `streamlines` 后点击舞台可交互投放 RK4 相轨线 |
| `vectors`, `points` | `object \| object[]` | 2D 向量箭头与特征点标记（各 ≤ 32 个，可脱离曲线独立构图） |
| `x`, `yRange` | `[min, max]` | 坐标范围，支持 `"-2*pi"` 等常量表达式 |
| `params`, `readout` | `object / Array` | 数值滑块（≤ 6）、`presets` 快捷预设（≤ 12）与只读标量读数栏（≤ 8） |
| `style`, `height`, `title` | `string / number` | 5 套配色预设、高度（`200`–`1200`）、标题 |

---

## 2. 3D 曲面与隐式等值面（`plot3d`）

支持显式曲面 `z`、参数曲面 `parametric`、3D 隐式等值面 `implicit`（Marching Tetrahedra）、空间曲线 `curves`、特征点 `points`、空间向量 `vectors`，以及 **5 套配色 × 6 种表面质感（`standard` / `glass` / `jelly` / `clay` / `editorial` / `holo`）× 曲面等高线（`contours`）× 底面投影（`floorProjection`）** 正交组合。

````markdown
```plot3d
title: 双点电荷等势面（3D 隐式曲面）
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

## 3. 维恩图与欧拉图（`fv-venn` / `@euler`）

- **2～4 集合维恩图**：支持 2/3 圆对称布局与 4 倾斜椭圆全 16 原子区布局。
- **L1 自动交集**：直接写 `A: [1, 2, 3]` 与 `B: [2, 3, 4]` 自动去重并划分所有互斥原子区。
- **布尔集合代数与 SQL JOIN 预设**：支持 `&`/`∩`、`|`/`∪`、`^`/`⊕`、`-`/`\`、`!`/`~`/`¬`/`'` 运算符，内置 `presets: sql-join` 7 种连接模式，并在底部实时输入框校验任意集合表达式。
- **面积成比例欧拉图（`@euler` / `layout: euler`）**：按集合与两两交集大小数值求解圆半径与圆心距（支持真子集嵌套与完全分离）。

````markdown
```fv-venn
title: SQL JOIN 连接语义
universe: { label: "U (全体记录)", size: 200 }
sets:
  - { id: A, label: "Orders (A)", size: 120 }
  - { id: B, label: "Customers (B)", size: 90 }
intersections:
  "A & B": { size: 45, label: "匹配记录" }
presets: sql-join
```
````

---

## 4. 树与高级树结构（`fv-tree`）

内置 **10 种树变体**：`binary`、`bst`、`avl`、`rbtree`、`trie`、`segment`、`btree`、`bplustree`、`heap`、`generic`，支持通过 `@rbtree`、`@avl`、`@bplustree`、`@heap`、`@segment`、`@trie` 等指令或 `kind:` 指定。

- **极简输入**：支持 LeetCode 层序数组（`[10:B, 5:R, 15:R, null, 7:B*]`）、缩进大纲（`edge: node`）与嵌套 YAML `root`。
- **行内节点标记**：`:R` / `:B`（红黑颜色）、`(bf=+1)` / `[-1]`（平衡因子徽章）、`*`（高亮/终止态）。
- **交互能力**：严格二进制左右偏移、点击任意节点折叠/展开子树、悬停高亮根到节点路径、二叉树 **前/中/后/层序 4 序自动遍历步进**，以及 `@heap` 的**树+数组双向联动高亮**。

````markdown
```fv-tree
@heap
[50, 30, 40, 10, 20, 35, 25]
```
````

---

## 5. CS 数据结构与有限状态机（`fv-ds` / `@fsm`）

覆盖 **数组（1D/2D、滑窗 `window`、多指针 `pointers`）**、**单/双/环形链表（`1 -> 2 -> 3`、`A <-> B`、`cycleTo`）**、**栈/队列/双端队列**、**哈希表（拉链法 `chaining` 与开放寻址探测弧 `probing`）**、**有向/无向图（Sugiyama 分层 / 确定性力导向）** 以及 **DFA / ε-NFA 有限状态机（`@fsm`）**。

- 所有线性与图结构均支持 `steps` 算法步进播放器（播放/暂停、倍速、进度条、方向键、离屏自动暂停）。
- `@fsm` 内置实时测试串输入框、输入纸带进度、双圈接受态与 `ACCEPTED / REJECTED` 判定徽章，支持 `eps` / `ε` 闭包子集构造。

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

## 6. 系统位域、浮点解码与内存对齐（`fv-mem`）

- **交互式位域（`@bitfield`）**：基于 64 位无精度损失 `BigInt`，内置 `ieee754-fp32` / `fp16` / `bf16` / `riscv-r` / `ipv4` / `tcp` 预设；点击任意一位实时翻转 0/1，支持输入浮点数或一键跳转 `-0`、`Subnormal`、`Infinity`、`NaN`。
- **Struct 字节对齐（`@struct`）**：直接粘贴 C/Rust 结构体字段声明，自动计算偏移与斜纹 Padding 字节，支持一键切换 `x64`/`x86`、`pack(1/2/4/8)` 与 **并排最优重排省空间对比**。
- **内存区域与指针（`@memory`）**：展示 Stack 栈帧（`rbp`/`rsp`）与 Heap 堆对象间的平滑贝塞尔指针曲线。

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

## 7. 矩阵运算、热力图与 2D 线性变换（`fv-matrix` / `@transform`）

- **矩阵与分块矩阵**：支持 L1 空白/逗号矩阵与 `|` / `---` 分块线，以及 `square` / `round` / `det` / `norm` 括号。
- **Attention 热力图**：`heatmap: true` 配合 `rowLabels` / `colLabels` 与 `viridis` / `coolwarm` 等色带，自动依据明度切换高对比文字色。
- **自动矩阵运算（`equation`）**：输入 `A`、`B` 与 `op: "*"`（或 `"+"`/`"-"`）自动计算结果矩阵 `C`；悬停 `C[i][j]` 联动高亮 `A` 的第 `i` 行、`B` 的第 `j` 列并展开完整内积公式。
- **2D 线性变换舞台（`@transform`）**：平滑播放单位网格从 $I$ 形变至 $M$（支持复合因子 `factors`），实时渲染行列式面积平行四边形（$\det < 0$ 暖红定向翻转）、单位圆椭圆化、特征向量张成线与 `det / tr / rank / λ` 读数。

````markdown
```fv-matrix
@transform
title: 对称拉伸与正交特征向量
matrix: [[2, 1], [1, 2]]
vectors: [{ x: 1, y: 0.4, label: v }]
initialT: 1
```
````

---

## 8. 隔离 HTML 沙箱（`fastviz-html`）与流水线调度（`pipeline-schedule`）

![FastViz 隔离 HTML 沙箱黑洞吸积盘预览](docs/assets/preview-sandbox-html.png)

- **`fastviz-html`**：支持内联 HTML（以 `<` 开头）或引用 Vault 内 `.html` 文件（`src:`），支持宿主参数滑块/布尔开关、`props`、`ui: true` 控件样式、300 ms 防抖热重载及 `network: none | cdn` CSP 隔离（固定 `sandbox="allow-scripts"`，不含 `allow-same-origin`）。
- **`pipeline-schedule`**：在 `fastviz` 代码块中写 `template: pipeline-schedule` 与 `data: xxx.json`，展示等轴测拓扑与双层 Canvas 泳道时间轴。

---

## 工具栏、命令面板与数学表达式

- **一键复制与导出 PNG**：所有 2D/3D 图表及可视化模板顶栏均提供 **「复制」**（直接写入系统剪贴板 PNG，方便粘贴到微信/PPT/文档）与 **「导出」**（保存高清 PNG 至 Vault 附件目录），以及 **「外观 ▾」** 实时切换 5 套配色并支持 PDF 干净打印。
- **命令面板模板库**：按 `Cmd/Ctrl + P` 执行 **「FastViz: 插入可视化模板…」**，按中英文关键字模糊搜索并一键插入 30 个精选模板。
- **数学表达式语法**：
  - 常量：`pi`、`tau`（$2\pi$）、`e`
  - 运算符：`+`、`-`、`*`、`/`、`^`（右结合），支持隐式乘法（`2x`、`2pi`、`3(x+1)`）
  - 三角与双曲：`sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `sinh`, `cosh`, `tanh`
  - 指数与根式：`exp`, `ln`, `log`, `log10`, `log2`, `sqrt`, `cbrt`, `pow`, `hypot`
  - 分段、取整与辅助：`if(cond, a, b)`, `select(cond, a, b)`, `step(x)`, `clamp(x, lo, hi)`, `lerp(a, b, t)`, `fract(x)`, `sinc(x)`, `deg(rad)`, `rad(deg)`, `abs`, `sign`, `floor`, `ceil`, `round`, `trunc`, `mod`, `min`, `max`

---

## 安装与本地开发

- **BRAT 自动更新**：安装 BRAT 插件 → Add Beta plugin → 输入 `LieuxC/obsidian-fastviz`。
- **手动安装 / 本地构建**（Node.js >= 22）：下载或构建 `main.js`、`manifest.json`、`styles.css` 放入 `<Vault>/.obsidian/plugins/fastviz/`。

```sh
npm install
npm test          # 运行 Vitest 单元测试与模板挂载验收
npm run lint      # ESLint 与模块依赖边界校验
npm run build     # TypeScript 类型检查并打包生产环境 main.js
```

发版流程见 [`docs/RELEASING.md`](docs/RELEASING.md)，架构决策见 [`docs/DECISIONS.md`](docs/DECISIONS.md)。

## 开源许可证

[MIT](LICENSE)
