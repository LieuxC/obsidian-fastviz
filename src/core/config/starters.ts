import type { Locale } from "../i18n";
import { packFastVizDocument, type FastVizDocument } from "./document";
import type { FastVizDocumentType } from "./templateCatalog";

export interface FastVizCategoryStarter {
  readonly type: FastVizDocumentType;
  readonly defaultFileName: string;
  readonly badge: string;
  readonly label: {
    readonly zh: string;
    readonly en: string;
  };
  readonly description: {
    readonly zh: string;
    readonly en: string;
  };
  createDocument(locale: Locale): FastVizDocument;
}

export interface HtmlCdnStarter {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly network: "none" | "cdn";
  readonly html: (locale: Locale) => string;
}

const STARTER_HTML_ZH = `<div style="font-family:var(--fv-font,sans-serif);color:var(--fv-text);padding:12px;">
  <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;font-size:13px;">
    <label>振幅: <input id="amp" type="range" min="0.2" max="1" step="0.05" value="0.7"></label>
    <span id="val">0.70</span>
  </div>
  <canvas id="c" style="width:100%;height:160px;display:block;border-radius:8px;border:1px solid var(--fv-grid);"></canvas>
</div>
<script>
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const ampEl = document.getElementById('amp');
  const valEl = document.getElementById('val');
  function draw() {
    const a = Number(ampEl.value);
    valEl.textContent = a.toFixed(2);
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width = Math.max(1, canvas.clientWidth) * dpr;
    const h = canvas.height = Math.max(1, canvas.clientHeight) * dpr;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--fv-accent').trim() || '#0ea5e9';
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const t = i / 160;
      const x = t * w;
      const y = h * 0.5 - Math.sin(t * Math.PI * 4) * a * h * 0.4;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ampEl.addEventListener('input', draw);
  window.fastviz?.onTheme(draw);
  window.addEventListener('resize', draw);
  draw();
  window.fastviz?.setHeight(230);
</script>`;

const STARTER_HTML_EN = STARTER_HTML_ZH.replace("振幅:", "Amplitude:");

export const HTML_CDN_STARTERS: readonly HtmlCdnStarter[] = Object.freeze([
  Object.freeze({
    id: "blank-canvas",
    label: Object.freeze({ zh: "空白 Canvas", en: "Blank Canvas" }),
    network: "none",
    html: (locale: Locale) => (locale === "zh" ? STARTER_HTML_ZH : STARTER_HTML_EN),
  }),
  Object.freeze({
    id: "plotly",
    label: Object.freeze({ zh: "Plotly 图表", en: "Plotly" }),
    network: "cdn",
    html: () => `<div id="plot" style="width:100%;height:300px;"></div>
<script src="https://cdn.plot.ly/plotly-2.35.2.min.js"></script>
<script>
  const xs = Array.from({ length: 80 }, (_, i) => i * 0.12);
  const render = () => {
    const fg = getComputedStyle(document.documentElement).getPropertyValue('--fv-text').trim() || '#334155';
    Plotly.newPlot('plot', [
      { x: xs, y: xs.map(Math.sin), name: 'sin(x)', line: { color: '#0ea5e9', width: 2.5 } },
      { x: xs, y: xs.map(Math.cos), name: 'cos(x)', line: { color: '#8b5cf6', width: 2.5 } },
    ], {
      margin: { t: 24, r: 20, b: 36, l: 40 },
      paper_bgcolor: 'transparent', plot_bgcolor: 'transparent', font: { color: fg },
    }, { responsive: true, displaylogo: false });
  };
  window.fastviz?.onTheme(render);
  render();
  window.fastviz?.setHeight(310);
</script>`,
  }),
  Object.freeze({
    id: "echarts",
    label: Object.freeze({ zh: "ECharts", en: "ECharts" }),
    network: "cdn",
    html: () => `<div id="chart" style="width:100%;height:280px;"></div>
<script src="https://cdn.jsdelivr.net/npm/echarts@5/dist/echarts.min.js"></script>
<script>
  const chart = echarts.init(document.getElementById('chart'));
  const render = () => chart.setOption({
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'category', data: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] },
    yAxis: { type: 'value' },
    series: [{ type: 'line', smooth: true, areaStyle: { opacity: 0.2 }, data: [12, 24, 18, 36, 28, 42, 34] }],
  });
  window.addEventListener('resize', () => chart.resize());
  window.fastviz?.onTheme(render);
  render();
  window.fastviz?.setHeight(290);
</script>`,
  }),
  Object.freeze({
    id: "three",
    label: Object.freeze({ zh: "Three.js 3D", en: "Three.js" }),
    network: "cdn",
    html: () => `<div id="stage" style="width:100%;height:280px;"></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script>
  const el = document.getElementById('stage');
  const w = Math.max(1, el.clientWidth), h = 280;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
  camera.position.z = 4.2;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(w, h);
  el.appendChild(renderer.domElement);
  const mesh = new THREE.Mesh(
    new THREE.TorusKnotGeometry(1, 0.32, 96, 16),
    new THREE.MeshNormalMaterial({ wireframe: false }),
  );
  scene.add(mesh);
  function tick() {
    mesh.rotation.x += 0.01;
    mesh.rotation.y += 0.013;
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  }
  tick();
  window.fastviz?.setHeight(290);
</script>`,
  }),
  Object.freeze({
    id: "d3",
    label: Object.freeze({ zh: "D3 SVG", en: "D3.js" }),
    network: "cdn",
    html: () => `<div id="viz" style="width:100%;height:260px;"></div>
<script src="https://d3js.org/d3.v7.min.js"></script>
<script>
  const data = [18, 42, 30, 56, 44, 68, 52];
  const el = document.getElementById('viz');
  const w = Math.max(240, el.clientWidth), h = 250, p = 24;
  const x = d3.scaleBand().domain(d3.range(data.length)).range([p, w - p]).padding(0.25);
  const y = d3.scaleLinear().domain([0, 75]).range([h - p, p]);
  const svg = d3.select(el).append('svg').attr('viewBox', [0, 0, w, h].join(' ')).attr('width', '100%').attr('height', h);
  svg.selectAll('rect').data(data).join('rect')
    .attr('x', (_, i) => x(i)).attr('y', d => y(d))
    .attr('width', x.bandwidth()).attr('height', d => h - p - y(d))
    .attr('rx', 6).attr('fill', '#38bdf8');
  window.fastviz?.setHeight(260);
</script>`,
  }),
  Object.freeze({
    id: "chartjs",
    label: Object.freeze({ zh: "Chart.js", en: "Chart.js" }),
    network: "cdn",
    html: () => `<div style="height:260px;"><canvas id="c"></canvas></div>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4/dist/chart.umd.min.js"></script>
<script>
  new Chart(document.getElementById('c'), {
    type: 'line',
    data: {
      labels: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'],
      datasets: [{ label: 'Metric', data: [14, 28, 22, 39, 35, 51], borderColor: '#6366f1', tension: 0.35, fill: false }],
    },
    options: { responsive: true, maintainAspectRatio: false },
  });
  window.fastviz?.setHeight(270);
</script>`,
  }),
]);

export function createInlinePipelineSpec(): Record<string, unknown> {
  return {
    topology: {
      stages: 4,
      devicesPerStage: 1,
      layout: "isometric",
      stageLabels: ["Stage 1", "Stage 2", "Stage 3", "Stage 4"],
    },
    schedule: {
      timeUnit: "step",
      kinds: {
        fwd: { label: "Forward", color: "#0ea5e9" },
        bwd: { label: "Backward", color: "#f97316" },
      },
      events: [
        { id: "f0_s1", stage: 1, batch: 0, kind: "fwd", start: 0, duration: 1, label: "F0" },
        { id: "f0_s2", stage: 2, batch: 0, kind: "fwd", start: 1, duration: 1, dependsOn: ["f0_s1"], label: "F0" },
        { id: "f1_s1", stage: 1, batch: 1, kind: "fwd", start: 1, duration: 1, label: "F1" },
        { id: "f0_s3", stage: 3, batch: 0, kind: "fwd", start: 2, duration: 1, dependsOn: ["f0_s2"], label: "F0" },
        { id: "f1_s2", stage: 2, batch: 1, kind: "fwd", start: 2, duration: 1, dependsOn: ["f1_s1"], label: "F1" },
        { id: "f0_s4", stage: 4, batch: 0, kind: "fwd", start: 3, duration: 1, dependsOn: ["f0_s3"], label: "F0" },
        { id: "f1_s3", stage: 3, batch: 1, kind: "fwd", start: 3, duration: 1, dependsOn: ["f1_s2"], label: "F1" },
        { id: "b0_s4", stage: 4, batch: 0, kind: "bwd", start: 4, duration: 1.5, dependsOn: ["f0_s4"], label: "B0" },
        { id: "f1_s4", stage: 4, batch: 1, kind: "fwd", start: 5.5, duration: 1, dependsOn: ["f1_s3"], label: "F1" },
        { id: "b0_s3", stage: 3, batch: 0, kind: "bwd", start: 5.5, duration: 1.5, dependsOn: ["b0_s4"], label: "B0" },
        { id: "b0_s2", stage: 2, batch: 0, kind: "bwd", start: 7, duration: 1.5, dependsOn: ["b0_s3"], label: "B0" },
        { id: "b1_s4", stage: 4, batch: 1, kind: "bwd", start: 7, duration: 1.5, dependsOn: ["f1_s4"], label: "B1" },
        { id: "b0_s1", stage: 1, batch: 0, kind: "bwd", start: 8.5, duration: 1.5, dependsOn: ["b0_s2"], label: "B0" },
        { id: "b1_s3", stage: 3, batch: 1, kind: "bwd", start: 8.5, duration: 1.5, dependsOn: ["b1_s4"], label: "B1" },
        { id: "b1_s2", stage: 2, batch: 1, kind: "bwd", start: 10, duration: 1.5, dependsOn: ["b1_s3"], label: "B1" },
        { id: "b1_s1", stage: 1, batch: 1, kind: "bwd", start: 11.5, duration: 1.5, dependsOn: ["b1_s2"], label: "B1" },
      ],
    },
  };
}

function extractLinearItems(prev: Record<string, unknown>): Array<string | number> {
  const candidate = prev.values ?? prev.items ?? prev.nodes;
  if (Array.isArray(candidate) && candidate.length > 0) {
    const out: Array<string | number> = [];
    for (const item of candidate) {
      if (typeof item === "number" && Number.isFinite(item)) out.push(item);
      else if (typeof item === "string" && item.trim().length > 0) out.push(item.trim());
    }
    if (out.length > 0) return out;
  }
  return [3, 7, 1, 9, 4, 6];
}

function keepPlotCommon(prev: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.hasOwn(prev, key) && prev[key] !== undefined) {
      out[key] = prev[key];
    }
  }
  return out;
}

export function switchSubtypeSpec(
  docType: FastVizDocumentType,
  subtype: string,
  prevSpec: Record<string, unknown>,
  locale: Locale,
  hintPath?: string,
): Record<string, unknown> {
  if (docType === "plot") {
    const kept = keepPlotCommon(prevSpec, ["params", "readout"]);
    switch (subtype) {
      case "polar":
        return {
          ...kept,
          polarGrid: true,
          x: [-2.6, 2.6],
          yRange: [-2.6, 2.6],
          polar: [{ r: "2 * cos(3 * theta)", theta: [0, "2*pi"] }],
        };
      case "implicit":
        return {
          ...kept,
          x: [-4, 4],
          yRange: [-4, 4],
          implicit: [{ expr: "x^2 + y^2 = 4" }],
        };
      case "parametric":
        return {
          ...kept,
          x: [-2.5, 2.5],
          yRange: [-2.5, 2.5],
          parametric: [{ x: "2 * cos(t)", y: "sin(2 * t)", t: [0, "2*pi"] }],
        };
      default:
        return {
          ...kept,
          x: prevSpec.x ?? [-6.28, 6.28],
          y: ["sin(x)", "0.5 * cos(2 * x)"],
        };
    }
  }

  if (docType === "plot3d") {
    const kept = keepPlotCommon(prevSpec, ["finish", "contours", "floorProjection", "wireframe", "resolution", "opacity", "params"]);
    switch (subtype) {
      case "implicit":
        return {
          ...kept,
          x: [-2.6, 2.6],
          y: [-2.6, 2.6],
          zRange: [-2.6, 2.6],
          implicit: { expr: "x^2 + y^2 + z^2 = 4", resolution: 26 },
        };
      case "parametric":
        return {
          ...kept,
          x: [-3, 3],
          y: [-3, 3],
          parametric: {
            x: "(2 + 0.7 * cos(v)) * cos(u)",
            y: "(2 + 0.7 * cos(v)) * sin(u)",
            z: "0.7 * sin(v)",
            u: [0, "2*pi"],
            v: [0, "2*pi"],
          },
        };
      default:
        return {
          ...kept,
          x: [-3.14, 3.14],
          y: [-3.14, 3.14],
          z: "sin(x) * cos(y)",
        };
    }
  }

  if (docType === "ds") {
    switch (subtype) {
      case "array":
        return { type: "array", values: extractLinearItems(prevSpec), pointers: { L: 0, R: Math.min(2, extractLinearItems(prevSpec).length - 1) } };
      case "list":
      case "linked-list":
        return { type: "linked-list", values: extractLinearItems(prevSpec), pointers: { head: 0 } };
      case "stack":
      case "queue":
      case "deque":
        return { type: subtype, items: extractLinearItems(prevSpec).map(String) };
      case "hash":
      case "hash-table":
        return {
          type: "hash-table",
          mode: "chaining",
          size: 5,
          buckets: { 0: ["k0:10", "k5:55"], 1: ["k1:21"], 3: ["k3:33"] },
        };
      case "graph":
        return {
          type: "graph",
          directed: true,
          nodes: ["S", "A", "B", "T"],
          edges: [["S", "A", "2"], ["S", "B", "5"], ["A", "B", "1"], ["A", "T", "4"], ["B", "T", "2"]],
        };
      case "fsm":
        return {
          type: "fsm",
          states: ["q0", "q1", "q2"],
          start: "q0",
          accept: ["q2"],
          transitions: [["q0", "q1", "a"], ["q1", "q1", "b"], ["q1", "q2", "a"]],
          input: "abba",
        };
      default:
        return { type: "array", values: extractLinearItems(prevSpec) };
    }
  }

  if (docType === "mem") {
    switch (subtype) {
      case "bitfield":
        return { mode: "bitfield", preset: "ieee754-fp32", floatValue: 3.1415926 };
      case "memory":
        return {
          mode: "memory",
          regions: [
            {
              id: "stack",
              title: "Stack Frame",
              kind: "stack",
              slots: [
                { id: "head", label: "Node *head", value: "0x6000", tag: "rbp", ref: "node0" },
                { id: "len", label: "int len", value: "2", tag: "rsp" },
              ],
            },
            {
              id: "heap",
              title: "Heap",
              kind: "heap",
              slots: [
                { id: "node0", label: "Node[0]", value: "val=10", ref: "node1" },
                { id: "node1", label: "Node[1]", value: "val=20" },
              ],
            },
          ],
        };
      default:
        return {
          mode: "struct",
          arch: "x64",
          pack: "auto",
          struct: "struct Item {\n  char tag;\n  int id;\n  double val;\n}",
        };
    }
  }

  if (docType === "matrix") {
    if (subtype === "transform") {
      return {
        mode: "transform",
        matrix: [[2, 1], [1, 2]],
        vectors: [{ x: 1, y: 0.5, label: "v" }],
        initialT: 1,
      };
    }
    return {
      mode: "matrix",
      heatmap: true,
      data: [
        [1, 0.5, 0.2],
        [0.5, 1, 0.6],
        [0.2, 0.6, 1],
      ],
    };
  }

  if (docType === "tree") {
    const traverse = typeof prevSpec.traverse === "string" && prevSpec.traverse.length > 0 ? { traverse: prevSpec.traverse } : {};
    switch (subtype) {
      case "avl":
        return { kind: "avl", nodes: ["30(bf=+1)", "20(bf=0)", "40(bf=0)", "10(bf=0)"], ...traverse };
      case "rbtree":
        return { kind: "rbtree", nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B"], ...traverse };
      case "heap":
        return { kind: "heap", nodes: [50, 30, 40, 10, 20, 35, 25], ...traverse };
      case "trie":
        return { kind: "trie", words: ["cat", "car", "cart", "dog", "dot"], ...traverse };
      case "segment":
        return {
          kind: "segment",
          root: {
            id: "s0",
            label: "26",
            range: [0, 3],
            children: [
              { id: "s1", label: "11", range: [0, 1], children: [{ id: "s3", label: "4", range: [0, 0] }, { id: "s4", label: "7", range: [1, 1] }] },
              { id: "s2", label: "15", range: [2, 3], children: [{ id: "s5", label: "6", range: [2, 2] }, { id: "s6", label: "9", range: [3, 3] }] },
            ],
          },
          ...traverse,
        };
      case "btree":
      case "bplustree":
        return {
          kind: subtype,
          root: {
            id: "r",
            keys: [20, 40],
            children: [
              { id: "l0", keys: [5, 12, 18] },
              { id: "l1", keys: [20, 28, 35] },
              { id: "l2", keys: [40, 55, 70] },
            ],
          },
          ...traverse,
        };
      default:
        return { kind: "bst", nodes: [8, 4, 12, 2, 6, 10, 14], ...traverse };
    }
  }

  if (docType === "pipeline") {
    if (subtype === "file") {
      return { data: hintPath && hintPath.trim().length > 0 ? hintPath.trim() : "FastViz/pipeline-1f1b.json" };
    }
    return createInlinePipelineSpec();
  }

  if (docType === "html") {
    const network = prevSpec.network === "cdn" ? "cdn" : "none";
    const uiFlag = prevSpec.ui === true ? { ui: true } : {};
    if (subtype === "file") {
      return {
        src: hintPath && hintPath.trim().length > 0 ? hintPath.trim() : "FastViz/demo.html",
        network,
        ...uiFlag,
      };
    }
    const existingHtml = typeof prevSpec.html === "string" && prevSpec.html.trim().length > 0
      ? prevSpec.html
      : (locale === "zh" ? STARTER_HTML_ZH : STARTER_HTML_EN);
    return {
      html: existingHtml,
      network,
      ...uiFlag,
    };
  }

  return { ...prevSpec };
}

export const FASTVIZ_CATEGORY_STARTERS: readonly FastVizCategoryStarter[] = Object.freeze([
  Object.freeze({
    type: "plot",
    defaultFileName: "plot-2d",
    badge: "2D",
    label: Object.freeze({ zh: "2D 数学", en: "2D Math" }),
    description: Object.freeze({ zh: "函数曲线、极坐标与参数方程", en: "Curves, polar & parametric plots" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "plot",
        title: locale === "zh" ? "2D 函数图" : "2D Function Plot",
        style: "fresh",
        height: 360,
        spec: {
          y: ["sin(x)", "0.5 * cos(2 * x)"],
          x: [-6.28, 6.28],
        },
      });
    },
  }),
  Object.freeze({
    type: "plot3d",
    defaultFileName: "plot-3d",
    badge: "3D",
    label: Object.freeze({ zh: "3D 曲面", en: "3D Surface" }),
    description: Object.freeze({ zh: "显式/参数/隐式曲面与投影", en: "Explicit, parametric & implicit surfaces" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "plot3d",
        title: locale === "zh" ? "3D 曲面图" : "3D Surface Plot",
        style: "ocean",
        height: 400,
        spec: {
          z: "sin(x) * cos(y)",
          x: [-3.14, 3.14],
          y: [-3.14, 3.14],
          finish: "standard",
          contours: true,
          floorProjection: true,
        },
      });
    },
  }),
  Object.freeze({
    type: "venn",
    defaultFileName: "venn-diagram",
    badge: "Venn",
    label: Object.freeze({ zh: "维恩/欧拉", en: "Venn & Euler" }),
    description: Object.freeze({ zh: "集合交并差与区域高亮", en: "Set intersections & region highlights" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "venn",
        title: locale === "zh" ? "集合关系图" : "Set Relationship",
        style: "fresh",
        height: 300,
        spec: {
          sets: [
            { id: "A", label: locale === "zh" ? "集合 A" : "Set A", elements: ["1", "2", "3"] },
            { id: "B", label: locale === "zh" ? "集合 B" : "Set B", elements: ["2", "3", "4"] },
          ],
        },
      });
    },
  }),
  Object.freeze({
    type: "tree",
    defaultFileName: "tree-diagram",
    badge: "Tree",
    label: Object.freeze({ zh: "树结构", en: "Trees" }),
    description: Object.freeze({ zh: "BST、AVL、红黑树与堆", en: "BST, AVL, RB-Tree & heaps" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "tree",
        title: locale === "zh" ? "二叉搜索树" : "Binary Search Tree",
        style: "fresh",
        height: 300,
        spec: {
          kind: "bst",
          nodes: [8, 4, 12, 2, 6, 10, 14],
        },
      });
    },
  }),
  Object.freeze({
    type: "ds",
    defaultFileName: "data-structure",
    badge: "DS",
    label: Object.freeze({ zh: "数据结构", en: "Data Struct" }),
    description: Object.freeze({ zh: "数组、链表、栈队列、图与 FSM", en: "Arrays, lists, stacks, graphs & FSM" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "ds",
        title: locale === "zh" ? "数组与指针" : "Array & Index",
        style: "fresh",
        height: 220,
        spec: {
          type: "array",
          values: [3, 7, 1, 9, 4, 6],
        },
      });
    },
  }),
  Object.freeze({
    type: "mem",
    defaultFileName: "memory-layout",
    badge: "Mem",
    label: Object.freeze({ zh: "系统/内存", en: "Memory" }),
    description: Object.freeze({ zh: "位域报文、结构体对齐与栈堆", en: "Bitfields, struct alignment & stack/heap" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "mem",
        title: locale === "zh" ? "结构体内存对齐" : "Struct Alignment",
        style: "ocean",
        height: 260,
        spec: {
          mode: "struct",
          arch: "x64",
          pack: "auto",
          struct: "struct Item {\n  char tag;\n  int id;\n  double val;\n}",
        },
      });
    },
  }),
  Object.freeze({
    type: "matrix",
    defaultFileName: "matrix",
    badge: "Mat",
    label: Object.freeze({ zh: "矩阵", en: "Matrix" }),
    description: Object.freeze({ zh: "热力图、矩阵乘法与线性变换", en: "Heatmaps, multiplication & transforms" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "matrix",
        title: locale === "zh" ? "矩阵示例" : "Matrix Example",
        style: "fresh",
        height: 260,
        spec: {
          mode: "matrix",
          heatmap: true,
          data: [
            [1, 0.5, 0.2],
            [0.5, 1, 0.6],
            [0.2, 0.6, 1],
          ],
        },
      });
    },
  }),
  Object.freeze({
    type: "pipeline",
    defaultFileName: "pipeline-schedule",
    badge: "Pipe",
    label: Object.freeze({ zh: "流水线", en: "Pipeline" }),
    description: Object.freeze({ zh: "内联调度时间轴或外部 JSON", en: "Inline schedule timeline or external JSON" }),
    createDocument(): FastVizDocument {
      return packFastVizDocument({
        type: "pipeline",
        height: 440,
        spec: createInlinePipelineSpec(),
      });
    },
  }),
  Object.freeze({
    type: "html",
    defaultFileName: "interactive-html",
    badge: "HTML",
    label: Object.freeze({ zh: "HTML 沙箱", en: "HTML" }),
    description: Object.freeze({ zh: "离线隔离 Canvas/JS 或 CDN 图表", en: "Offline Canvas/JS or CDN widget" }),
    createDocument(locale: Locale): FastVizDocument {
      return packFastVizDocument({
        type: "html",
        title: locale === "zh" ? "交互式 HTML 组件" : "Interactive HTML Widget",
        style: "fresh",
        height: 240,
        spec: {
          network: "none",
          html: locale === "zh" ? STARTER_HTML_ZH : STARTER_HTML_EN,
        },
      });
    },
  }),
]);

const STARTER_MAP = new Map<FastVizDocumentType, FastVizCategoryStarter>(
  FASTVIZ_CATEGORY_STARTERS.map((starter) => [starter.type, starter]),
);

export function getFastVizCategoryStarter(type: FastVizDocumentType): FastVizCategoryStarter {
  return STARTER_MAP.get(type) ?? FASTVIZ_CATEGORY_STARTERS[0];
}
