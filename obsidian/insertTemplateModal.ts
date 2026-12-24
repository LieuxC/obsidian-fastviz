import { FuzzySuggestModal, parseYaml as obsidianParseYaml, type App, type Editor, type FuzzyMatch } from "obsidian";
import {
  fastVizDocumentToYamlObject,
  packFastVizDocument,
  type FastVizDocument,
  type FastVizHeight,
} from "../src/core/config/document";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import {
  DIRECTIVE_TO_SUBTYPE_FIELD,
  getCapabilitiesForBlockLanguage,
  resolveFastVizTypeFromLanguage,
  TEMPLATE_BLOCK_ALIASES,
  TEMPLATE_DIRECTIVE_MAP,
  type FastVizDocumentType,
  type TemplateCapabilities,
} from "../src/core/config/templateCatalog";
import { FastVizError } from "../src/core/errors";
import { getActiveLocale, type Locale } from "../src/core/i18n";
import type { PlotStyle } from "../src/core/types";

export type TemplateGalleryLanguage =
  | "plot"
  | "plot3d"
  | "fv-venn"
  | "fv-tree"
  | "fv-ds"
  | "fv-mem"
  | "fv-matrix"
  | "fastviz"
  | "fastviz-html";

export interface LocalizedText {
  readonly zh: string;
  readonly en: string;
}

export type SnippetSpecValue =
  | Record<string, unknown>
  | {
    readonly zh: Record<string, unknown>;
    readonly en: Record<string, unknown>;
  };

export interface FastVizSnippetDocSpec {
  readonly title?: LocalizedText;
  readonly style?: PlotStyle;
  readonly height?: FastVizHeight;
  readonly tags?: readonly string[];
  readonly spec: SnippetSpecValue;
}

export interface FastVizTemplateSnippet {
  readonly id: string;
  readonly fastvizType: FastVizDocumentType;
  readonly defaultFileName: string;
  readonly language: TemplateGalleryLanguage;
  readonly category: LocalizedText;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly keywords: readonly string[];
  readonly body: LocalizedText;
  readonly fastvizDoc?: FastVizSnippetDocSpec;
}

function localizeBody(
  zh: string,
  replacements?: ReadonlyArray<readonly [string, string]>,
): LocalizedText {
  if (replacements === undefined || replacements.length === 0) return { zh, en: zh };
  let en = zh;
  for (const [from, to] of replacements) en = en.split(from).join(to);
  return { zh, en };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalizedSpec(
  spec: SnippetSpecValue,
): spec is { readonly zh: Record<string, unknown>; readonly en: Record<string, unknown> } {
  const keys = Object.keys(spec);
  return keys.length === 2
    && Object.hasOwn(spec, "zh")
    && Object.hasOwn(spec, "en")
    && isPlainRecord(spec.zh)
    && isPlainRecord(spec.en);
}

const CAT_2D: LocalizedText = { zh: "2D 数学", en: "2D Math" };
const CAT_3D: LocalizedText = { zh: "3D 曲面", en: "3D Surface" };
const CAT_VENN: LocalizedText = { zh: "维恩 / 欧拉图", en: "Venn & Euler" };
const CAT_TREE: LocalizedText = { zh: "树结构", en: "Trees" };
const CAT_DS: LocalizedText = { zh: "数据结构与自动机", en: "Data Structures & FSM" };
const CAT_MEM: LocalizedText = { zh: "系统与内存", en: "Systems & Memory" };
const CAT_MATRIX: LocalizedText = { zh: "矩阵与线性代数", en: "Matrices & Linear Algebra" };
const CAT_PIPE: LocalizedText = { zh: "流水线调度", en: "Pipeline Schedule" };
const CAT_HTML: LocalizedText = { zh: "HTML 沙箱", en: "HTML Sandbox" };

const SANDBOX_HTML_ZH = `<div style="font-family:var(--fv-font,sans-serif);color:var(--fv-text);padding:12px;">
  <div style="display:flex;align-items:center;gap:12px;margin-bottom:8px;font-size:13px;">
    <label>频率 k: <input id="freq" type="range" min="1" max="8" step="0.5" value="3"></label>
    <span id="val">3.0</span>
  </div>
  <canvas id="c" style="width:100%;height:220px;display:block;border-radius:8px;border:1px solid var(--fv-grid);"></canvas>
</div>
<script>
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const freqEl = document.getElementById('freq');
  const valEl = document.getElementById('val');
  function draw() {
    const k = Number(freqEl.value);
    valEl.textContent = k.toFixed(1);
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width = Math.max(1, canvas.clientWidth) * dpr;
    const h = canvas.height = Math.max(1, canvas.clientHeight) * dpr;
    ctx.clearRect(0, 0, w, h);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--fv-accent').trim() || '#0ea5e9';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath();
    for (let i = 0; i <= 240; i++) {
      const t = i / 240;
      const x = t * w;
      const y = h * 0.5 - Math.sin(t * Math.PI * 2 * k) * Math.exp(-Math.abs(t - 0.5) * 2.4) * h * 0.4;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  freqEl.addEventListener('input', draw);
  window.fastviz?.onTheme(draw);
  window.addEventListener('resize', draw);
  draw();
  window.fastviz?.setHeight(285);
</script>`;

const SANDBOX_HTML_EN = SANDBOX_HTML_ZH.replace("频率 k:", "Frequency k:");

const L1_FASTVIZ_DOC_OVERRIDES: Readonly<Record<string, FastVizSnippetDocSpec>> = {
  "plot-l1-functions": {
    title: { zh: "函数与分段曲线", en: "Functions & Piecewise Curves" },
    spec: { y: ["sin(x)", "0.5 * cos(2 * x)", "if(x, sin(x) / x, 1)"] },
  },
  "venn-3set-l1": {
    title: { zh: "技术栈交集", en: "Tech Stack Overlap" },
    spec: {
      sets: [
        { id: "Frontend", elements: ["TypeScript", "React", "CSS", "WebGL"] },
        { id: "Backend", elements: ["TypeScript", "Rust", "SQL", "Docker"] },
        { id: "Systems", elements: ["Rust", "C++", "Linux", "Docker", "WebGL"] },
      ],
    },
  },
  "tree-bst-traversal": {
    title: { zh: "二叉搜索树（BST）", en: "Binary Search Tree (BST)" },
    spec: { kind: "bst", nodes: [10, 5, 15, 3, 7, 12, 18] },
  },
  "tree-rbtree": {
    title: { zh: "红黑树", en: "Red-Black Tree" },
    spec: {
      kind: "rbtree",
      nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B", null, "6:R*", null, null, null, null, "22:R", "27:R"],
    },
  },
  "tree-heap-dual": {
    title: { zh: "二叉堆树与数组双视图", en: "Binary Heap Dual View" },
    spec: { kind: "heap", nodes: [50, 30, 40, 10, 20, 35, 25] },
  },
  "ds-fsm-simulator": {
    title: { zh: "有限状态机模拟器", en: "FSM Simulator" },
    spec: {
      type: "fsm",
      states: ["q0", "q1", "q2"],
      start: "q0",
      accept: ["q2"],
      transitions: [["q0", "q1", "a"], ["q1", "q1", "b"], ["q1", "q2", "a"]],
      input: "abba",
    },
  },
  "mem-struct-alignment": {
    title: { zh: "struct Packet 内存对齐", en: "struct Packet Alignment" },
    spec: {
      mode: "struct",
      struct: "struct Packet {\n  char tag;\n  int id;\n  short flags;\n  double score;\n}",
    },
  },
  "sandbox-html-canvas": {
    title: { zh: "交互式谐波微组件", en: "Interactive Harmonic Micro-Component" },
    height: "auto",
    spec: {
      zh: { html: SANDBOX_HTML_ZH, network: "none" },
      en: { html: SANDBOX_HTML_EN, network: "none" },
    },
  },
};

function makeSnippet(
  id: string,
  fastvizType: FastVizDocumentType,
  defaultFileName: string,
  language: TemplateGalleryLanguage,
  category: LocalizedText,
  titleZh: string,
  titleEn: string,
  descZh: string,
  descEn: string,
  keywordsCsv: string,
  bodyZh: string,
  enReplacements?: ReadonlyArray<readonly [string, string]>,
): FastVizTemplateSnippet {
  return {
    id,
    fastvizType,
    defaultFileName: defaultFileName.length > 0 ? defaultFileName : id,
    language,
    category,
    title: { zh: titleZh, en: titleEn },
    description: { zh: descZh, en: descEn },
    keywords: keywordsCsv.split(","),
    body: localizeBody(bodyZh, enReplacements),
  };
}

export const FASTVIZ_TEMPLATE_GALLERY: readonly FastVizTemplateSnippet[] = [
  makeSnippet(
    "plot-l1-functions", "plot", "plot-2d-functions", "plot", CAT_2D,
    "L1 简写函数与分段曲线", "L1 Shorthand & Piecewise Functions",
    "一行一个函数，支持 if / step 分段与自动渐近线断开", "One formula per line with if/step piecewise curves and asymptote splitting",
    "plot,2d,function,sin,piecewise,shorthand,函数",
    "sin(x)\n0.5 * cos(2 * x)\nif(x, sin(x) / x, 1)",
  ),
  makeSnippet(
    "plot-l2-implicit", "plot", "plot-2d-implicit", "plot", CAT_2D,
    "2D 隐式等值曲线（Marching Squares）", "2D Implicit Contours (Marching Squares)",
    "绘制 F(x, y) = c 隐式曲线，如双纽线、圆锥曲线与心形线", "Plot F(x, y) = c implicit curves like lemniscates, conics, and hearts",
    "plot,implicit,contour,marching squares,隐式,曲线",
    "title: 隐式曲线族（圆与双曲线）\nstyle: fresh\nx: [-4, 4]\nyRange: [-4, 4]\nimplicit:\n  - expr: x^2 + y^2 = r^2\n    color: sky\n    label: 圆 x^2 + y^2 = r^2\n  - expr: x^2 - y^2 = 2\n    color: rose\n    dashed: true\n    label: 双曲线 x^2 - y^2 = 2\nparams:\n  r: [1, 3.5, 2.2]\nheight: 340",
    [["隐式曲线族（圆与双曲线）", "Implicit Curves (Circle & Hyperbola)"], ["label: 圆 ", "label: Circle "], ["label: 双曲线 ", "label: Hyperbola "]],
  ),
  makeSnippet(
    "plot-polar-grid", "plot", "plot-polar-rose", "plot", CAT_2D,
    "极坐标玫瑰线与极网格", "Polar Rose Curve & Polar Grid",
    "启用极坐标网格（polarGrid）并实时调节花瓣参数 k", "Polar coordinates with radial gridlines and interactive petal parameter k",
    "plot,polar,polarGrid,cardioid,rose,极坐标",
    "title: 极坐标玫瑰线与心形线\nstyle: ocean\npolarGrid: true\nx: [-2.6, 2.6]\nyRange: [-2.6, 2.6]\npolar:\n  - r: 2 * cos(k * theta)\n    theta: [0, 2*pi]\n    color: sky\n    label: r = 2 cos(kθ)\n  - r: 1 + cos(theta)\n    theta: [0, 2*pi]\n    color: rose\n    dashed: true\n    label: 心形线 1 + cos(θ)\nparams:\n  k: { min: 1, max: 6, value: 3, step: 1 }\nheight: 360",
    [["极坐标玫瑰线与心形线", "Polar Rose & Cardioid"], ["心形线", "Cardioid"]],
  ),
  makeSnippet(
    "plot-riemann-integral", "plot", "plot-riemann-sum", "plot", CAT_2D,
    "定积分黎曼和交互演示", "Interactive Riemann Sum & Integral",
    "拖动滑块 N 观察矩形逼近定积分，实时显示 S_n 与误差", "Slide N to approximate a definite integral with live S_n and error readout",
    "plot,riemann,integral,calculus,积分,黎曼和",
    "title: 定积分黎曼和逼近 ∫ sin(x) dx\nstyle: fresh\nx: [-0.4, 3.6]\nyRange: [-0.25, 1.35]\ny:\n  - expr: sin(x)\n    color: sky\n    width: 2.5\n    label: sin(x)\nriemann:\n  expr: sin(x)\n  domain: [0, pi]\n  n: N\n  method: midpoint\nparams:\n  N: { min: 4, max: 64, value: 12, step: 1 }\nheight: 340",
    [["定积分黎曼和逼近 ∫ sin(x) dx", "Riemann Sum Approximation of ∫ sin(x) dx"]],
  ),
  makeSnippet(
    "plot-vector-field", "plot", "", "plot", CAT_2D,
    "2D 向量场与 RK4 相图流线", "2D Vector Field & RK4 Streamlines",
    "阻尼谐振子相平面，点击画布可投放自定义流线种子", "Damped oscillator phase portrait; click the canvas to drop custom streamlines",
    "plot,vectorField,ode,phase,streamlines,rk4,向量场,相图",
    "title: 阻尼谐振子相平面 (x' = y, y' = -x - c·y)\nstyle: sunset\nx: [-3, 3]\nyRange: [-3, 3]\nvectorField:\n  dx: y\n  dy: -x - c * y\n  density: 14\n  streamlines: true\n  seeds:\n    - [2.2, 0]\n    - [-2.2, 0]\n    - [0, 2.2]\nparams:\n  c: { min: 0, max: 1.5, value: 0.25, step: 0.05 }\nheight: 360",
    [["阻尼谐振子相平面", "Damped Oscillator Phase Portrait"]],
  ),
  makeSnippet(
    "plot3d-jelly-floor", "plot3d", "plot3d-jelly-surface", "plot3d", CAT_3D,
    "凝脂果冻 / 液态玻璃 3D 曲面与底面投影", "Translucent Jelly 3D Surface + Floor Projection",
    "物理双层折射质感搭配曲面等高线与底面投影", "Dual-layer physical finish with anti-aliased contours and floor projection",
    "plot3d,jelly,glass,surface,contours,floorProjection,3d",
    "title: 凝脂果冻高斯波包\nstyle: sunset\nfinish: jelly\ncontours: true\nfloorProjection: true\nz: 1.35 * exp(-0.35 * (x^2 + y^2)) + 0.32 * cos(1.6 * x) * cos(1.6 * y)\nx: [-2.6, 2.6]\ny: [-2.6, 2.6]\nheight: 400",
    [["凝脂果冻高斯波包", "Translucent Jelly Gaussian Wave Packet"]],
  ),
  makeSnippet(
    "plot3d-implicit-orbital", "plot3d", "plot3d-implicit-isosurface", "plot3d", CAT_3D,
    "3D 隐式等势面 / 轨道壳体", "3D Implicit Equipotential / Orbital Isosurface",
    "Marching Tetrahedra 提取 3D 隐式等值面，支持滑块实时调等势值", "Extract smooth 3D implicit isosurfaces with an interactive level slider",
    "plot3d,implicit,isosurface,orbital,physics,chemistry,隐式曲面",
    "title: 双点电荷等势面\nstyle: ocean\nfinish: editorial\ncontours: true\nx: [-3.2, 3.2]\ny: [-3.2, 3.2]\nzRange: [-3.2, 3.2]\nimplicit:\n  expr: 1 / sqrt((x - 1.1)^2 + y^2 + z^2 + 0.08) + 1 / sqrt((x + 1.1)^2 + y^2 + z^2 + 0.08) = V\n  resolution: 28\nparams:\n  V: [0.9, 2.2, 1.35]\nheight: 400",
    [["双点电荷等势面", "Dipole Equipotential Isosurface"]],
  ),
  makeSnippet(
    "venn-3set-l1", "venn", "venn-3set-overlap", "fv-venn", CAT_VENN,
    "三集合 L1 自动交集计算", "3-Set L1 Auto-Intersection",
    "直接列出元素数组，自动去重并计算 8 个互斥原子区域", "List elements per set; automatically computes all 8 disjoint regions",
    "venn,set,intersection,3-set,维恩图,集合",
    "Frontend: [TypeScript, React, CSS, WebGL]\nBackend: [TypeScript, Rust, SQL, Docker]\nSystems: [Rust, C++, Linux, Docker, WebGL]",
  ),
  makeSnippet(
    "venn-sql-join", "venn", "", "fv-venn", CAT_VENN,
    "SQL JOIN 交互式集合运算", "Interactive SQL JOIN Presets",
    "一键切换 INNER / LEFT / ANTI / FULL OUTER JOIN 并查看全集补集", "Click chips for INNER, LEFT, ANTI, and FULL OUTER JOIN with universe box",
    "venn,sql,join,database,boolean,交集,补集",
    "title: SQL JOIN 连接语义\nuniverse: { label: \"U (全库记录)\", size: 200 }\nsets:\n  - { id: A, label: \"Orders (A)\", size: 120 }\n  - { id: B, label: \"Customers (B)\", size: 90 }\nintersections:\n  \"A & B\": { size: 45, label: \"匹配行\" }\nhighlight: \"A & B\"\npresets: sql-join\nheight: 340",
    [["连接语义", "Semantics"], ["全库记录", "All Rows"], ["匹配行", "Matched"]],
  ),
  makeSnippet(
    "venn-4set-ellipse", "venn", "", "fv-venn", CAT_VENN,
    "四集合对称椭圆（全 16 区域）", "4-Ellipse Symmetric Venn (All 16 Regions)",
    "四倾斜椭圆精确覆盖 2⁴ = 16 个原子区，支持任意布尔表达式高亮", "Four tilted ellipses covering all 16 regions with custom boolean expressions",
    "venn,4-set,ellipse,boolean,四集合,椭圆",
    "title: 四集合全 16 区域维恩图\nstyle: ocean\nsets:\n  - { id: A, label: \"A (语法)\", size: 40 }\n  - { id: B, label: \"B (类型)\", size: 40 }\n  - { id: C, label: \"C (并发)\", size: 40 }\n  - { id: D, label: \"D (内存)\", size: 40 }\nhighlight: \"(A & B) | (C & D)\"\nheight: 380",
    [["四集合全 16 区域维恩图", "4-Set 16-Region Venn Diagram"], ["语法", "Syntax"], ["类型", "Types"], ["并发", "Concurrency"], ["内存", "Memory"]],
  ),
  makeSnippet(
    "venn-euler-proportional", "venn", "euler-proportional", "fv-venn", CAT_VENN,
    "三圆面积成比例欧拉图（@euler）", "3-Circle Area-Proportional Euler (@euler)",
    "按集合大小与两两交集数值优化圆半径与圆心距，呈现真实面积占比", "Optimizes circle radii and pairwise distances to match true set areas",
    "euler,venn,area,proportional,欧拉图,面积",
    "@euler\ntitle: 面积成比例欧拉图\nstyle: sunset\nsets:\n  - { id: AI, label: \"AI 研究\", size: 100 }\n  - { id: Math, label: \"应用数学\", size: 75 }\n  - { id: Sys, label: \"系统工程\", size: 55 }\nintersections:\n  \"AI & Math\": 32\n  \"AI & Sys\": 22\n  \"Math & Sys\": 12\n  \"AI & Math & Sys\": 6\nheight: 360",
    [["面积成比例欧拉图", "Area-Proportional Euler Diagram"], ["AI 研究", "AI Research"], ["应用数学", "Applied Math"], ["系统工程", "Systems Eng"]],
  ),
  makeSnippet(
    "tree-bst-traversal", "tree", "", "fv-tree", CAT_TREE,
    "二叉搜索树（BST）与四序自动遍历", "Binary Search Tree + 4-Order Auto-Traversal",
    "LeetCode 层序数组简写，自带前/中/后/层序步进播放器与子树折叠", "LeetCode array shorthand with built-in pre/in/post/level-order step playback",
    "tree,bst,binary,traversal,leetcode,二叉树,遍历",
    "[10, 5, 15, 3, 7, 12, 18]",
  ),
  makeSnippet(
    "tree-rbtree", "tree", "", "fv-tree", CAT_TREE,
    "红黑树（@rbtree）", "Red-Black Tree (@rbtree)",
    "使用 :B / :R 标记黑红节点，* 高亮新插入节点，悬停显示根到叶路径", "Mark nodes with :B/:R and * highlight; hover any node for root-to-node path",
    "tree,rbtree,red-black,红黑树",
    "@rbtree\n[13:B, 8:R, 17:R, 1:B, 11:B, 15:B, 25:B, null, 6:R*, null, null, null, null, 22:R, 27:R]",
  ),
  makeSnippet(
    "tree-avl", "tree", "", "fv-tree", CAT_TREE,
    "AVL 平衡树与平衡因子（@avl）", "AVL Tree with Balance Factors (@avl)",
    "通过 (bf=...) 徽章直观标注每个节点的平衡因子", "Annotate balance factors via (bf=...) badges on each node",
    "tree,avl,balance,rotation,平衡树",
    "@avl\ntitle: AVL 树与平衡因子\nnodes: [\"30(bf=+1)\", \"20(bf=+1)\", \"40(bf=0)\", \"10(bf=0)\", \"25(bf=0)\", null, \"50(bf=0)\", \"5(bf=0)*\"]\nheight: 340",
    [["AVL 树与平衡因子", "AVL Tree & Balance Factors"]],
  ),
  makeSnippet(
    "tree-bplustree", "tree", "", "fv-tree", CAT_TREE,
    "B+ 树与叶子链表（@bplustree）", "B+Tree with Leaf Chain (@bplustree)",
    "多键胶囊节点、m+1 指针锚点以及数据库索引范围查询叶子链表", "Multi-key capsule nodes, m+1 pointer anchors, and horizontal leaf chain",
    "tree,bplustree,btree,database,index,b+树",
    "@bplustree\ntitle: 数据库 B+ 树索引\nstyle: ocean\nroot:\n  id: r\n  keys: [20, 40]\n  children:\n    - { id: l0, keys: [5, 12, 18] }\n    - { id: l1, keys: [20, 28, 35] }\n    - { id: l2, keys: [40, 55, 70] }\nheight: 320",
    [["数据库 B+ 树索引", "Database B+Tree Index"]],
  ),
  makeSnippet(
    "tree-heap-dual", "tree", "tree-binary-heap", "fv-tree", CAT_TREE,
    "二叉堆树+数组双视图（@heap）", "Binary Heap Dual Tree + Array View (@heap)",
    "悬停树节点或数组格同步高亮父节点 ⌊(i-1)/2⌋ 与左右子 2i+1 / 2i+2", "Hover tree nodes or array cells to cross-highlight parent & children indices",
    "tree,heap,priority queue,array,堆,优先队列",
    "@heap\n[50, 30, 40, 10, 20, 35, 25]",
  ),
  makeSnippet(
    "tree-segment", "tree", "tree-segment-lazy", "fv-tree", CAT_TREE,
    "线段树与区间惰性标记（@segment）", "Segment Tree with Range & Lazy Tags (@segment)",
    "展示区间和节点 [L, R] 与红色 lazy 延迟更新徽章", "Displays interval ranges [L, R], sums, and lazy propagation badges",
    "tree,segment,range query,lazy,线段树",
    "@segment\ntitle: 区间和线段树（含 Lazy 标记）\nroot:\n  id: s0\n  label: \"26\"\n  range: [0, 3]\n  lazy: \"+2\"\n  children:\n    - id: s1\n      label: \"11\"\n      range: [0, 1]\n      children:\n        - { id: s3, label: \"4\", range: [0, 0] }\n        - { id: s4, label: \"7\", range: [1, 1] }\n    - id: s2\n      label: \"15\"\n      range: [2, 3]\n      children:\n        - { id: s5, label: \"6\", range: [2, 2] }\n        - { id: s6, label: \"9\", range: [3, 3] }\nheight: 340",
    [["区间和线段树（含 Lazy 标记）", "Range-Sum Segment Tree (with Lazy Tags)"]],
  ),
  makeSnippet(
    "ds-array-sliding-window", "ds", "ds-sliding-window", "fv-ds", CAT_DS,
    "数组滑动窗口与双指针步进", "Array Sliding Window & Two Pointers",
    "带 L / R 指针、高亮窗口框与分步算法播放控件", "Sliding window frame, L/R pointers, and step-by-step playback controls",
    "ds,array,sliding window,two pointers,steps,数组,滑动窗口",
    "type: array\ntitle: 固定长度滑动窗口（k = 3）\nvalues: [4, 2, 1, 7, 8, 1, 2]\npointers: { L: 0, R: 2 }\nwindow: [0, 2]\nsteps:\n  - title: 初始窗口 [0..2]\n    caption: 当前窗口和 = 4 + 2 + 1 = 7\n    pointers: { L: 0, R: 2 }\n    window: [0, 2]\n    highlight: [0, 1, 2]\n  - title: 右移至 [1..3]\n    caption: 减去 a[0]=4，加上 a[3]=7，窗口和 = 10\n    pointers: { L: 1, R: 3 }\n    window: [1, 3]\n    highlight: [3]\n  - title: 右移至 [2..4]\n    caption: 窗口和达到最大值 1 + 7 + 8 = 16\n    pointers: { L: 2, R: 4 }\n    window: [2, 4]\n    highlight: [2, 3, 4]\nheight: 240",
    [
      ["固定长度滑动窗口（k = 3）", "Fixed-Size Sliding Window (k = 3)"],
      ["初始窗口", "Initial window"],
      ["当前窗口和", "Window sum"],
      ["右移至", "Shift to"],
      ["减去 a[0]=4，加上 a[3]=7，窗口和", "Remove a[0]=4, add a[3]=7 -> sum"],
      ["窗口和达到最大值", "Maximum window sum"],
    ],
  ),
  makeSnippet(
    "ds-linked-list-cycle", "ds", "", "fv-ds", CAT_DS,
    "环形链表与快慢指针（Floyd 判圈）", "Circular Linked List (Floyd Cycle Detection)",
    "带底部回环贝塞尔弧线与 head / slow / fast 指针标注", "Linked list with bottom cycle Bezier arc and head/slow/fast pointers",
    "ds,linked-list,list,cycle,floyd,链表",
    "type: linked-list\ntitle: Floyd 快慢指针检测链表环\nvalues: [10, 20, 30, 40, 50]\ncycleTo: 2\npointers: { head: 0, slow: 2, fast: 4 }\nheight: 240",
    [["Floyd 快慢指针检测链表环", "Floyd Cycle Detection (Slow & Fast Pointers)"]],
  ),
  makeSnippet(
    "ds-hash-chaining", "ds", "", "fv-ds", CAT_DS,
    "拉链法哈希表（Chaining Hash Table）", "Separate Chaining Hash Table",
    "直观展示哈希桶数组、冲突拉链与负载因子 α 读数", "Visualizes hash buckets, collision chains, and live load factor α",
    "ds,hash,hash-table,chaining,buckets,哈希表",
    "type: hash-table\ntitle: 拉链法哈希表（mod 5）\nmode: chaining\nsize: 5\nbuckets:\n  0: [\"k0:10\", \"k5:55\"]\n  1: [\"k1:21\"]\n  3: [\"k3:33\", \"k8:88\", \"k13:13\"]\n  4: [\"k4:42\"]\nheight: 300",
    [["拉链法哈希表（mod 5）", "Separate Chaining Hash Table (mod 5)"]],
  ),
  makeSnippet(
    "ds-weighted-graph", "ds", "", "fv-ds", CAT_DS,
    "带权有向图与最短路步进", "Weighted Directed Graph & Shortest Path Steps",
    "确定性 Sugiyama 分层布局，演示边松弛与访问序列", "Deterministic Sugiyama layout stepping through edge relaxations",
    "ds,graph,dag,dijkstra,weighted,图,最短路",
    "type: graph\ntitle: 有向带权图最短路松弛\nstyle: ocean\nnodes: [S, A, B, C, T]\nedges:\n  - [S, A, \"2\"]\n  - [S, B, \"5\"]\n  - [A, B, \"1\"]\n  - [A, C, \"4\"]\n  - [B, C, \"2\"]\n  - [C, T, \"3\"]\nsteps:\n  - title: 从源点 S 出发\n    highlight: [S]\n  - title: 松弛 S → A (2) 与 A → B (3)\n    visited: [S, A]\n    highlight: [B]\n    edges: [[S, A], [A, B]]\n  - title: 沿最短路径抵达 T (总权 8)\n    visited: [S, A, B, C]\n    highlight: [T]\n    edges: [[S, A], [A, B], [B, C], [C, T]]\nheight: 300",
    [
      ["有向带权图最短路松弛", "Shortest-Path Relaxation on Weighted DAG"],
      ["从源点 S 出发", "Start at source S"],
      ["松弛 S → A (2) 与 A → B (3)", "Relax S → A (2) and A → B (3)"],
      ["沿最短路径抵达 T (总权 8)", "Reach target T (total weight 8)"],
    ],
  ),
  makeSnippet(
    "ds-fsm-simulator", "ds", "", "fv-ds", CAT_DS,
    "DFA / ε-NFA 有限状态机字符串模拟器（@fsm）", "Interactive DFA / ε-NFA Simulator (@fsm)",
    "内置实时测试串输入框、纸带进度、双圈接受态与 ACCEPTED/REJECTED 判定", "Live test-string input, tape highlights, double-ring accept states & verdict",
    "ds,fsm,dfa,nfa,automata,regex,自动机,状态机",
    "@fsm\n-> q0\n((q2))\nq0 -> q1: a\nq1 -> q1: b\nq1 -> q2: a\ninput: \"abba\"",
  ),
  makeSnippet(
    "mem-ieee754-fp32", "mem", "", "fv-mem", CAT_MEM,
    "IEEE 754 FP32 交互式位翻转解码器（@bitfield）", "IEEE 754 FP32 Interactive Bit-Flip Decoder (@bitfield)",
    "点击任意一位实时翻转 0/1，支持输入浮点数或一键切换 -0 / Subnormal / NaN", "Click any bit to flip 0/1 live, type floats, or jump to -0/Subnormal/NaN",
    "mem,bitfield,ieee754,fp32,float,binary,浮点数,位域",
    "@bitfield\ntitle: IEEE 754 单精度浮点数（点击任意位翻转）\npreset: ieee754-fp32\nfloatValue: 3.1415926",
    [["单精度浮点数（点击任意位翻转）", "FP32 (Click Any Bit to Flip)"]],
  ),
  makeSnippet(
    "mem-tcp-ipv4-header", "mem", "mem-ipv4-header", "fv-mem", CAT_MEM,
    "TCP / IPv4 RFC 32-bit 报文头（@bitfield）", "IPv4 / TCP RFC 32-bit Packet Header (@bitfield)",
    "标准 32-bit 多行折行 RFC 报文格式，悬停查看每个字段的位区间与说明", "Standard 32-bit multi-row RFC header diagram with hover field inspection",
    "mem,bitfield,ipv4,tcp,rfc,packet,network,报文头",
    "@bitfield\ntitle: IPv4 首部格式（RFC 791）\nstyle: ocean\npreset: ipv4",
    [["首部格式（RFC 791）", "Header Format (RFC 791)"]],
  ),
  makeSnippet(
    "mem-struct-alignment", "mem", "", "fv-mem", CAT_MEM,
    "C/Rust Struct 字节对齐与重排省空间对比（@struct）", "C/Rust Struct Alignment & Optimal Reorder (@struct)",
    "一键切换 x64 / x86、pack(1/4/8) 及并排最优重排对比，斜纹标出 Padding 浪费", "Toggle x64/x86, pack(n), and side-by-side optimal field reorder savings",
    "mem,struct,alignment,padding,c,rust,内存对齐,结构体",
    "@struct\nstruct Packet {\n  char tag;\n  int id;\n  short flags;\n  double score;\n}",
  ),
  makeSnippet(
    "mem-stack-heap-pointers", "mem", "", "fv-mem", CAT_MEM,
    "栈帧与堆区指针拓扑（@memory）", "Stack & Heap Pointer Topology (@memory)",
    "可视化 Stack 栈帧寄存器（rbp/rsp）与跨区 Heap 指针贝塞尔连线", "Visualize stack frames (rbp/rsp) and curved pointers into heap allocations",
    "mem,memory,stack,heap,pointer,栈,堆,指针",
    "@memory\ntitle: 栈帧变量与堆区链表节点\nstyle: fresh\nregions:\n  - id: stack\n    title: Stack Frame (main)\n    kind: stack\n    slots:\n      - { id: head, label: \"Node *head\", value: \"0x6000\", address: \"0x7ff8\", tag: rbp, ref: node0 }\n      - { id: len, label: \"int len\", value: \"2\", address: \"0x7ff0\", tag: rsp }\n  - id: heap\n    title: Heap (malloc)\n    kind: heap\n    slots:\n      - { id: node0, label: \"Node[0]\", value: \"val=10\", address: \"0x6000\", ref: node1 }\n      - { id: node1, label: \"Node[1]\", value: \"val=20\", address: \"0x6020\" }\nheight: 300",
    [["栈帧变量与堆区链表节点", "Stack Frame Variables & Heap List Nodes"]],
  ),
  makeSnippet(
    "matrix-attention-heatmap", "matrix", "", "fv-matrix", CAT_MATRIX,
    "Transformer Self-Attention 热力图", "Transformer Self-Attention Heatmap",
    "带 Token 行列标签与自适应对比度色阶的注意力权重矩阵", "Attention weight matrix with token row/col labels and adaptive contrast",
    "matrix,attention,transformer,heatmap,llm,热力图,注意力",
    "title: Transformer Self-Attention 权重\nheatmap: true\ncolormap: viridis\nrowLabels: [\"[CLS]\", \"The\", \"cat\", \"sat\"]\ncolLabels: [\"[CLS]\", \"The\", \"cat\", \"sat\"]\ndata:\n  - [0.55, 0.15, 0.20, 0.10]\n  - [0.10, 0.62, 0.22, 0.06]\n  - [0.08, 0.24, 0.56, 0.12]\n  - [0.12, 0.08, 0.34, 0.46]\nheight: 320",
    [["权重", "Weights"]],
  ),
  makeSnippet(
    "matrix-multiply-dot", "matrix", "", "fv-matrix", CAT_MATRIX,
    "矩阵乘法 A × B = C 内积联动探针", "Matrix Multiplication A × B = C Explorer",
    "自动计算乘积矩阵 C；悬停任意 C[i][j] 联动高亮 A 的第 i 行、B 的第 j 列并展开内积", "Auto-computes C; hover C[i][j] to highlight row i of A, col j of B & dot product",
    "matrix,multiply,dot product,linear algebra,矩阵乘法,内积",
    "title: 矩阵乘法内积展开（悬停结果元素）\nstyle: fresh\nequation:\n  op: \"*\"\n  A:\n    - [1, 2, 0]\n    - [3, 4, -1]\n  B:\n    - [2, 1]\n    - [0, 3]\n    - [4, -2]\nheight: 260",
    [["矩阵乘法内积展开（悬停结果元素）", "Matrix Multiplication Dot-Product Explorer"]],
  ),
  makeSnippet(
    "matrix-transform2d-eigen", "matrix", "matrix-transform-2d", "fv-matrix", CAT_MATRIX,
    "2D 线性变换与特征向量舞台（@transform）", "2D Linear Transform & Eigenvector Stage (@transform)",
    "交互播放网格形变 I → M、行列式面积平行四边形、单位圆与特征向量张成线", "Animate grid morph I → M with determinant area, unit ellipse & eigenvectors",
    "matrix,transform,eigen,eigenvector,determinant,3b1b,线性变换,特征向量",
    "@transform\ntitle: 2D 线性变换与特征向量\nstyle: fresh\nmatrix:\n  - [2, 1]\n  - [1, 2]\nvectors:\n  - { x: 1, y: 0.5, label: v }\ninitialT: 1\nheight: 360",
    [["线性变换与特征向量", "Linear Transform & Eigenvectors"]],
  ),
  makeSnippet(
    "pipeline-1f1b-schedule", "pipeline", "", "fastviz", CAT_PIPE,
    "流水线并行调度时间轴（@pipeline）", "Pipeline Parallel Schedule Timeline (@pipeline)",
    "读取外部 .json 调度文件，交互检视多阶段设备拓扑、依赖连线与冲突诊断", "Load an external .json schedule to inspect device topology, dependencies, and conflicts",
    "pipeline,schedule,1f1b,parallel,json,timeline,流水线,调度",
    "@pipeline\ndata: FastViz/pipeline-1f1b.json\nheight: 520",
  ),
  makeSnippet(
    "sandbox-html-canvas", "html", "sandbox-harmonic-canvas", "fastviz-html", CAT_HTML,
    "交互式 Canvas / HTML 谐波微组件", "Interactive Canvas / HTML Harmonic Micro-Component",
    "默认离线隔离沙箱 + Canvas 波形 + 深浅主题自动联动模板（无需外部文件或网络）", "Offline-by-default sandboxed Canvas demo with automatic light/dark theme sync (no external files or network)",
    "html,canvas,sandbox,interactive,沙箱,微组件",
    SANDBOX_HTML_ZH,
    [["频率 k:", "Frequency k:"]],
  ),
];

export function resolveSnippetBody(
  snippet: FastVizTemplateSnippet,
  locale: Locale = getActiveLocale(),
): string {
  return snippet.body[locale];
}

function stripLeadingDirective(source: string): { directive: string | null; yamlBody: string } {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const firstIdx = lines.findIndex((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && !trimmed.startsWith("#") && !trimmed.startsWith("%%");
  });
  if (firstIdx === -1) return { directive: null, yamlBody: source };
  const match = /^@([a-zA-Z][a-zA-Z0-9_-]*)$/.exec((lines[firstIdx] ?? "").trim());
  if (match?.[1] === undefined) return { directive: null, yamlBody: source };
  return { directive: match[1].toLowerCase(), yamlBody: lines.slice(firstIdx + 1).join("\n") };
}

export function buildSnippetFastVizDocument(
  snippet: FastVizTemplateSnippet,
  locale: Locale = getActiveLocale(),
  parseYaml: YamlParser = obsidianParseYaml,
): FastVizDocument {
  const docSpec = snippet.fastvizDoc ?? (Object.hasOwn(L1_FASTVIZ_DOC_OVERRIDES, snippet.id) ? L1_FASTVIZ_DOC_OVERRIDES[snippet.id] : undefined);
  if (docSpec !== undefined) {
    const rawSpec = isLocalizedSpec(docSpec.spec) ? docSpec.spec[locale] : docSpec.spec;
    return packFastVizDocument({
      type: snippet.fastvizType,
      title: docSpec.title?.[locale],
      style: docSpec.style,
      height: docSpec.height,
      tags: docSpec.tags,
      spec: rawSpec,
    });
  }

  const { directive, yamlBody } = stripLeadingDirective(resolveSnippetBody(snippet, locale));
  const parsed: unknown = parseYaml(yamlBody);
  if (!isPlainRecord(parsed)) {
    throw new FastVizError("CONFIG_INVALID", `模板 “${snippet.id}” (${locale}) 的 YAML 无法解析为键值对象。`);
  }
  const specObj: Record<string, unknown> = { ...parsed };
  if (directive !== null) {
    const mapping = DIRECTIVE_TO_SUBTYPE_FIELD[directive];
    if (mapping !== undefined && !Object.hasOwn(specObj, mapping[0])) {
      specObj[mapping[0]] = mapping[1];
    }
  }
  return packFastVizDocument({ type: snippet.fastvizType, spec: specObj });
}

export function getSnippetCapabilities(snippet: FastVizTemplateSnippet): TemplateCapabilities | null {
  if (snippet.language === "fastviz" && snippet.fastvizType === "pipeline") {
    return {
      render: true,
      readFile: true,
      saveSource: false,
      copyPng: false,
      exportPng: false,
      printReady: true,
    };
  }
  return getCapabilitiesForBlockLanguage(snippet.language);
}

export function validateGallerySnippets(
  snippets: readonly FastVizTemplateSnippet[] = FASTVIZ_TEMPLATE_GALLERY,
  parseYaml?: YamlParser,
): string[] {
  const yamlParser = parseYaml ?? (typeof obsidianParseYaml === "function" ? obsidianParseYaml : undefined);
  const issues: string[] = [];
  const seenIds = new Set<string>();
  const seenFileNames = new Set<string>();
  const fenceToTemplate = new Map<string, string>(
    TEMPLATE_BLOCK_ALIASES.map((entry) => [entry.language, entry.defaultTemplateId]),
  );

  for (const snippet of snippets) {
    if (seenIds.has(snippet.id)) issues.push(`Duplicate gallery snippet id: ${snippet.id}`);
    seenIds.add(snippet.id);

    if (seenFileNames.has(snippet.defaultFileName)) {
      issues.push(`Duplicate gallery defaultFileName: ${snippet.defaultFileName}`);
    }
    seenFileNames.add(snippet.defaultFileName);

    const caps = getCapabilitiesForBlockLanguage(snippet.language);
    if (caps === null) {
      issues.push(`Unknown block language "${snippet.language}" in snippet "${snippet.id}"`);
      continue;
    }

    for (const locale of ["zh", "en"] as const) {
      const text = snippet.body[locale];
      if (text.trim().length === 0) {
        issues.push(`Empty ${locale} body in snippet "${snippet.id}"`);
        continue;
      }

      const firstLine = text.split(/\r?\n/).find((line) => {
        const trimmed = line.trim();
        return trimmed.length > 0 && !trimmed.startsWith("#") && !trimmed.startsWith("%%");
      })?.trim();
      const dirMatch = firstLine !== undefined ? /^@([a-zA-Z][a-zA-Z0-9_-]*)$/.exec(firstLine) : null;

      const resolvedType = resolveFastVizTypeFromLanguage(snippet.language, dirMatch?.[1] ?? snippet.fastvizType);
      if (resolvedType !== snippet.fastvizType) {
        issues.push(
          `Snippet "${snippet.id}" (${locale}) fastvizType "${snippet.fastvizType}" mismatches language "${snippet.language}"`,
        );
      }

      const expectedTemplate = fenceToTemplate.get(snippet.language);
      if (expectedTemplate !== undefined && dirMatch?.[1] !== undefined) {
        const directive = dirMatch[1].toLowerCase();
        const mapped = TEMPLATE_DIRECTIVE_MAP[directive];
        if (mapped !== expectedTemplate) {
          issues.push(
            `Snippet "${snippet.id}" (${locale}) uses fence "${snippet.language}" (${expectedTemplate}) but directive "@${directive}" maps to "${mapped ?? "unknown"}"`,
          );
        }
      }

      if (snippet.fastvizDoc !== undefined || Object.hasOwn(L1_FASTVIZ_DOC_OVERRIDES, snippet.id) || yamlParser !== undefined) {
        try {
          const doc = buildSnippetFastVizDocument(snippet, locale, yamlParser);
          fastVizDocumentToYamlObject(doc);
        } catch (error) {
          issues.push(
            `Snippet "${snippet.id}" (${locale}) invalid FastVizDocument: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
  }
  return issues;
}

export function formatSnippetCodeBlock(
  snippet: FastVizTemplateSnippet,
  locale: Locale = getActiveLocale(),
): string {
  return `\`\`\`${snippet.language}\n${resolveSnippetBody(snippet, locale)}\n\`\`\``;
}

export function insertSnippetIntoEditor(
  editor: Editor,
  snippet: FastVizTemplateSnippet,
  locale: Locale = getActiveLocale(),
): void {
  const block = formatSnippetCodeBlock(snippet, locale);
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
      item.fastvizType,
      ...item.keywords,
    ].join(" ");
  }

  override renderSuggestion(match: FuzzyMatch<FastVizTemplateSnippet>, el: HTMLElement): void {
    const item = match.item;
    el.classList.add("fastviz-modal-item");

    const topRow = el.createDiv({ cls: "fastviz-modal-item-top" });
    topRow.createSpan({ cls: "fastviz-modal-badge", text: item.category[this.locale] });
    topRow.createSpan({ cls: "fastviz-modal-title", text: item.title[this.locale] });
    topRow.createSpan({ cls: "fastviz-modal-lang", text: item.language });

    el.createDiv({ cls: "fastviz-modal-desc", text: item.description[this.locale] });
  }

  override onChooseItem(item: FastVizTemplateSnippet): void {
    insertSnippetIntoEditor(this.editor, item, this.locale);
  }
}
