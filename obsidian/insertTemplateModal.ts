import { FuzzySuggestModal, type App, type Editor, type FuzzyMatch } from "obsidian";
import {
  getCapabilitiesForBlockLanguage,
  TEMPLATE_BLOCK_ALIASES,
  TEMPLATE_DIRECTIVE_MAP,
  type TemplateCapabilities,
} from "../src/core/config/templateCatalog";
import { getActiveLocale, type Locale } from "../src/core/i18n";

export type TemplateGalleryLanguage =
  | "plot"
  | "plot3d"
  | "fv-venn"
  | "fv-tree"
  | "fv-ds"
  | "fv-mem"
  | "fv-matrix"
  | "fastviz-html";

export interface LocalizedText {
  readonly zh: string;
  readonly en: string;
}

export interface FastVizTemplateSnippet {
  readonly id: string;
  readonly language: TemplateGalleryLanguage;
  readonly category: LocalizedText;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly keywords: readonly string[];
  readonly body: string;
}

export const FASTVIZ_TEMPLATE_GALLERY: readonly FastVizTemplateSnippet[] = [
  // ── 2D Math Plots (plot) ─────────────────────────────────────────────────
  {
    id: "plot-l1-functions",
    language: "plot",
    category: { zh: "2D 数学", en: "2D Math" },
    title: { zh: "L1 简写函数与分段曲线", en: "L1 Shorthand & Piecewise Functions" },
    description: { zh: "一行一个函数，支持 if / step 分段与自动渐近线断开", en: "One formula per line with if/step piecewise curves and asymptote splitting" },
    keywords: ["plot", "2d", "function", "sin", "piecewise", "shorthand", "函数"],
    body: [
      "sin(x)",
      "0.5 * cos(2 * x)",
      "if(x, sin(x) / x, 1)",
    ].join("\n"),
  },
  {
    id: "plot-l2-implicit",
    language: "plot",
    category: { zh: "2D 数学", en: "2D Math" },
    title: { zh: "2D 隐式等值曲线（Marching Squares）", en: "2D Implicit Contours (Marching Squares)" },
    description: { zh: "绘制 F(x, y) = c 隐式曲线，如双纽线、圆锥曲线与心形线", en: "Plot F(x, y) = c implicit curves like lemniscates, conics, and hearts" },
    keywords: ["plot", "implicit", "contour", "marching squares", "隐式", "曲线"],
    body: [
      "title: 隐式曲线族（圆与双曲线）",
      "style: fresh",
      "x: [-4, 4]",
      "yRange: [-4, 4]",
      "implicit:",
      "  - expr: x^2 + y^2 = r^2",
      "    color: sky",
      "    label: 圆 x^2 + y^2 = r^2",
      "  - expr: x^2 - y^2 = 2",
      "    color: rose",
      "    dashed: true",
      "    label: 双曲线 x^2 - y^2 = 2",
      "params:",
      "  r: [1, 3.5, 2.2]",
      "height: 340",
    ].join("\n"),
  },
  {
    id: "plot-polar-grid",
    language: "plot",
    category: { zh: "2D 数学", en: "2D Math" },
    title: { zh: "极坐标玫瑰线与极网格", en: "Polar Rose Curve & Polar Grid" },
    description: { zh: "启用极坐标网格（polarGrid）并实时调节花瓣参数 k", en: "Polar coordinates with radial gridlines and interactive petal parameter k" },
    keywords: ["plot", "polar", "polarGrid", "cardioid", "rose", "极坐标"],
    body: [
      "title: 极坐标玫瑰线与心形线",
      "style: ocean",
      "polarGrid: true",
      "x: [-2.6, 2.6]",
      "yRange: [-2.6, 2.6]",
      "polar:",
      "  - r: 2 * cos(k * theta)",
      "    theta: [0, 2*pi]",
      "    color: sky",
      "    label: r = 2 cos(kθ)",
      "  - r: 1 + cos(theta)",
      "    theta: [0, 2*pi]",
      "    color: rose",
      "    dashed: true",
      "    label: 心形线 1 + cos(θ)",
      "params:",
      "  k: { min: 1, max: 6, value: 3, step: 1 }",
      "height: 360",
    ].join("\n"),
  },
  {
    id: "plot-riemann-integral",
    language: "plot",
    category: { zh: "2D 数学", en: "2D Math" },
    title: { zh: "定积分黎曼和交互演示", en: "Interactive Riemann Sum & Integral" },
    description: { zh: "拖动滑块 N 观察矩形逼近定积分，实时显示 S_n 与误差", en: "Slide N to approximate a definite integral with live S_n and error readout" },
    keywords: ["plot", "riemann", "integral", "calculus", "积分", "黎曼和"],
    body: [
      "title: 定积分黎曼和逼近 ∫ sin(x) dx",
      "style: fresh",
      "x: [-0.4, 3.6]",
      "yRange: [-0.25, 1.35]",
      "y:",
      "  - expr: sin(x)",
      "    color: sky",
      "    width: 2.5",
      "    label: sin(x)",
      "riemann:",
      "  expr: sin(x)",
      "  domain: [0, pi]",
      "  n: N",
      "  method: midpoint",
      "params:",
      "  N: { min: 4, max: 64, value: 12, step: 1 }",
      "height: 340",
    ].join("\n"),
  },
  {
    id: "plot-vector-field",
    language: "plot",
    category: { zh: "2D 数学", en: "2D Math" },
    title: { zh: "2D 向量场与 RK4 相图流线", en: "2D Vector Field & RK4 Streamlines" },
    description: { zh: "阻尼谐振子相平面，点击画布可投放自定义流线种子", en: "Damped oscillator phase portrait; click the canvas to drop custom streamlines" },
    keywords: ["plot", "vectorField", "ode", "phase", "streamlines", "rk4", "向量场", "相图"],
    body: [
      "title: 阻尼谐振子相平面 (x' = y, y' = -x - c·y)",
      "style: sunset",
      "x: [-3, 3]",
      "yRange: [-3, 3]",
      "vectorField:",
      "  dx: y",
      "  dy: -x - c * y",
      "  density: 14",
      "  streamlines: true",
      "  seeds:",
      "    - [2.2, 0]",
      "    - [-2.2, 0]",
      "    - [0, 2.2]",
      "params:",
      "  c: { min: 0, max: 1.5, value: 0.25, step: 0.05 }",
      "height: 360",
    ].join("\n"),
  },

  // ── 3D Math Plots (plot3d) ───────────────────────────────────────────────
  {
    id: "plot3d-jelly-floor",
    language: "plot3d",
    category: { zh: "3D 曲面", en: "3D Surface" },
    title: { zh: "凝脂果冻 / 液态玻璃 3D 曲面与底面投影", en: "Translucent Jelly 3D Surface + Floor Projection" },
    description: { zh: "物理双层折射质感搭配曲面等高线与底面投影", en: "Dual-layer physical finish with anti-aliased contours and floor projection" },
    keywords: ["plot3d", "jelly", "glass", "surface", "contours", "floorProjection", "3d"],
    body: [
      "title: 凝脂果冻高斯波包",
      "style: sunset",
      "finish: jelly",
      "contours: true",
      "floorProjection: true",
      "z: 1.35 * exp(-0.35 * (x^2 + y^2)) + 0.32 * cos(1.6 * x) * cos(1.6 * y)",
      "x: [-2.6, 2.6]",
      "y: [-2.6, 2.6]",
      "height: 400",
    ].join("\n"),
  },
  {
    id: "plot3d-implicit-orbital",
    language: "plot3d",
    category: { zh: "3D 曲面", en: "3D Surface" },
    title: { zh: "3D 隐式等势面 / 轨道壳体", en: "3D Implicit Equipotential / Orbital Isosurface" },
    description: { zh: "Marching Tetrahedra 提取 3D 隐式等值面，支持滑块实时调等势值", en: "Extract smooth 3D implicit isosurfaces with an interactive level slider" },
    keywords: ["plot3d", "implicit", "isosurface", "orbital", "physics", "chemistry", "隐式曲面"],
    body: [
      "title: 双点电荷等势面",
      "style: ocean",
      "finish: editorial",
      "contours: true",
      "x: [-3.2, 3.2]",
      "y: [-3.2, 3.2]",
      "zRange: [-3.2, 3.2]",
      "implicit:",
      "  expr: 1 / sqrt((x - 1.1)^2 + y^2 + z^2 + 0.08) + 1 / sqrt((x + 1.1)^2 + y^2 + z^2 + 0.08) = V",
      "  resolution: 28",
      "params:",
      "  V: [0.9, 2.2, 1.35]",
      "height: 400",
    ].join("\n"),
  },

  // ── Venn & Euler Diagrams (fv-venn) ──────────────────────────────────────
  {
    id: "venn-3set-l1",
    language: "fv-venn",
    category: { zh: "维恩 / 欧拉图", en: "Venn & Euler" },
    title: { zh: "三集合 L1 自动交集计算", en: "3-Set L1 Auto-Intersection" },
    description: { zh: "直接列出元素数组，自动去重并计算 8 个互斥原子区域", en: "List elements per set; automatically computes all 8 disjoint regions" },
    keywords: ["venn", "set", "intersection", "3-set", "维恩图", "集合"],
    body: [
      "Frontend: [TypeScript, React, CSS, WebGL]",
      "Backend: [TypeScript, Rust, SQL, Docker]",
      "Systems: [Rust, C++, Linux, Docker, WebGL]",
    ].join("\n"),
  },
  {
    id: "venn-sql-join",
    language: "fv-venn",
    category: { zh: "维恩 / 欧拉图", en: "Venn & Euler" },
    title: { zh: "SQL JOIN 交互式集合运算", en: "Interactive SQL JOIN Presets" },
    description: { zh: "一键切换 INNER / LEFT / ANTI / FULL OUTER JOIN 并查看全集补集", en: "Click chips for INNER, LEFT, ANTI, and FULL OUTER JOIN with universe box" },
    keywords: ["venn", "sql", "join", "database", "boolean", "交集", "补集"],
    body: [
      "title: SQL JOIN 连接语义",
      "universe: { label: \"U (全库记录)\", size: 200 }",
      "sets:",
      "  - { id: A, label: \"Orders (A)\", size: 120 }",
      "  - { id: B, label: \"Customers (B)\", size: 90 }",
      "intersections:",
      "  \"A & B\": { size: 45, label: \"匹配行\" }",
      "highlight: \"A & B\"",
      "presets: sql-join",
      "height: 340",
    ].join("\n"),
  },
  {
    id: "venn-4set-ellipse",
    language: "fv-venn",
    category: { zh: "维恩 / 欧拉图", en: "Venn & Euler" },
    title: { zh: "四集合对称椭圆（全 16 区域）", en: "4-Ellipse Symmetric Venn (All 16 Regions)" },
    description: { zh: "四倾斜椭圆精确覆盖 2⁴ = 16 个原子区，支持任意布尔表达式高亮", en: "Four tilted ellipses covering all 16 regions with custom boolean expressions" },
    keywords: ["venn", "4-set", "ellipse", "boolean", "四集合", "椭圆"],
    body: [
      "title: 四集合全 16 区域维恩图",
      "style: ocean",
      "sets:",
      "  - { id: A, label: \"A (语法)\", size: 40 }",
      "  - { id: B, label: \"B (类型)\", size: 40 }",
      "  - { id: C, label: \"C (并发)\", size: 40 }",
      "  - { id: D, label: \"D (内存)\", size: 40 }",
      "highlight: \"(A & B) | (C & D)\"",
      "height: 380",
    ].join("\n"),
  },
  {
    id: "venn-euler-proportional",
    language: "fv-venn",
    category: { zh: "维恩 / 欧拉图", en: "Venn & Euler" },
    title: { zh: "三圆面积成比例欧拉图（@euler）", en: "3-Circle Area-Proportional Euler (@euler)" },
    description: { zh: "按集合大小与两两交集数值优化圆半径与圆心距，呈现真实面积占比", en: "Optimizes circle radii and pairwise distances to match true set areas" },
    keywords: ["euler", "venn", "area", "proportional", "欧拉图", "面积"],
    body: [
      "@euler",
      "title: 面积成比例欧拉图",
      "style: sunset",
      "sets:",
      "  - { id: AI, label: \"AI 研究\", size: 100 }",
      "  - { id: Math, label: \"应用数学\", size: 75 }",
      "  - { id: Sys, label: \"系统工程\", size: 55 }",
      "intersections:",
      "  \"AI & Math\": 32",
      "  \"AI & Sys\": 22",
      "  \"Math & Sys\": 12",
      "  \"AI & Math & Sys\": 6",
      "height: 360",
    ].join("\n"),
  },

  // ── Trees & Advanced Trees (fv-tree) ─────────────────────────────────────
  {
    id: "tree-bst-traversal",
    language: "fv-tree",
    category: { zh: "树结构", en: "Trees" },
    title: { zh: "二叉搜索树（BST）与四序自动遍历", en: "Binary Search Tree + 4-Order Auto-Traversal" },
    description: { zh: "LeetCode 层序数组简写，自带前/中/后/层序步进播放器与子树折叠", en: "LeetCode array shorthand with built-in pre/in/post/level-order step playback" },
    keywords: ["tree", "bst", "binary", "traversal", "leetcode", "二叉树", "遍历"],
    body: "[10, 5, 15, 3, 7, 12, 18]",
  },
  {
    id: "tree-rbtree",
    language: "fv-tree",
    category: { zh: "树结构", en: "Trees" },
    title: { zh: "红黑树（@rbtree）", en: "Red-Black Tree (@rbtree)" },
    description: { zh: "使用 :B / :R 标记黑红节点，* 高亮新插入节点，悬停显示根到叶路径", en: "Mark nodes with :B/:R and * highlight; hover any node for root-to-node path" },
    keywords: ["tree", "rbtree", "red-black", "红黑树"],
    body: [
      "@rbtree",
      "[13:B, 8:R, 17:R, 1:B, 11:B, 15:B, 25:B, null, 6:R*, null, null, null, null, 22:R, 27:R]",
    ].join("\n"),
  },
  {
    id: "tree-avl",
    language: "fv-tree",
    category: { zh: "树结构", en: "Trees" },
    title: { zh: "AVL 平衡树与平衡因子（@avl）", en: "AVL Tree with Balance Factors (@avl)" },
    description: { zh: "通过 (bf=...) 徽章直观标注每个节点的平衡因子", en: "Annotate balance factors via (bf=...) badges on each node" },
    keywords: ["tree", "avl", "balance", "rotation", "平衡树"],
    body: [
      "@avl",
      "title: AVL 树与平衡因子",
      "nodes: [\"30(bf=+1)\", \"20(bf=+1)\", \"40(bf=0)\", \"10(bf=0)\", \"25(bf=0)\", null, \"50(bf=0)\", \"5(bf=0)*\"]",
      "height: 340",
    ].join("\n"),
  },
  {
    id: "tree-bplustree",
    language: "fv-tree",
    category: { zh: "树结构", en: "Trees" },
    title: { zh: "B+ 树与叶子链表（@bplustree）", en: "B+Tree with Leaf Chain (@bplustree)" },
    description: { zh: "多键胶囊节点、m+1 指针锚点以及数据库索引范围查询叶子链表", en: "Multi-key capsule nodes, m+1 pointer anchors, and horizontal leaf chain" },
    keywords: ["tree", "bplustree", "btree", "database", "index", "b+树"],
    body: [
      "@bplustree",
      "title: 数据库 B+ 树索引",
      "style: ocean",
      "root:",
      "  id: r",
      "  keys: [20, 40]",
      "  children:",
      "    - { id: l0, keys: [5, 12, 18] }",
      "    - { id: l1, keys: [20, 28, 35] }",
      "    - { id: l2, keys: [40, 55, 70] }",
      "height: 320",
    ].join("\n"),
  },
  {
    id: "tree-heap-dual",
    language: "fv-tree",
    category: { zh: "树结构", en: "Trees" },
    title: { zh: "二叉堆树+数组双视图（@heap）", en: "Binary Heap Dual Tree + Array View (@heap)" },
    description: { zh: "悬停树节点或数组格同步高亮父节点 ⌊(i-1)/2⌋ 与左右子 2i+1 / 2i+2", en: "Hover tree nodes or array cells to cross-highlight parent & children indices" },
    keywords: ["tree", "heap", "priority queue", "array", "堆", "优先队列"],
    body: [
      "@heap",
      "[50, 30, 40, 10, 20, 35, 25]",
    ].join("\n"),
  },
  {
    id: "tree-segment",
    language: "fv-tree",
    category: { zh: "树结构", en: "Trees" },
    title: { zh: "线段树与区间惰性标记（@segment）", en: "Segment Tree with Range & Lazy Tags (@segment)" },
    description: { zh: "展示区间和节点 [L, R] 与红色 lazy 延迟更新徽章", en: "Displays interval ranges [L, R], sums, and lazy propagation badges" },
    keywords: ["tree", "segment", "range query", "lazy", "线段树"],
    body: [
      "@segment",
      "title: 区间和线段树（含 Lazy 标记）",
      "root:",
      "  id: s0",
      "  label: \"26\"",
      "  range: [0, 3]",
      "  lazy: \"+2\"",
      "  children:",
      "    - id: s1",
      "      label: \"11\"",
      "      range: [0, 1]",
      "      children:",
      "        - { id: s3, label: \"4\", range: [0, 0] }",
      "        - { id: s4, label: \"7\", range: [1, 1] }",
      "    - id: s2",
      "      label: \"15\"",
      "      range: [2, 3]",
      "      children:",
      "        - { id: s5, label: \"6\", range: [2, 2] }",
      "        - { id: s6, label: \"9\", range: [3, 3] }",
      "height: 340",
    ].join("\n"),
  },

  // ── CS Data Structures & Automata (fv-ds) ────────────────────────────────
  {
    id: "ds-array-sliding-window",
    language: "fv-ds",
    category: { zh: "数据结构与自动机", en: "Data Structures & FSM" },
    title: { zh: "数组滑动窗口与双指针步进", en: "Array Sliding Window & Two Pointers" },
    description: { zh: "带 L / R 指针、高亮窗口框与分步算法播放控件", en: "Sliding window frame, L/R pointers, and step-by-step playback controls" },
    keywords: ["ds", "array", "sliding window", "two pointers", "steps", "数组", "滑动窗口"],
    body: [
      "type: array",
      "title: 固定长度滑动窗口（k = 3）",
      "values: [4, 2, 1, 7, 8, 1, 2]",
      "pointers: { L: 0, R: 2 }",
      "window: [0, 2]",
      "steps:",
      "  - title: 初始窗口 [0..2]",
      "    caption: 当前窗口和 = 4 + 2 + 1 = 7",
      "    pointers: { L: 0, R: 2 }",
      "    window: [0, 2]",
      "    highlight: [0, 1, 2]",
      "  - title: 右移至 [1..3]",
      "    caption: 减去 a[0]=4，加上 a[3]=7，窗口和 = 10",
      "    pointers: { L: 1, R: 3 }",
      "    window: [1, 3]",
      "    highlight: [3]",
      "  - title: 右移至 [2..4]",
      "    caption: 窗口和达到最大值 1 + 7 + 8 = 16",
      "    pointers: { L: 2, R: 4 }",
      "    window: [2, 4]",
      "    highlight: [2, 3, 4]",
      "height: 240",
    ].join("\n"),
  },
  {
    id: "ds-linked-list-cycle",
    language: "fv-ds",
    category: { zh: "数据结构与自动机", en: "Data Structures & FSM" },
    title: { zh: "环形链表与快慢指针（Floyd 判圈）", en: "Circular Linked List (Floyd Cycle Detection)" },
    description: { zh: "带底部回环贝塞尔弧线与 head / slow / fast 指针标注", en: "Linked list with bottom cycle Bezier arc and head/slow/fast pointers" },
    keywords: ["ds", "linked-list", "list", "cycle", "floyd", "链表"],
    body: [
      "type: linked-list",
      "title: Floyd 快慢指针检测链表环",
      "values: [10, 20, 30, 40, 50]",
      "cycleTo: 2",
      "pointers: { head: 0, slow: 2, fast: 4 }",
      "height: 240",
    ].join("\n"),
  },
  {
    id: "ds-hash-chaining",
    language: "fv-ds",
    category: { zh: "数据结构与自动机", en: "Data Structures & FSM" },
    title: { zh: "拉链法哈希表（Chaining Hash Table）", en: "Separate Chaining Hash Table" },
    description: { zh: "直观展示哈希桶数组、冲突拉链与负载因子 α 读数", en: "Visualizes hash buckets, collision chains, and live load factor α" },
    keywords: ["ds", "hash", "hash-table", "chaining", "buckets", "哈希表"],
    body: [
      "type: hash-table",
      "title: 拉链法哈希表（mod 5）",
      "mode: chaining",
      "size: 5",
      "buckets:",
      "  0: [\"k0:10\", \"k5:55\"]",
      "  1: [\"k1:21\"]",
      "  3: [\"k3:33\", \"k8:88\", \"k13:13\"]",
      "  4: [\"k4:42\"]",
      "height: 300",
    ].join("\n"),
  },
  {
    id: "ds-weighted-graph",
    language: "fv-ds",
    category: { zh: "数据结构与自动机", en: "Data Structures & FSM" },
    title: { zh: "带权有向图与最短路步进", en: "Weighted Directed Graph & Shortest Path Steps" },
    description: { zh: "确定性 Sugiyama 分层布局，演示边松弛与访问序列", en: "Deterministic Sugiyama layout stepping through edge relaxations" },
    keywords: ["ds", "graph", "dag", "dijkstra", "weighted", "图", "最短路"],
    body: [
      "type: graph",
      "title: 有向带权图最短路松弛",
      "style: ocean",
      "nodes: [S, A, B, C, T]",
      "edges:",
      "  - [S, A, \"2\"]",
      "  - [S, B, \"5\"]",
      "  - [A, B, \"1\"]",
      "  - [A, C, \"4\"]",
      "  - [B, C, \"2\"]",
      "  - [C, T, \"3\"]",
      "steps:",
      "  - title: 从源点 S 出发",
      "    highlight: [S]",
      "  - title: 松弛 S → A (2) 与 A → B (3)",
      "    visited: [S, A]",
      "    highlight: [B]",
      "    edges: [[S, A], [A, B]]",
      "  - title: 沿最短路径抵达 T (总权 8)",
      "    visited: [S, A, B, C]",
      "    highlight: [T]",
      "    edges: [[S, A], [A, B], [B, C], [C, T]]",
      "height: 300",
    ].join("\n"),
  },
  {
    id: "ds-fsm-simulator",
    language: "fv-ds",
    category: { zh: "数据结构与自动机", en: "Data Structures & FSM" },
    title: { zh: "DFA / ε-NFA 有限状态机字符串模拟器（@fsm）", en: "Interactive DFA / ε-NFA Simulator (@fsm)" },
    description: { zh: "内置实时测试串输入框、纸带进度、双圈接受态与 ACCEPTED/REJECTED 判定", en: "Live test-string input, tape highlights, double-ring accept states & verdict" },
    keywords: ["ds", "fsm", "dfa", "nfa", "automata", "regex", "自动机", "状态机"],
    body: [
      "@fsm",
      "-> q0",
      "((q2))",
      "q0 -> q1: a",
      "q1 -> q1: b",
      "q1 -> q2: a",
      "input: \"abba\"",
    ].join("\n"),
  },

  // ── Systems Bitfield & Memory Layout (fv-mem) ────────────────────────────
  {
    id: "mem-ieee754-fp32",
    language: "fv-mem",
    category: { zh: "系统与内存", en: "Systems & Memory" },
    title: { zh: "IEEE 754 FP32 交互式位翻转解码器（@bitfield）", en: "IEEE 754 FP32 Interactive Bit-Flip Decoder (@bitfield)" },
    description: { zh: "点击任意一位实时翻转 0/1，支持输入浮点数或一键切换 -0 / Subnormal / NaN", en: "Click any bit to flip 0/1 live, type floats, or jump to -0/Subnormal/NaN" },
    keywords: ["mem", "bitfield", "ieee754", "fp32", "float", "binary", "浮点数", "位域"],
    body: [
      "@bitfield",
      "title: IEEE 754 单精度浮点数（点击任意位翻转）",
      "preset: ieee754-fp32",
      "floatValue: 3.1415926",
    ].join("\n"),
  },
  {
    id: "mem-tcp-ipv4-header",
    language: "fv-mem",
    category: { zh: "系统与内存", en: "Systems & Memory" },
    title: { zh: "TCP / IPv4 RFC 32-bit 报文头（@bitfield）", en: "IPv4 / TCP RFC 32-bit Packet Header (@bitfield)" },
    description: { zh: "标准 32-bit 多行折行 RFC 报文格式，悬停查看每个字段的位区间与说明", en: "Standard 32-bit multi-row RFC header diagram with hover field inspection" },
    keywords: ["mem", "bitfield", "ipv4", "tcp", "rfc", "packet", "network", "报文头"],
    body: [
      "@bitfield",
      "title: IPv4 首部格式（RFC 791）",
      "style: ocean",
      "preset: ipv4",
    ].join("\n"),
  },
  {
    id: "mem-struct-alignment",
    language: "fv-mem",
    category: { zh: "系统与内存", en: "Systems & Memory" },
    title: { zh: "C/Rust Struct 字节对齐与重排省空间对比（@struct）", en: "C/Rust Struct Alignment & Optimal Reorder (@struct)" },
    description: { zh: "一键切换 x64 / x86、pack(1/4/8) 及并排最优重排对比，斜纹标出 Padding 浪费", en: "Toggle x64/x86, pack(n), and side-by-side optimal field reorder savings" },
    keywords: ["mem", "struct", "alignment", "padding", "c", "rust", "内存对齐", "结构体"],
    body: [
      "@struct",
      "struct Packet {",
      "  char tag;",
      "  int id;",
      "  short flags;",
      "  double score;",
      "}",
    ].join("\n"),
  },
  {
    id: "mem-stack-heap-pointers",
    language: "fv-mem",
    category: { zh: "系统与内存", en: "Systems & Memory" },
    title: { zh: "栈帧与堆区指针拓扑（@memory）", en: "Stack & Heap Pointer Topology (@memory)" },
    description: { zh: "可视化 Stack 栈帧寄存器（rbp/rsp）与跨区 Heap 指针贝塞尔连线", en: "Visualize stack frames (rbp/rsp) and curved pointers into heap allocations" },
    keywords: ["mem", "memory", "stack", "heap", "pointer", "栈", "堆", "指针"],
    body: [
      "@memory",
      "title: 栈帧变量与堆区链表节点",
      "style: fresh",
      "regions:",
      "  - id: stack",
      "    title: Stack Frame (main)",
      "    kind: stack",
      "    slots:",
      "      - { id: head, label: \"Node *head\", value: \"0x6000\", address: \"0x7ff8\", tag: rbp, ref: node0 }",
      "      - { id: len, label: \"int len\", value: \"2\", address: \"0x7ff0\", tag: rsp }",
      "  - id: heap",
      "    title: Heap (malloc)",
      "    kind: heap",
      "    slots:",
      "      - { id: node0, label: \"Node[0]\", value: \"val=10\", address: \"0x6000\", ref: node1 }",
      "      - { id: node1, label: \"Node[1]\", value: \"val=20\", address: \"0x6020\" }",
      "height: 300",
    ].join("\n"),
  },

  // ── Matrices & Linear Algebra (fv-matrix) ────────────────────────────────
  {
    id: "matrix-attention-heatmap",
    language: "fv-matrix",
    category: { zh: "矩阵与线性代数", en: "Matrices & Linear Algebra" },
    title: { zh: "Transformer Self-Attention 热力图", en: "Transformer Self-Attention Heatmap" },
    description: { zh: "带 Token 行列标签与自适应对比度色阶的注意力权重矩阵", en: "Attention weight matrix with token row/col labels and adaptive contrast" },
    keywords: ["matrix", "attention", "transformer", "heatmap", "llm", "热力图", "注意力"],
    body: [
      "title: Transformer Self-Attention 权重",
      "heatmap: true",
      "colormap: viridis",
      "rowLabels: [\"[CLS]\", \"The\", \"cat\", \"sat\"]",
      "colLabels: [\"[CLS]\", \"The\", \"cat\", \"sat\"]",
      "data:",
      "  - [0.55, 0.15, 0.20, 0.10]",
      "  - [0.10, 0.62, 0.22, 0.06]",
      "  - [0.08, 0.24, 0.56, 0.12]",
      "  - [0.12, 0.08, 0.34, 0.46]",
      "height: 320",
    ].join("\n"),
  },
  {
    id: "matrix-multiply-dot",
    language: "fv-matrix",
    category: { zh: "矩阵与线性代数", en: "Matrices & Linear Algebra" },
    title: { zh: "矩阵乘法 A × B = C 内积联动探针", en: "Matrix Multiplication A × B = C Explorer" },
    description: { zh: "自动计算乘积矩阵 C；悬停任意 C[i][j] 联动高亮 A 的第 i 行、B 的第 j 列并展开内积", en: "Auto-computes C; hover C[i][j] to highlight row i of A, col j of B & dot product" },
    keywords: ["matrix", "multiply", "dot product", "linear algebra", "矩阵乘法", "内积"],
    body: [
      "title: 矩阵乘法内积展开（悬停结果元素）",
      "style: fresh",
      "equation:",
      "  op: \"*\"",
      "  A:",
      "    - [1, 2, 0]",
      "    - [3, 4, -1]",
      "  B:",
      "    - [2, 1]",
      "    - [0, 3]",
      "    - [4, -2]",
      "height: 260",
    ].join("\n"),
  },
  {
    id: "matrix-transform2d-eigen",
    language: "fv-matrix",
    category: { zh: "矩阵与线性代数", en: "Matrices & Linear Algebra" },
    title: { zh: "2D 线性变换与特征向量舞台（@transform）", en: "2D Linear Transform & Eigenvector Stage (@transform)" },
    description: { zh: "交互播放网格形变 I → M、行列式面积平行四边形、单位圆与特征向量张成线", en: "Animate grid morph I → M with determinant area, unit ellipse & eigenvectors" },
    keywords: ["matrix", "transform", "eigen", "eigenvector", "determinant", "3b1b", "线性变换", "特征向量"],
    body: [
      "@transform",
      "title: 2D 线性变换与特征向量",
      "style: fresh",
      "matrix:",
      "  - [2, 1]",
      "  - [1, 2]",
      "vectors:",
      "  - { x: 1, y: 0.5, label: v }",
      "initialT: 1",
      "height: 360",
    ].join("\n"),
  },

  // ── Sandboxed HTML Micro-Component (fastviz-html) ────────────────────────
  {
    id: "sandbox-html-canvas",
    language: "fastviz-html",
    category: { zh: "HTML 沙箱", en: "HTML Sandbox" },
    title: { zh: "交互式 Canvas / HTML 谐波微组件", en: "Interactive Canvas / HTML Harmonic Micro-Component" },
    description: {
      zh: "默认离线隔离沙箱 + Canvas 波形 + 深浅主题自动联动模板（无需外部文件或网络）",
      en: "Offline-by-default sandboxed Canvas demo with automatic light/dark theme sync (no external files or network)",
    },
    keywords: ["html", "canvas", "sandbox", "interactive", "沙箱", "微组件"],
    body: [
      "<div style=\"font-family:var(--fv-font,sans-serif);color:var(--fv-text);padding:12px;\">",
      "  <div style=\"display:flex;align-items:center;gap:12px;margin-bottom:8px;font-size:13px;\">",
      "    <label>频率 k: <input id=\"freq\" type=\"range\" min=\"1\" max=\"8\" step=\"0.5\" value=\"3\"></label>",
      "    <span id=\"val\">3.0</span>",
      "  </div>",
      "  <canvas id=\"c\" style=\"width:100%;height:220px;display:block;border-radius:8px;border:1px solid var(--fv-grid);\"></canvas>",
      "</div>",
      "<script>",
      "  const canvas = document.getElementById('c');",
      "  const ctx = canvas.getContext('2d');",
      "  const freqEl = document.getElementById('freq');",
      "  const valEl = document.getElementById('val');",
      "  function draw() {",
      "    const k = Number(freqEl.value);",
      "    valEl.textContent = k.toFixed(1);",
      "    const dpr = window.devicePixelRatio || 1;",
      "    const w = canvas.width = Math.max(1, canvas.clientWidth) * dpr;",
      "    const h = canvas.height = Math.max(1, canvas.clientHeight) * dpr;",
      "    ctx.clearRect(0, 0, w, h);",
      "    const accent = getComputedStyle(document.documentElement).getPropertyValue('--fv-accent').trim() || '#0ea5e9';",
      "    ctx.strokeStyle = accent;",
      "    ctx.lineWidth = 2.5 * dpr;",
      "    ctx.beginPath();",
      "    for (let i = 0; i <= 240; i++) {",
      "      const t = i / 240;",
      "      const x = t * w;",
      "      const y = h * 0.5 - Math.sin(t * Math.PI * 2 * k) * Math.exp(-Math.abs(t - 0.5) * 2.4) * h * 0.4;",
      "      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);",
      "    }",
      "    ctx.stroke();",
      "  }",
      "  freqEl.addEventListener('input', draw);",
      "  window.fastviz?.onTheme(draw);",
      "  window.addEventListener('resize', draw);",
      "  draw();",
      "  window.fastviz?.setHeight(285);",
      "</script>",
    ].join("\n"),
  },
];

export function getSnippetCapabilities(snippet: FastVizTemplateSnippet): TemplateCapabilities | null {
  return getCapabilitiesForBlockLanguage(snippet.language);
}

export function validateGallerySnippets(
  snippets: readonly FastVizTemplateSnippet[] = FASTVIZ_TEMPLATE_GALLERY,
): string[] {
  const issues: string[] = [];
  const seenIds = new Set<string>();
  const fenceToTemplate = new Map<string, string>(
    TEMPLATE_BLOCK_ALIASES.map((entry) => [entry.language, entry.defaultTemplateId]),
  );

  for (const snippet of snippets) {
    if (seenIds.has(snippet.id)) {
      issues.push(`Duplicate gallery snippet id: ${snippet.id}`);
    }
    seenIds.add(snippet.id);

    const caps = getCapabilitiesForBlockLanguage(snippet.language);
    if (caps === null) {
      issues.push(`Unknown block language "${snippet.language}" in snippet "${snippet.id}"`);
      continue;
    }

    const expectedTemplate = fenceToTemplate.get(snippet.language);
    if (expectedTemplate !== undefined) {
      const firstLine = snippet.body.split(/\r?\n/).find((line) => {
        const trimmed = line.trim();
        return trimmed.length > 0 && !trimmed.startsWith("#") && !trimmed.startsWith("%%");
      })?.trim();
      const dirMatch = firstLine !== undefined ? /^@([a-zA-Z][a-zA-Z0-9_-]*)$/.exec(firstLine) : null;
      if (dirMatch?.[1] !== undefined) {
        const directive = dirMatch[1].toLowerCase();
        const mapped = TEMPLATE_DIRECTIVE_MAP[directive];
        if (mapped !== expectedTemplate) {
          issues.push(
            `Snippet "${snippet.id}" uses fence "${snippet.language}" (${expectedTemplate}) but directive "@${directive}" maps to "${mapped ?? "unknown"}"`,
          );
        }
      }
    }
  }
  return issues;
}

export function formatSnippetCodeBlock(snippet: FastVizTemplateSnippet): string {
  return `\`\`\`${snippet.language}\n${snippet.body}\n\`\`\``;
}

export function insertSnippetIntoEditor(editor: Editor, snippet: FastVizTemplateSnippet): void {
  const block = formatSnippetCodeBlock(snippet);
  const cursor = editor.getCursor();
  const currentLine = editor.getLine(cursor.line) ?? "";
  const prefix = currentLine.trim().length > 0 && cursor.ch > 0 ? "\n\n" : "";
  const insertion = `${prefix}${block}\n`;
  editor.replaceSelection(insertion);
}

export class InsertFastVizTemplateModal extends FuzzySuggestModal<FastVizTemplateSnippet> {
  private readonly locale: Locale;

  constructor(app: App, private readonly editor: Editor, locale?: Locale) {
    super(app);
    this.locale = locale ?? getActiveLocale();
    this.setPlaceholder(
      this.locale === "en"
        ? "Search FastViz templates (e.g. venn, rbtree, fsm, fp32, transform, riemann)..."
        : "搜索 FastViz 可视化模板（如 venn、红黑树、fsm、fp32、线性变换、黎曼和）…",
    );
  }

  override getItems(): FastVizTemplateSnippet[] {
    return [...FASTVIZ_TEMPLATE_GALLERY];
  }

  override getItemText(item: FastVizTemplateSnippet): string {
    return [
      item.category.zh,
      item.category.en,
      item.title.zh,
      item.title.en,
      item.description.zh,
      item.description.en,
      item.language,
      ...item.keywords,
    ].join(" ");
  }

  override renderSuggestion(match: FuzzyMatch<FastVizTemplateSnippet>, el: HTMLElement): void {
    const item = match.item;
    el.classList.add("fastviz-modal-item");

    const topRow = el.createDiv({ cls: "fastviz-modal-item-top" });
    topRow.createSpan({
      cls: "fastviz-modal-badge",
      text: item.category[this.locale],
    });
    topRow.createSpan({
      cls: "fastviz-modal-title",
      text: item.title[this.locale],
    });
    topRow.createSpan({
      cls: "fastviz-modal-lang",
      text: item.language,
    });

    el.createDiv({
      cls: "fastviz-modal-desc",
      text: item.description[this.locale],
    });
  }

  override onChooseItem(item: FastVizTemplateSnippet): void {
    insertSnippetIntoEditor(this.editor, item);
  }
}
