# FastViz for Obsidian：架构与实现规格

> 本文档同时是**架构说明**和**实现规格**。目标读者包括人类开发者和代码生成模型。
> 第 0 章说明如何使用本文档；第 20 章给出按顺序执行的任务清单，每个任务都有文件、步骤和验收标准。

---

## 0. 文档使用说明（给编码模型）

1. **按任务清单（第 20 章）顺序实现**，一次只做一个任务。每个任务开头列出了它依赖的章节，先读这些章节。
2. 本文中的 TypeScript 接口、文件路径、函数名是**约定**，不要改名。确需改动时，在 `docs/DECISIONS.md` 中记录原因。
3. 标注 **【必须】** 的条目不得省略；标注 **【禁止】** 的条目不得出现在代码中；标注 **【需验证】** 的条目在实现后要按说明手动测试并记录结果。
4. 每完成一个任务：运行 `npm run build`、`npm run test`、`npm run lint`，三者都通过才算完成。
5. 不要预先实现后续任务的功能，不要添加本文未提到的依赖库。
6. 遇到本文没有覆盖的情况：选择最简单、最保守（不执行代码、不访问网络、不写文件）的做法，并在 `docs/DECISIONS.md` 中记录。
7. 如果有可复用的优秀的、积极维护的开源项目，优先借助开源项目。

### 0.1 版本变化（v2.1 → v2.2）

| 变化 | 说明 |
|---|---|
| 实现级细节 | 新增目录结构、类型定义、算法、状态机、任务清单 |
| 表达式引擎定案 | 自写 Pratt 解析器 + 闭包编译，不引入 mathjs（体积与安全面更可控） |
| 单包结构 | 一个 npm 包，用目录边界 + lint 规则代替多包 monorepo |
| 计算位置 | P0 在主线程同步采样（有硬上限）；Worker 推迟到 P4，接口预留 |
| 静态表示与 PDF 导出 | 新增“三层静态图”：实时快照 → 磁盘快照 → **Canvas 2D 软件渲染兜底**；导出不再依赖异步流程 |
| 沙箱 HTML | 明确注入方式、CSP 两种网络模式、SDK（含 rAF 暂停、WebGL 快照补丁） |

---

## 1. 产品定位与非目标

FastViz 是 Obsidian 中的**交互式科学可视化与技术教学引擎**。

| 能力 | 代码块 | 阶段 |
|---|---|---|
| 2D 函数图 | ` ```plot ` | P1 |
| 3D 曲面图 | ` ```plot3d ` | P0 |
| 沙箱交互 HTML | ` ```fastviz-html ` | P0 |
| 模板（流水线调度等） | ` ```fastviz ` | P2 |

**非目标**：不复刻 Mathematica/Desmos/GeoGebra/Jupyter；不发明脚本语言；不在插件上下文执行笔记中的 JS；首版不支持移动端；首版不做 Wolfram 语法、视频导出、外部计算内核。

**最高原则**：Obsidian 整体流畅度 > 单图画质/帧率；安全默认值不可被普通配置关闭。

---

## 2. 总体架构

### 2.1 分层

```mermaid
flowchart TB
  subgraph OB[obsidian/  宿主适配层（唯一允许 import 'obsidian' 的目录）]
    P[processors.ts 代码块注册]
    IC[instanceCache.ts]
    SS[snapshotStore.ts]
    TW[themeWatcher.ts]
    SV[saveView.ts]
  end
  subgraph CORE[core/  纯逻辑（无 DOM、无 obsidian）]
    EX[expr/ 表达式]
    CF[config/ 配置解析]
    SA[sampling/ 采样]
    ST[state/ 状态]
    RT[runtime/ 调度·上下文池·资源·诊断]
  end
  subgraph RD[render/  渲染（可用 DOM，不可 import obsidian）]
    R3[three/ 3D]
    R2[svg/ 2D]
    SW[software/ Canvas2D 兜底]
    UI[ui/ 控件]
  end
  SB[sandbox/  沙箱 HTML]
  TP[templates/  模板]
  P --> CF --> EX
  P --> SA
  P --> RD
  P --> SB
  P --> TP
  RD --> RT
  SB --> RT
  TP --> RD
```

### 2.2 依赖规则【必须】

| 目录 | 可以 import | 不可以 import |
|---|---|---|
| `src/core/**` | `src/core/**` | `obsidian`、`three`、任何 DOM 全局（`document`、`window`）* |
| `src/render/**` | `src/core/**`、`three` | `obsidian` |
| `src/sandbox/**` | `src/core/**` | `obsidian`、`three` |
| `src/templates/**` | `src/core/**`、`src/render/**` | `obsidian` |
| `src/obsidian/**`、`src/main.ts` | 全部 | — |

\* `src/core/runtime/` 例外：可使用 `requestAnimationFrame`、`setTimeout`、`IntersectionObserver`，但需通过参数注入以便测试（见 §9）。

在 `.eslintrc.cjs` 中用 `no-restricted-imports` 强制以上规则。

### 2.3 平台约束（实现时必须遵守）

| 约束 | 对策 |
|---|---|
| 社区插件只分发 `main.js`/`manifest.json`/`styles.css` | 全部打包进 `main.js`；重模块用动态 `import()` 延迟求值（esbuild 会生成惰性初始化包装） |
| Chromium 活跃 WebGL 上下文约 16 个上限 | 上下文池，默认最多 4 个（§9.4） |
| Live Preview 频繁销毁/重建代码块 | 实例缓存（§10.4） |
| WebGL 画布在 PDF 导出中常为空白 | 三层静态图 + `@media print`（§11） |
| Obsidian 已内置 MathJax | 用 `renderMath`/`finishRenderMath`（P2 起需要公式时） |
| 代码块中的路径不是 Obsidian 链接 | 自维护引用索引（P3） |
| 首版不支持移动端 | `manifest.json` 中 `"isDesktopOnly": true` |

---

## 3. 目录结构

```text
fastviz/
  manifest.json
  package.json
  tsconfig.json
  esbuild.config.mjs
  vitest.config.ts
  .eslintrc.cjs
  styles.css
  docs/
    DECISIONS.md                 # 偏离本规格的决定与原因
    VERIFY.md                    # 【需验证】条目的测试记录
  src/
    main.ts                      # Plugin 入口：注册、设置、命令
    settings.ts                  # 设置定义 + 设置页
    core/
      types.ts                   # 公共类型（§5）
      errors.ts                  # FastVizError
      hash.ts                    # cyrb53 字符串哈希
      math.ts                    # clamp、lerp、percentile、niceTicks
      expr/
        tokens.ts                # Token 定义
        lexer.ts                 # 词法分析
        ast.ts                   # AST 节点类型
        parser.ts                # Pratt 解析器
        functions.ts             # 白名单函数与常量表
        validate.ts              # AST 校验（变量、深度、节点数）
        compile.ts               # AST → 闭包
        index.ts                 # compileExpression() 对外入口
      config/
        detect.ts                # 判断 L1 / L2
        plot3dConfig.ts          # 源码 → Plot3DSpec
        plot2dConfig.ts          # 源码 → Plot2DSpec
        serialize.ts             # Spec → YAML 对象（保存视图用）
      sampling/
        surface.ts               # 3D 网格采样
        curve2d.ts               # 2D 自适应采样
        autoRange.ts             # 分位数值域
        limits.ts                # 采样硬上限常量
      state/
        store.ts                 # 简单响应式 Store
        timeline.ts              # 时间轴状态机（P2）
      runtime/
        resourceBag.ts           # 资源登记与统一释放
        frameScheduler.ts        # 全局 rAF 合并
        visibility.ts            # 共享 IntersectionObserver
        contextPool.ts           # WebGL 上下文池
        diagnostics.ts           # 计数器
    render/
      theme.ts                   # ThemeInfo 读取与颜色
      colormap.ts                # viridis / coolwarm
      three/
        loadThree.ts             # 动态 import 入口
        surfaceGeometry.ts       # 采样数据 → BufferGeometry
        axes3d.ts                # 坐标框 + 刻度精灵
        plot3dView.ts            # 3D 视图（WebGL）
      software/
        surfacePainter.ts        # Canvas2D 画家算法兜底渲染
      svg/
        svgUtil.ts               # createSvgEl 等
        axes2d.ts
        plot2dView.ts
      ui/
        container.ts             # 外层容器结构
        paramControls.ts         # 滑块
        toolbar.ts               # 工具栏按钮
        errorCard.ts             # 错误卡片
    sandbox/
      csp.ts
      sdkSource.ts               # 注入 iframe 的 SDK（字符串）
      buildSrcdoc.ts
      sandboxView.ts
    templates/
      pipeline/                  # P2
        schema.ts
        validate.ts
        isoLayout.ts
        topologyView.ts
        timelineView.ts
        pipelineInstance.ts
    obsidian/
      processors.ts              # 注册所有代码块处理器
      plotChild.ts               # PlotChild（MarkdownRenderChild 子类）
      sandboxChild.ts
      templateChild.ts           # P2
      instanceCache.ts
      snapshotStore.ts
      themeWatcher.ts
      saveView.ts
      commands.ts
  tests/
    core/
      expr.test.ts
      config.test.ts
      sampling.test.ts
      store.test.ts
      contextPool.test.ts
      hash.test.ts
    sandbox/
      buildSrcdoc.test.ts
    templates/
      pipelineValidate.test.ts
  test-vault/
    FastViz 测试/
      01 基础3D.md
      02 多图长笔记.md
      03 错误输入.md
      04 沙箱HTML.md
      05 2D函数.md
      06 流水线.md
    visualizations/
      pipeline-demo.json
      attention-demo.html
```

---

## 4. 编码规范

### 4.1 【禁止】

- `eval`、`new Function`、`setTimeout(string)`。
- `innerHTML`、`outerHTML`、`insertAdjacentHTML`、`document.write`。唯一例外：沙箱 iframe 的 `srcdoc` 属性（§15）。
- 在插件上下文中执行来自笔记或文件的任何脚本。
- 访问网络（`fetch`、`XMLHttpRequest`、`WebSocket`）——插件本体任何时候都不联网。
- 未登记到 `ResourceBag` 的 `addEventListener`、`setInterval`、`setTimeout`、`requestAnimationFrame`、`Observer`。
- 自动修改用户笔记（只有用户点击“保存视图”时才写入，§14.4）。
- 全局可变单例散落在各文件中：全局服务只能在 `main.ts` 创建一次，通过参数传入。
- `any` 类型（测试文件除外）；需要时用 `unknown` 并收窄。

### 4.2 【必须】

- TypeScript `strict: true`。
- 所有用户可见文字使用中文，集中在相关模块顶部的常量对象中（便于以后翻译）。
- DOM 创建使用 `document.createElement` / `createElementNS` + `textContent`；在 `obsidian/` 目录中可使用 Obsidian 的 `el.createEl()`。
- 所有错误统一抛出 `FastVizError`（§5.1），在实例边界捕获并显示错误卡片，不向上冒泡导致整篇笔记渲染失败。
- 每个类如持有资源，必须有 `dispose()`，且 `dispose()` 可重复调用（幂等）。
- 数字参数在使用前做有限性检查：`Number.isFinite(v)`。

### 4.3 构建配置

`package.json` 依赖（版本使用实现时的最新稳定版，并提交 lock 文件）：

- dependencies：`three`
- devDependencies：`obsidian`、`typescript`、`esbuild`、`vitest`、`@types/three`、`eslint`、`@typescript-eslint/parser`、`@typescript-eslint/eslint-plugin`、`builtin-modules`

`package.json` scripts：

```json
{
  "dev": "node esbuild.config.mjs",
  "build": "tsc --noEmit && node esbuild.config.mjs production",
  "test": "vitest run",
  "lint": "eslint src --ext .ts"
}
```

`esbuild.config.mjs`（基于 Obsidian 官方 sample plugin）：

```js
import esbuild from "esbuild";
import builtins from "builtin-modules";

const prod = process.argv[2] === "production";

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian", "electron",
    "@codemirror/autocomplete", "@codemirror/collab", "@codemirror/commands",
    "@codemirror/language", "@codemirror/lint", "@codemirror/search",
    "@codemirror/state", "@codemirror/view",
    "@lezer/common", "@lezer/highlight", "@lezer/lr",
    ...builtins,
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
  metafile: true,
});

if (prod) {
  const result = await ctx.rebuild();
  const bytes = Object.values(result.metafile.outputs)[0].bytes;
  console.log(`main.js size: ${(bytes / 1024).toFixed(0)} KB`);
  if (bytes > 1.5 * 1024 * 1024) {
    console.error("main.js 超过 1.5MB 预算");
    process.exit(1);
  }
  await ctx.dispose();
} else {
  await ctx.watch();
}
```

`manifest.json`：

```json
{
  "id": "fastviz",
  "name": "FastViz",
  "version": "0.1.0",
  "minAppVersion": "1.4.0",
  "description": "Interactive scientific visualization and technical teaching in Obsidian.",
  "author": "",
  "isDesktopOnly": true
}
```

`.eslintrc.cjs` 中的 `no-restricted-imports` 用 `overrides` 按目录配置（§2.2），并添加：

```js
"no-restricted-syntax": ["error",
  { selector: "CallExpression[callee.name='eval']", message: "禁止 eval" },
  { selector: "NewExpression[callee.name='Function']", message: "禁止 new Function" },
  { selector: "AssignmentExpression[left.property.name='innerHTML']", message: "禁止 innerHTML" },
  { selector: "AssignmentExpression[left.property.name='outerHTML']", message: "禁止 outerHTML" },
  { selector: "CallExpression[callee.property.name='insertAdjacentHTML']", message: "禁止 insertAdjacentHTML" },
]
```

（`sandbox/sandboxView.ts` 中设置 `iframe.srcdoc` 不触发以上规则，属于允许的例外。）


---

## 5. 公共类型（`src/core/types.ts`）

```ts
export interface Range { min: number; max: number }

export interface ParamSpec {
  name: string;      // 合法标识符，不与变量、常量、函数重名
  min: number;
  max: number;
  value: number;     // 初始值，min <= value <= max
  step: number;      // 默认 (max - min) / 100
}

export type Colormap = "viridis" | "coolwarm";

export interface View3D {
  yaw: number;       // 度，绕 z 轴，默认 -45
  pitch: number;     // 度，仰角，范围 [-89, 89]，默认 30
  distance: number;  // 相对包围盒半径的倍数，默认 2.6，范围 [1.2, 10]
}

export type Surface3D =
  | { type: "explicit"; z: string }                                   // z = f(x, y)
  | { type: "parametric"; x: string; y: string; z: string; u: Range; v: Range };

export interface Plot3DSpec {
  kind: "plot3d";
  surfaces: Surface3D[];        // 1..4 个
  x: Range;                     // 默认 [-5, 5]；参数曲面时仅用于坐标框（可自动）
  y: Range;                     // 默认 [-5, 5]
  z: Range | null;              // null = 自动值域
  params: ParamSpec[];          // 0..6 个
  resolution: number;           // 每边网格数，默认 80，范围 [10, 200]
  colormap: Colormap;           // 默认 viridis
  wireframe: boolean;           // 默认 false
  view: View3D;
  height: number;               // 容器高度 px，默认 420，范围 [200, 1200]
  title: string | null;
}

export type Curve2D =
  | { type: "function"; y: string }                                  // y = f(x)
  | { type: "parametric"; x: string; y: string; t: Range };

export interface Plot2DSpec {
  kind: "plot";
  curves: Curve2D[];            // 1..8 条
  x: Range;                     // 默认 [-10, 10]
  y: Range | null;              // null = 自动
  params: ParamSpec[];
  height: number;               // 默认 320
  title: string | null;
}

export type PlotSpec = Plot3DSpec | Plot2DSpec;

export interface ThemeInfo {
  mode: "light" | "dark";
  textColor: string;            // CSS 颜色
  mutedColor: string;
  gridColor: string;
  accentColor: string;
  backgroundColor: string;
  fontFamily: string;
}

/** 3D 采样结果 */
export interface SurfaceData {
  nu: number;                   // u 方向顶点数 = resolution + 1
  nv: number;
  positions: Float32Array;      // 长度 nu*nv*3（x,y,z）
  valid: Uint8Array;            // 长度 nu*nv，1 = 有效顶点
  zRange: Range;                // 用于着色与坐标框
  bounds: { x: Range; y: Range; z: Range };
}

/** 2D 采样结果：x、y 交替；NaN 表示断开 */
export interface CurveData {
  points: Float64Array;
  yFinite: Range | null;        // 有限值的范围（自动值域用）
}
```

### 5.1 错误（`src/core/errors.ts`）

```ts
export type ErrorCode =
  | "EXPR_SYNTAX" | "EXPR_UNKNOWN_SYMBOL" | "EXPR_UNKNOWN_FUNCTION"
  | "EXPR_ARITY" | "EXPR_TOO_COMPLEX" | "EXPR_TOO_LONG"
  | "CONFIG_INVALID" | "CONFIG_UNKNOWN_KEY" | "CONFIG_LIMIT"
  | "FILE_NOT_FOUND" | "FILE_TOO_LARGE"
  | "DATA_INVALID" | "WEBGL_UNAVAILABLE" | "INTERNAL";

export class FastVizError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,             // 中文，面向用户
    public detail?: { line?: number; column?: number; hint?: string },
  ) { super(message); }
}
```

### 5.2 哈希（`src/core/hash.ts`）

使用 cyrb53（53 位，非加密，稳定），输出 14 位十六进制字符串：

```ts
export function hashString(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, "0");
}
```

源码哈希前先**规范化**：`source.replace(/\r\n/g, "\n").trim()`，并去掉每行行尾空白。

---

## 6. 表达式引擎（`src/core/expr/`）

### 6.1 语法

```text
expr     := 由 Pratt 解析器按下表优先级解析
primary  := number | identifier | identifier "(" args ")" | "(" expr ")"
args     := expr ("," expr)*
number   := digits ["." digits] [("e"|"E") ["+"|"-"] digits]
          | "." digits [指数部分]
identifier := [A-Za-z_][A-Za-z0-9_]*
```

| 运算 | 绑定力（左/右） | 结合性 | 说明 |
|---|---|---|---|
| `+` `-`（二元） | 10 / 11 | 左 | |
| `*` `/` 隐式乘法 | 20 / 21 | 左 | |
| 一元 `-` `+` | 前缀，右侧按绑定力 25 解析 | — | `-x^2` = `-(x^2)` |
| `^` | 31 / 30 | **右** | `2^3^2` = `2^(3^2)` = 512；`2^-x` 合法 |

**隐式乘法**（仅以下情况，其余相邻 token 均为语法错误）：

- 数字后紧跟标识符或 `(`：`2x`、`2pi`、`3(x+1)`、`2sin(x)`
- `)` 后紧跟 `(` 或标识符或数字：`(x+1)(x-1)`、`(x+1)y`
- **不支持**标识符后跟标识符：`x y`、`a sin(x)` 报错，提示“请使用 * 表示乘法”。

实现方式：在 Pratt 循环中，若当前 token 是 `NUMBER`/`IDENT`/`LPAREN`，且上一个“完成的操作数”以 `NUMBER` 或 `RPAREN` 结尾，则视为绑定力 20 的乘法。用一个 `lastTokenKind` 记录上一个消费的 token 类型来判断。

### 6.2 Token 与 AST

```ts
// tokens.ts
export type TokenKind = "NUMBER" | "IDENT" | "PLUS" | "MINUS" | "STAR" | "SLASH"
  | "CARET" | "LPAREN" | "RPAREN" | "COMMA" | "EOF";
export interface Token { kind: TokenKind; text: string; pos: number; value?: number }

// ast.ts
export type Node =
  | { type: "num"; value: number }
  | { type: "var"; name: string; pos: number }
  | { type: "unary"; op: "-" | "+"; arg: Node }
  | { type: "binary"; op: "+" | "-" | "*" | "/" | "^"; left: Node; right: Node }
  | { type: "call"; name: string; args: Node[]; pos: number };
```

词法错误（非法字符，如 `$`、`=`、`[`）抛 `EXPR_SYNTAX`，`detail.column` = 位置 + 1。

### 6.3 白名单（`functions.ts`）

```ts
export const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

export interface FnDef { arity: number | "variadic"; fn: (...a: number[]) => number }
export const FUNCTIONS: Record<string, FnDef> = {
  sin: { arity: 1, fn: Math.sin }, cos: { arity: 1, fn: Math.cos }, tan: { arity: 1, fn: Math.tan },
  asin: { arity: 1, fn: Math.asin }, acos: { arity: 1, fn: Math.acos }, atan: { arity: 1, fn: Math.atan },
  atan2: { arity: 2, fn: Math.atan2 },
  sinh: { arity: 1, fn: Math.sinh }, cosh: { arity: 1, fn: Math.cosh }, tanh: { arity: 1, fn: Math.tanh },
  exp: { arity: 1, fn: Math.exp },
  ln: { arity: 1, fn: Math.log }, log: { arity: 1, fn: Math.log },
  log10: { arity: 1, fn: Math.log10 }, log2: { arity: 1, fn: Math.log2 },
  sqrt: { arity: 1, fn: Math.sqrt }, cbrt: { arity: 1, fn: Math.cbrt },
  abs: { arity: 1, fn: Math.abs }, sign: { arity: 1, fn: Math.sign },
  floor: { arity: 1, fn: Math.floor }, ceil: { arity: 1, fn: Math.ceil }, round: { arity: 1, fn: Math.round },
  pow: { arity: 2, fn: Math.pow }, hypot: { arity: "variadic", fn: Math.hypot },
  min: { arity: "variadic", fn: Math.min }, max: { arity: "variadic", fn: Math.max },
  mod: { arity: 2, fn: (a, b) => ((a % b) + b) % b },
};
```

`log` 表示自然对数（与 `ln` 相同），在帮助文档中说明。

### 6.4 校验（`validate.ts`）

```ts
export interface ValidateOptions {
  variables: string[];          // 允许的变量，如 ["x","y","a"]
  maxNodes: number;             // 300
  maxDepth: number;             // 40
}
export function validate(ast: Node, opts: ValidateOptions): void;
```

规则：

1. 递归遍历，统计节点数与深度，超限抛 `EXPR_TOO_COMPLEX`。
2. `var` 节点：名字必须在 `opts.variables` 或 `CONSTANTS` 中，否则抛 `EXPR_UNKNOWN_SYMBOL`；若名字在 `FUNCTIONS` 中（如单写 `sin`），提示“函数需要括号，如 sin(x)”。
3. `call` 节点：名字必须在 `FUNCTIONS` 中，否则 `EXPR_UNKNOWN_FUNCTION`；参数个数必须匹配（variadic 至少 1 个），否则 `EXPR_ARITY`。
4. 源码长度在解析前检查：> 500 字符抛 `EXPR_TOO_LONG`。

### 6.5 编译（`compile.ts`）

把 AST 编译为闭包，变量通过**下标**读取，避免每次求值查对象：

```ts
export type Evaluator = (vars: Float64Array) => number;

export function compile(ast: Node, variables: string[]): Evaluator {
  const index = new Map(variables.map((v, i) => [v, i]));
  const build = (n: Node): Evaluator => {
    switch (n.type) {
      case "num": { const c = n.value; return () => c; }
      case "var": {
        if (index.has(n.name)) { const i = index.get(n.name)!; return (v) => v[i]; }
        const c = CONSTANTS[n.name]; return () => c;
      }
      case "unary": { const a = build(n.arg); return n.op === "-" ? (v) => -a(v) : a; }
      case "binary": {
        const l = build(n.left), r = build(n.right);
        switch (n.op) {
          case "+": return (v) => l(v) + r(v);
          case "-": return (v) => l(v) - r(v);
          case "*": return (v) => l(v) * r(v);
          case "/": return (v) => l(v) / r(v);
          case "^": return (v) => Math.pow(l(v), r(v));
          default: throw new FastVizError("INTERNAL", "未知运算符");
        }
      }
      case "call": {
        const def = FUNCTIONS[n.name]; const args = n.args.map(build); const f = def.fn;
        if (args.length === 1) { const a0 = args[0]; return (v) => f(a0(v)); }
        if (args.length === 2) { const a0 = args[0], a1 = args[1]; return (v) => f(a0(v), a1(v)); }
        return (v) => f(...args.map((a) => a(v)));
      }
    }
  };
  return build(ast);
}
```

**常量折叠**（可选优化，P1）：子树不含变量时在编译期求值成 `num`。

### 6.6 对外入口（`index.ts`）

```ts
export interface CompiledExpression {
  source: string;
  variables: string[];
  evaluate: Evaluator;
}
export function compileExpression(source: string, variables: string[]): CompiledExpression;
/** 仅含常量的表达式求值，用于范围值如 "-pi"、"2*pi" */
export function evaluateConstant(source: string): number;
```

`evaluateConstant` 使用空变量表；结果非有限数时抛 `CONFIG_INVALID`。

### 6.7 必须通过的单元测试（`tests/core/expr.test.ts`）

| 输入 | 变量 | 求值环境 | 期望 |
|---|---|---|---|
| `-x^2` | x | x=2 | -4 |
| `2^3^2` | — | — | 512 |
| `2^-1` | — | — | 0.5 |
| `2x` | x | x=3 | 6 |
| `2pi` | — | — | 2π |
| `(x+1)(x-1)` | x | x=3 | 8 |
| `3(x+1)` | x | x=1 | 6 |
| `sin(pi/2)` | — | — | 1（误差 1e-12） |
| `atan2(1, 1)` | — | — | π/4 |
| `max(1, 5, 3)` | — | — | 5 |
| `mod(-1, 3)` | — | — | 2 |
| `1e-3*1000` | — | — | 1 |
| `.5 + .5` | — | — | 1 |
| `x y` | x,y | — | 抛 EXPR_SYNTAX |
| `foo(x)` | x | — | 抛 EXPR_UNKNOWN_FUNCTION |
| `sin` | — | — | 抛 EXPR_UNKNOWN_SYMBOL，hint 含“括号” |
| `z + 1` | x,y | — | 抛 EXPR_UNKNOWN_SYMBOL |
| `a = 1` | a | — | 抛 EXPR_SYNTAX |
| `sin(1, 2)` | — | — | 抛 EXPR_ARITY |
| `(((...` 嵌套 50 层 | — | — | 抛 EXPR_TOO_COMPLEX |
| 长度 501 的源码 | — | — | 抛 EXPR_TOO_LONG |
| `constructor` / `__proto__` | — | — | 抛 EXPR_UNKNOWN_SYMBOL（查表必须用 `Object.hasOwn`） |

> 注意：查 `CONSTANTS`、`FUNCTIONS` 时【必须】用 `Object.hasOwn(table, name)`，避免 `toString`、`constructor` 等原型属性被当作合法名字。

---

## 7. 配置解析（`src/core/config/`）

### 7.1 L1 / L2 判别（`detect.ts`）

```ts
export type SourceForm = { form: "L1"; lines: string[] } | { form: "L2"; text: string };
export function detectForm(source: string): SourceForm;
```

规则：

1. 去掉空行和以 `#` 或 `%%` 开头的注释行。
2. 若**任一行**匹配 `/^\s*[A-Za-z_][A-Za-z0-9_]*\s*:/` → L2（YAML）。
3. 否则 → L1，每行一个表达式。

core 不能 import `obsidian`，所以 YAML 解析函数由调用方注入：

```ts
export type YamlParser = (text: string) => unknown;   // 宿主传入 obsidian 的 parseYaml
```

### 7.2 plot3d：L1

每行一个表达式，可带前缀 `z =`（去掉前缀后解析）。每行生成一个 `{type:"explicit", z}`。变量为 `x, y`。其他字段取默认值。最多 4 行，超过抛 `CONFIG_LIMIT`。

### 7.3 plot3d：L2 键表

| 键 | 类型 | 说明 |
|---|---|---|
| `z` | string 或 string[] | 显式曲面 |
| `parametric` | 对象或对象数组 | `{x, y, z, u: [a,b], v: [a,b]}`，变量为 `u, v` 与参数 |
| `x` | `[min, max]` | 元素可为数字或常量表达式字符串（如 `"-pi"`） |
| `y` | `[min, max]` | 同上 |
| `zRange` | `[min, max]` | 固定 z 值域；缺省为自动 |
| `params` | 对象 | `{ a: {min, max, value?, step?} }` 或简写 `{ a: [min, max, value] }` |
| `resolution` | number | 10–200 |
| `colormap` | `viridis` \| `coolwarm` | |
| `wireframe` | boolean | |
| `view` | `{yaw, pitch, distance}` | 任意子集 |
| `height` | number | 200–1200 |
| `title` | string | ≤ 100 字符 |

规则：

- 未知键 → 抛 `CONFIG_UNKNOWN_KEY`，信息中列出允许的键。
- `z` 与 `parametric` 至少有一个；合计 1–4 个曲面。
- 范围必须 `min < max` 且有限。
- 参数名必须是合法标识符，不能与 `x y u v t` 或常量、函数同名；最多 6 个；`value` 缺省为 `(min+max)/2`，越界则截断。
- 显式曲面表达式变量：`["x","y", ...参数名]`；参数曲面：`["u","v", ...参数名]`。
- 解析时**立即编译所有表达式**，任何错误都在这一步抛出（带“第几个曲面”的上下文）。

输出：

```ts
export interface CompiledPlot3D {
  spec: Plot3DSpec;
  surfaces: Array<
    | { type: "explicit"; z: CompiledExpression }
    | { type: "parametric"; x: CompiledExpression; y: CompiledExpression; z: CompiledExpression; u: Range; v: Range }
  >;
  paramNames: string[];
}
export function parsePlot3D(source: string, parseYaml: YamlParser): CompiledPlot3D;
```

### 7.4 plot：L1 与 L2

- L1：每行一个 `y = f(x)`（可省略 `y =`），变量 `x`。最多 8 行。
- L2 键：`y`（string 或 string[]）、`parametric`（`{x, y, t: [a,b]}` 或数组）、`x`、`yRange`、`params`、`height`、`title`。
- 输出 `CompiledPlot2D`，结构与 3D 类似。

### 7.5 序列化（`serialize.ts`，保存视图用）

```ts
export function plot3dToYamlObject(spec: Plot3DSpec, overrides: { view?: View3D; paramValues?: Record<string, number> }): Record<string, unknown>;
```

- 只输出与默认值不同的字段，保持代码块简短。
- 数字保留最多 4 位有效小数（`Number(v.toFixed(4))`）。
- 范围保留用户原始写法：解析时把原始字符串保存在 `spec` 的隐藏字段 `rawRanges?: Record<string, [string|number, string|number]>` 中，序列化时优先使用。

### 7.6 必须通过的测试（`tests/core/config.test.ts`）

- `sin(x)*cos(y)` → L1，1 个显式曲面，x/y 为默认范围。
- `z = x^2 + y^2` → 去掉前缀正常解析。
- 两行表达式 → 2 个曲面。
- L2：`x: [-pi, pi]` → x.min = -π。
- L2：`params: {a: [0, 2, 1]}` → ParamSpec value=1，step=0.02。
- L2：未知键 `colour: red` → CONFIG_UNKNOWN_KEY。
- L2：参数名 `x` → CONFIG_INVALID。
- L2：`resolution: 1000` → CONFIG_LIMIT。
- L2：`x: [3, 1]` → CONFIG_INVALID。
- 表达式中使用未声明的参数 `b` → EXPR_UNKNOWN_SYMBOL，信息包含“第 1 个曲面”。

---

## 8. 采样（`src/core/sampling/`）

### 8.1 硬上限（`limits.ts`）

```ts
export const LIMITS = {
  maxResolution3D: 200,        // 每边
  maxSurfaces: 4,
  maxEval3D: 4 * 201 * 201,    // 单次重算最多求值次数
  maxCurves: 8,
  initialSamples2D: 256,
  maxSamples2D: 8192,          // 每条曲线
  maxSubdivisionDepth: 6,
} as const;
```

### 8.2 显式曲面采样（`surface.ts`）

```ts
export function sampleExplicit(
  expr: CompiledExpression, x: Range, y: Range, resolution: number,
  paramValues: number[],        // 按 paramNames 顺序
): { nu: number; nv: number; positions: Float32Array; valid: Uint8Array };
```

算法：

1. `nu = nv = resolution + 1`；分配 `Float64Array vars`，长度 `2 + paramValues.length`，后面填参数值。
2. 双重循环 `i ∈ [0, nu)`、`j ∈ [0, nv)`：`vars[0] = x.min + (x.max - x.min) * i / resolution`，`vars[1]` 同理；`z = evaluate(vars)`。
3. 写入 `positions[k*3..k*3+2] = (x, y, z)`，`k = j * nu + i`；`valid[k] = Number.isFinite(z) ? 1 : 0`，无效时 z 写 0。
4. 不在此处做值域裁剪（在 §8.4 中做）。

参数曲面 `sampleParametric` 同理，循环 u、v，分别求 x、y、z；任一非有限则无效。

### 8.3 自动值域（`autoRange.ts`）

```ts
export function autoRange(values: ArrayLike<number>, valid: ArrayLike<number> | null, lowP = 0.01, highP = 0.99): Range;
```

1. 收集有效且有限的值；为控制开销，数量 > 20000 时等间隔抽样到 20000 个。
2. 排序后取 `lowP`、`highP` 分位数（线性插值）。
3. 若 `max - min < 1e-12`：返回 `[v - 1, v + 1]`。
4. 向两侧各扩 5%。
5. 若没有有效值：返回 `[-1, 1]`。

### 8.4 曲面后处理

```ts
export function finalizeSurfaces(raw: RawSurface[], zFixed: Range | null): SurfaceData[];
```

1. 合并所有曲面的有效 z，算一个**共享** zRange（`zFixed` 优先）。
2. **裁剪尖刺**：z 超出 `[zRange.min - 0.5*span, zRange.max + 0.5*span]` 的顶点标为无效（span = max - min）。这样奇点附近的三角形会被挖空，而不是拉出长刺。
3. 计算 bounds（参数曲面的 x、y 从数据中取有效值的 min/max）。

### 8.5 2D 自适应采样（`curve2d.ts`）

```ts
export function sampleFunction2D(expr: CompiledExpression, x: Range, paramValues: number[], yHint: Range | null): CurveData;
```

算法：

1. 均匀取 `N = 256` 个区间端点 `x_0..x_N`，求 `y_i`。
2. 估计可视 y 跨度 `S`：`yHint` 存在时用其跨度，否则对有限的 `y_i` 用 `autoRange(…, 0.02, 0.98)` 的跨度。
3. 对每个相邻区间 `[a, b]` 调用 `refine(a, ya, b, yb, depth=0)`：
   - 取中点 `m`，求 `ym`。
   - 若 `ya`、`yb`、`ym` 中有非有限值：
     - depth < 最大深度 → 递归两半（用于逼近定义域边界，如 `sqrt(x)` 在 0 处）；
     - 否则输出断点（NaN）。
   - **间断检测**：若 `|yb - ya| > 0.5 * S` 且 `ym` 不在 `[min(ya,yb) - 0.1S, max(ya,yb) + 0.1S]` 内 → 认为有跳跃：depth < 最大深度时递归两半；到达最大深度仍跳跃 → 在 a、b 之间输出断点。
   - **平滑度检测**：线性插值误差 `|ym - (ya+yb)/2| > 0.002 * S` 且 depth < 最大深度 → 递归两半。
   - 否则输出 `(a, ya)`（`b` 由下一个区间输出；最后一个区间额外输出终点）。
4. 输出点数超过 `maxSamples2D` 时停止细分，余下区间直接输出端点。
5. 连续多个 NaN 合并为一个。

参数曲线 `sampleParametric2D`：均匀取 `t` 的 1024 个点，相邻点距离 > 0.5 × 视图对角线时插入断点。

### 8.6 必须通过的测试（`tests/core/sampling.test.ts`）

- `sin(x)*cos(y)`，分辨率 10：`positions.length === 11*11*3`，全部有效。
- `1/(x^2+y^2)` 在 [-1,1]²，分辨率 20：中心附近顶点被标为无效（尖刺裁剪），其余有效。
- `sqrt(x)` 2D，x ∈ [-1, 1]：所有有限点满足 x ≥ -1e-3，且至少有一个点 x < 0.01（逼近定义域边界）。
- `tan(x)`，x ∈ [-π, π]：输出中在 x ≈ ±π/2 附近存在 NaN 断点（两个断点各自距 ±π/2 小于 0.05）。
- `1/x`，x ∈ [-1, 1]：在 x=0 附近存在断点，且不存在一段线段同时连接 y < -10 与 y > 10 的点。
- `autoRange([5,5,5])` → [4, 6]（第 3 步直接返回，不再做第 4 步的扩展）。
- `autoRange([])` → [-1, 1]。


---

## 9. 运行时服务（`src/core/runtime/`）

所有服务在 `main.ts` 的 `onload()` 中各创建**一个**实例，打包为 `Services` 对象，传给每个代码块实例：

```ts
export interface Services {
  settings: () => FastVizSettings;
  scheduler: FrameScheduler;
  visibility: VisibilityManager;
  contextPool: ContextPool;
  diagnostics: Diagnostics;
  theme: ThemeWatcher;              // obsidian/themeWatcher.ts
  plotCache: InstanceCache<PlotModel>;
  snapshotStore: SnapshotStore | null;   // P3 前为 null
}
```

插件 `onunload()` 时按创建的逆序调用各服务的 `dispose()`。

### 9.1 ResourceBag（`resourceBag.ts`）

```ts
export class ResourceBag {
  constructor(private diag?: Diagnostics) {}
  listen<K extends string>(target: EventTarget, type: K, fn: EventListener, opts?: AddEventListenerOptions): void;
  timeout(fn: () => void, ms: number): number;   // 返回 id；触发后自动从登记中移除
  clearTimeout(id: number): void;
  interval(fn: () => void, ms: number): number;
  observe(observer: { disconnect(): void }): void; // ResizeObserver 等
  add(dispose: () => void): void;                  // 任意清理函数
  child(): ResourceBag;                            // 子袋，父袋释放时一并释放
  dispose(): void;
  readonly disposed: boolean;
}
```

- `dispose()`：按登记的**逆序**执行清理；每个清理函数单独 `try/catch`，错误用 `console.error("[FastViz]", e)` 记录后继续；可重复调用。
- 每登记/释放一个监听器或定时器，调用 `diag.inc("listeners")` / `diag.dec("listeners")`、`"timers"`，用于泄漏检测。
- `dispose()` 之后再调用任何登记方法：立即执行清理（对 `add`）或忽略（对 `listen`），并 `console.warn`。

### 9.2 FrameScheduler（`frameScheduler.ts`）

```ts
export interface Renderable { renderFrame(): void }
export class FrameScheduler {
  constructor(raf = (cb: FrameRequestCallback) => requestAnimationFrame(cb),
              caf = (id: number) => cancelAnimationFrame(id)) {}
  request(r: Renderable): void;   // 同一帧内多次请求只渲染一次
  cancel(r: Renderable): void;
  dispose(): void;
}
```

- 内部一个 `Set<Renderable>` 和一个 `rafId | null`。
- `request`：加入集合；若 `rafId === null` 则调用 `raf(flush)`。
- `flush`：先把 `rafId` 置空，复制集合后清空，再逐个调用 `renderFrame()`（`try/catch`）。渲染中再次 `request` 会安排到下一帧。
- 没有请求时**不运行任何循环**。

### 9.3 VisibilityManager（`visibility.ts`）

```ts
export class VisibilityManager {
  constructor(private makeObserver: (win: Window, cb: IntersectionObserverCallback) => IntersectionObserver) {}
  observe(el: HTMLElement, cb: (visible: boolean) => void): () => void;  // 返回取消函数
  dispose(): void;
}
```

- **每个窗口一个观察者**（Obsidian 支持弹出窗口，元素可能在另一个 `window` 中）：用 `el.ownerDocument.defaultView` 作为键，`Map<Window, IntersectionObserver>`。
- 观察者参数：`{ root: null, rootMargin: "200px 0px", threshold: 0 }`。
- 回调中 `entry.isIntersecting` 映射为 `visible`；同一元素的状态未变化时不重复回调。
- 默认 `makeObserver = (win, cb) => new win.IntersectionObserver(cb, opts)`。

### 9.4 ContextPool（`contextPool.ts`）

管理 WebGL 上下文（以及沙箱 iframe，见 §15.6，用第二个池实例）。

```ts
export type LeasePriority = "auto" | "user";
export interface LeaseHolder { readonly id: string; onRevoke(): void }
export interface Lease { readonly holderId: string; readonly poolName: string }

export class ContextPool {
  constructor(public readonly name: string, private max: number, private now: () => number = () => performance.now()) {}
  request(holder: LeaseHolder, priority: LeasePriority): Lease | null;
  touch(lease: Lease): void;          // 用户交互时调用，更新 LRU 时间
  release(lease: Lease): void;        // 幂等
  setMax(n: number): void;            // 变小时立即按 LRU 回收多余租约
  readonly liveCount: number;
  dispose(): void;                    // 回收全部
}
```

规则：

1. 同一 holder 已持有租约时，`request` 直接返回现有租约并 `touch`。
2. `auto`：`liveCount < max` 时授予，否则返回 `null`（自动激活**不挤占**别人）。
3. `user`：池满时选出 `lastTouched` 最小的其他租约，调用其 holder 的 `onRevoke()`（holder 应在其中同步调用 `release`）；若 `onRevoke` 返回后租约仍在，池强制移除它并 `console.warn`。然后授予新租约。
4. `max` 最小为 1。

必须通过的测试（`tests/core/contextPool.test.ts`）：

- max=2：两个 `auto` 成功，第三个 `auto` 返回 null。
- max=2：A、B 持有，`touch(A)` 后 C 以 `user` 请求 → B 的 `onRevoke` 被调用，C 获得租约。
- `onRevoke` 不调用 `release` 时，池仍能授予新租约且 `liveCount` 不超过 max。
- `release` 重复调用不报错，`liveCount` 不为负。
- `setMax(1)` 时回收最久未使用的一个。

### 9.5 Diagnostics（`diagnostics.ts`）

```ts
export class Diagnostics {
  inc(name: string, n = 1): void;
  dec(name: string, n = 1): void;
  set(name: string, v: number): void;
  snapshot(): Record<string, number>;
}
```

计数项（统一名称）：`instances`、`liveContexts`、`liveSandboxes`、`cachedModels`、`listeners`、`timers`、`observers`、`geometries`、`textures`。

命令“FastViz：显示诊断信息”用 `Notice` 显示 `snapshot()`。验收“资源归零”就是看这些计数在关闭所有笔记后回到 0。

---

## 10. 实例模型与生命周期

### 10.1 模型与视图分离

**模型（Model）** 保存可跨 DOM 重建复用的数据，放进实例缓存；**视图（View）** 持有 DOM、WebGL、监听器，随 DOM 销毁。

```ts
export interface Plot3DModel {
  kind: "plot3d";
  key: string;                       // 缓存键 §10.4
  sourceHash: string;
  compiled: CompiledPlot3D;
  paramValues: number[];             // 当前值（用户拖动后会变）
  view: View3D;                      // 当前相机
  data: SurfaceData[];               // 当前参数下的采样结果
  dataResolution: number;            // data 对应的分辨率
  liveSnapshot: { url: string; mode: "light" | "dark"; width: number; height: number } | null;
}

export interface Plot2DModel {
  kind: "plot";
  key: string;
  sourceHash: string;
  compiled: CompiledPlot2D;
  paramValues: number[];
  xView: Range;                      // 当前可视范围（平移缩放后）
  yView: Range;
  data: CurveData[];
}

export type PlotModel = Plot3DModel | Plot2DModel;
```

### 10.2 代码块处理流程（`obsidian/processors.ts` + `plotChild.ts`）

```ts
plugin.registerMarkdownCodeBlockProcessor("plot3d", (source, el, ctx) => {
  const child = new PlotChild(el, {
    kind: "plot3d", source, sourcePath: ctx.sourcePath,
    getSectionInfo: () => ctx.getSectionInfo(el),
    services, app: plugin.app,
  });
  ctx.addChild(child);
});
```

`PlotChild extends MarkdownRenderChild`：

**`onload()`**（必须**同步**完成第 1–4 步，保证 PDF 导出时已有静态图）：

1. `services.diagnostics.inc("instances")`。
2. 计算缓存键；`model = plotCache.take(key)`；若为空，则 `parsePlot3D(source, parseYaml)` → 采样 → 新建模型。解析或采样抛错 → 渲染错误卡片（§14.3），结束。
3. 构建容器 DOM（§14.1）。
4. 绘制**静态层**（§11.2）。
5. 3D：创建 `Plot3DController`（§10.3），把可见性回调接到控制器。2D：直接创建 `Plot2DView`（SVG，本身就是最终形态）。
6. 创建参数滑块和工具栏。

**`onunload()`**：

1. 控制器 `release()`（如处于 LIVE，会先截取实时快照写入模型）。
2. 视图与 `ResourceBag` 的 `dispose()`。
3. 若没有错误：`plotCache.put(key, model)`。
4. `services.diagnostics.dec("instances")`。

### 10.3 3D 控制器状态机（`render/three/plot3dView.ts` 中的 `Plot3DController`）

状态：`STATIC`（显示静态层）、`ACTIVATING`（正在异步创建 WebGL）、`LIVE`（WebGL 可交互）、`DISPOSED`。

| 当前状态 | 事件 | 动作 | 下一状态 |
|---|---|---|---|
| STATIC | 进入可视区域，且设置 `autoActivate` 为真 | `pool.request(this, "auto")`；成功则开始激活 | ACTIVATING（失败则保持 STATIC） |
| STATIC | 用户意图：`pointerenter` 舞台、`focus`、`pointerdown` | `pool.request(this, "user")`，开始激活 | ACTIVATING |
| ACTIVATING | 首帧完成 | 显示 live 层，隐藏静态层 | LIVE |
| ACTIVATING | 激活失败（WebGL 不可用、异常） | 释放租约；静态层右上角显示“静态预览”徽标；30 秒内不再自动尝试 | STATIC |
| ACTIVATING | 离开可视区域 / unload | 设置 `cancelToken`，激活完成后立即走 release 流程 | STATIC / DISPOSED |
| LIVE | 用户交互（拖动、滚轮、滑块） | `pool.touch(lease)`；重置空闲计时 | LIVE |
| LIVE | 离开可视区域 | `release()` | STATIC |
| LIVE | `onRevoke`（被池回收） | `release()` | STATIC |
| LIVE | 空闲超过 `idleReleaseMs`（默认 30000，0 表示关闭）且指针不在舞台内 | `release()` | STATIC |
| LIVE | `webglcontextlost`（非我方主动） | 丢弃 WebGL 对象，重绘软件静态层 | STATIC |
| 任意 | unload | `release()`（若 LIVE），然后清理 | DISPOSED |

激活是异步的（需要动态 `import("three")`）。用递增的 `activationId` 防止过期的激活覆盖新状态：每次开始激活时 `const id = ++this.activationId`，每个 `await` 之后检查 `id === this.activationId && this.state === "ACTIVATING"`，否则清理已创建的对象并返回。

**`release()` 步骤**（顺序【必须】如下）：

1. 若 renderer 存在：`renderer.render(scene, camera)`，紧接着同步调用 `canvas.toDataURL("image/png")`，写入 `model.liveSnapshot`（记录当前主题模式和尺寸）。
   > 不开启 `preserveDrawingBuffer` 也能截到图，前提是在**同一任务内**紧跟 `render()` 调用 `toDataURL`。
2. 静态层切换为该快照 `<img>`（§11.2）。
3. `controls.dispose()`；遍历场景，对每个 geometry、material、texture 调用 `dispose()`；`renderer.dispose()`；`renderer.forceContextLoss()`；移除 canvas。
4. `pool.release(lease)`；`diagnostics.dec("liveContexts")`。
5. 状态改为 STATIC。

### 10.4 实例缓存（`obsidian/instanceCache.ts`）

解决 Live Preview 频繁重建的问题。

```ts
export class InstanceCache<M> {
  constructor(opts: { ttlMs: number; maxEntries: number; onEvict: (m: M) => void;
                      setTimeout: typeof window.setTimeout; clearTimeout: typeof window.clearTimeout }) {}
  put(key: string, model: M): void;
  take(key: string): M | null;
  clear(): void;          // 插件卸载时调用
  readonly size: number;
}
```

- 键：`${sourcePath}::${hashString(normalizedSource)}`。同一笔记中有完全相同的两个代码块时，同一个键下存一个数组，`put` 追加、`take` 取出最早的一个。
- `put` 后启动计时器，`ttlMs`（默认 10000）后驱逐并调用 `onEvict`（释放 `liveSnapshot` 等）。`take` 时取消该计时器。
- 超过 `maxEntries`（默认 50）时驱逐最早放入的。
- 更新 `diagnostics.set("cachedModels", size)`。

**效果**：光标进入代码块（显示源码）再离开，10 秒内重建的新实例直接复用模型：不重新解析、不重新采样，相机与参数保持不变；`liveSnapshot` 立即作为静态层显示，没有闪烁。

（P4 可选：源码被编辑导致哈希变化时，若同一笔记中恰好有一个同类型的缓存条目在 2 秒内被放入，则把相机和同名参数值迁移到新模型。）

---

## 11. 静态表示与 PDF 导出

### 11.1 问题

WebGL 画布在 PDF 导出时常常空白：默认不保留绘制缓冲；导出时笔记会被重新渲染成新实例，而 WebGL 是异步创建的，导出抓取时可能还没画出来；可见性检测在导出容器里也可能永远不触发。

### 11.2 方案：每个实例**同步**生成一个静态层

`onload()` 中同步选择静态层内容，按优先级：

| 优先级 | 来源 | 条件 | 元素 |
|---|---|---|---|
| 1 | `model.liveSnapshot` | 存在且 `mode` 与当前主题相同 | `<img>`（dataURL） |
| 2 | 磁盘高清快照（P3，可选） | `snapshotStore.hasSync(key)` 为真 | `<img>`（资源 URL） |
| 3 | **软件渲染** | 总是可用 | `<canvas>`（Canvas 2D，§12.6） |

- 软件渲染完全同步、不依赖 GPU，因此**任何情况下**静态层都不会空白。
- 参数改变、主题改变时，若处于 STATIC，重新软件渲染（并清除 `liveSnapshot`）。
- 2D 图（SVG）本身就是静态可打印的，不需要静态层。

### 11.3 打印样式（`styles.css`）

```css
@media print {
  .fastviz-live, .fastviz-toolbar, .fastviz-params, .fastviz-hint { display: none !important; }
  .fastviz-static { display: block !important; }
  .fastviz-sandbox iframe { display: none !important; }
  .fastviz-sandbox .fastviz-static { display: block !important; }
}
```

### 11.4 导出容器中不激活 WebGL

```ts
function isPrintContext(el: HTMLElement): boolean {
  return el.closest(".print") !== null;
}
```

若为真，控制器不注册可见性回调，永远停在 STATIC。

【T12 实测结果（2026-11-12）】Obsidian 1.15.0 的 PDF 导出保存面板打开期间，DevTools Elements 搜索 `.print` 显示 `0 of 0`；图表节点位于普通 Live Preview 的 `block-language-plot3d` 中，没有 `.print` 祖先，因此 `el.closest(".print")` 为 `null`。静态层与打印样式仍保证输出不为空白，但此判断不会阻止控制器注册，理论上可能多创建一次 WebGL。详细验收记录见 `docs/VERIFY.md` 的 T12。

【需验证】Canvas 2D 静态层在导出的 PDF 中可见。若不可见，改为在软件渲染后同步调用 `canvas.toDataURL()`，以 `<img>` 替换 canvas，并再次验证。结果记录到 `docs/VERIFY.md`。

### 11.5 磁盘高清快照（P3，可选）

- 存储位置：`${plugin.manifest.dir}/cache/snapshots/${hash}.png`。
- 键：`hashString(kind + "\n" + normalizedSource + "\n" + themeMode + "\n" + RENDER_VERSION)`，`RENDER_VERSION` 是代码中的常量，渲染效果变化时加 1。
- 内容：**默认视角、默认参数**下的 WebGL 渲染结果（不是用户旋转后的视角），保证导出结果可预期。
- 生成时机：实例首次进入 LIVE 时，若该键不存在，先用默认视角渲染一帧并截图，再恢复当前视角。
- `onload()` 时插件用 `adapter.list()` 读取目录，建立内存中的 `Set<hash>` 索引，以便同步判断 `hasSync`；URL 用 `adapter.getResourcePath(path)` 获取。
- 命令“FastViz：为当前笔记生成高清快照”：逐个代码块离屏渲染并保存。
- 上限 500 个文件，超出时按修改时间删除最旧的。

---

## 12. 3D 渲染（`src/render/three/`、`src/render/software/`）

### 12.1 坐标归一化（`src/core/math.ts`）

3D 视图与软件渲染**共用**同一个归一化变换，保证静态图与实时图构图一致：

```ts
export interface BoxTransform { apply(x: number, y: number, z: number, out: Float32Array, o: number): void; }
export function makeBoxTransform(b: { x: Range; y: Range; z: Range }): BoxTransform;
```

把 x、y 映射到 `[-1, 1]`，z 映射到 `[-0.7, 0.7]`（使曲面不显得过高）。

相机位置（Z 轴朝上）：

```ts
export function cameraPosition(view: View3D, radius = Math.sqrt(1 + 1 + 0.49)): [number, number, number] {
  const yaw = view.yaw * Math.PI / 180, pitch = view.pitch * Math.PI / 180, d = view.distance * radius;
  return [d * Math.cos(pitch) * Math.cos(yaw), d * Math.cos(pitch) * Math.sin(yaw), d * Math.sin(pitch)];
}
```

### 12.2 延迟加载（`loadThree.ts`）

```ts
let promise: Promise<ThreeModules> | null = null;
export function loadThree(): Promise<ThreeModules> {
  promise ??= (async () => {
    const THREE = await import("three");
    const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
    return { THREE, OrbitControls };
  })();
  return promise;
}
```

只在 `loadThree.ts` 中 import three 的运行时代码；其他文件只能 `import type`。这样 three 只在首次激活时求值，不影响插件启动。

### 12.3 场景构建

- Renderer：`new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false })`；`setPixelRatio(Math.min(window.devicePixelRatio, settings.maxPixelRatio))`（默认 2）；`setSize(w, h, false)`，canvas 的 CSS 宽高为 100%。
- 相机：`PerspectiveCamera(35, w / h, 0.01, 100)`；`camera.up.set(0, 0, 1)`；位置由 `cameraPosition` 计算；`lookAt(0, 0, 0)`。
- 灯光：`HemisphereLight(0xffffff, 0x444444, 0.9)`；`DirectionalLight(0xffffff, 0.6)` 作为相机的子对象（随相机转动），位置 `(0.5, 1, 1)`；`scene.add(camera)`。
- 材质：`MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })`。
- 网格线（`wireframe: true` 时）：同一几何体再加一个 `MeshBasicMaterial({ wireframe: true, color: theme.mutedColor, transparent: true, opacity: 0.35 })` 的网格。
- 背景透明，随笔记主题。

### 12.4 几何体（`surfaceGeometry.ts`）

```ts
export function buildSurfaceGeometry(THREE: ThreeNS, s: SurfaceData, box: BoxTransform, zRange: Range, cmap: Colormap): THREE.BufferGeometry;
export function updateSurfaceGeometry(geom: THREE.BufferGeometry, s: SurfaceData, box: BoxTransform, zRange: Range, cmap: Colormap): void;
```

1. `position`：对每个顶点用 `box.apply` 写入归一化坐标（`Float32Array`，长度 `nu*nv*3`）。
2. `color`：`t = (z - zRange.min) / (zRange.max - zRange.min)`，截断到 [0, 1]，用色带取色（§12.7），写入 `Float32Array`。
3. `index`：对每个网格单元 `(i, j)`，四个角 `a=(i,j) b=(i+1,j) c=(i,j+1) d=(i+1,j+1)`：
   - 若 a、b、d 有效 → 三角形 (a, b, d)；
   - 若 a、d、c 有效 → 三角形 (a, d, c)。
   使用 `Uint32Array`。
4. `computeVertexNormals()`；`computeBoundingSphere()`。
5. `update` 时：顶点数相同则原地写入并设置 `needsUpdate = true`，`index` 重新创建（有效性可能变化）；顶点数不同则重建几何体并释放旧的。
6. 每创建/释放一个几何体调用 `diagnostics.inc/dec("geometries")`。

### 12.5 坐标框与刻度（`axes3d.ts`）

- 外框：归一化包围盒的 12 条边，`LineSegments` + `LineBasicMaterial({ color: theme.gridColor })`。
- 刻度：对 x、y、z 的数据范围分别调用 `niceTicks(min, max, 5)`（§12.8），在三条边上放刻度文字：
  - x 刻度沿 `y = -1, z = -0.7` 的边；y 刻度沿 `x = 1, z = -0.7` 的边；z 刻度沿 `x = -1, y = -1` 的边。
  - 文字用 `Sprite` + `CanvasTexture` 绘制（这样截图里会包含刻度；**不要**用 CSS2DRenderer，DOM 文字不会出现在快照中）。
  - 文字画布高 32px，字体 `theme.fontFamily`，颜色 `theme.textColor`；`sprite.scale` 设为世界坐标高 0.07、宽按文字宽高比计算。
- 轴名 `x`、`y`、`z` 放在对应边中点外侧。
- 主题变化时：重建全部文字纹理（先 `dispose` 旧纹理），更新线条颜色。
- 每个纹理计数 `textures`。

### 12.6 软件渲染兜底（`software/surfacePainter.ts`）

```ts
export function paintSurfaces(ctx: CanvasRenderingContext2D, width: number, height: number,
  surfaces: SurfaceData[], zRange: Range, view: View3D, theme: ThemeInfo, cmap: Colormap, wireframe: boolean): void;
```

算法（画家算法）：

1. 设置画布像素尺寸 = CSS 尺寸 × `min(devicePixelRatio, 2)`，`ctx.scale` 对应倍数。
2. 下采样：`stride = Math.ceil((nu - 1) / 48)`，即最多 48×48 个单元每曲面。
3. 视图矩阵：相机位置 `cameraPosition(view)`，看向原点，上方向 z；透视投影 fov 35°，与 §12.3 一致。实现一个小的 `project(p) → [sx, sy, depth]` 函数（不要引入 three）。
4. 对每个单元，若四个角有效：
   - 投影四个角；`depth` = 四角到相机距离的平均值；
   - 法向 n = (d - a) × (c - b)（归一化坐标下），光照方向 l = 相机方向；亮度 `shade = 0.55 + 0.45 * |n̂ · l̂|`；
   - 颜色 = 色带(平均 z 的 t) × shade。
5. 按 `depth` 从远到近排序，逐个 `fill` 四边形；同时用同色 `stroke`（线宽 0.6）消除缝隙。`wireframe` 时再用 `theme.mutedColor`、透明度 0.35 描边。
6. 绘制外框 12 条边（`theme.gridColor`），以及 x、y、z 轴名（不画刻度，保持简单）。
7. 4 个曲面 × 48² 个单元，排序加绘制应在 10ms 内完成（P0 实测记录到 `VERIFY.md`）。

### 12.7 色带（`render/colormap.ts`）

```ts
const VIRIDIS = ["#440154","#472d7b","#3b528b","#2c728e","#21918c","#28ae80","#5ec962","#addc30","#fde725"];
const COOLWARM = ["#3b4cc0","#6788ee","#9abbff","#c9d7f0","#edd1c2","#f7a889","#e26952","#b40426"];
export function sampleColormap(name: Colormap, t: number, out: Float32Array, o: number): void; // 写入 r,g,b ∈ [0,1]
```

在相邻两个色标之间做线性插值。预先把十六进制解析成数值数组，不要在每个顶点上解析字符串。

### 12.8 刻度（`src/core/math.ts`）

```ts
export function niceTicks(min: number, max: number, count = 5): { step: number; ticks: number[] } {
  const span = max - min;
  if (!(span > 0)) return { step: 1, ticks: [min] };
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
    ticks.push(Number(v.toFixed(12)));
  }
  return { step, ticks };
}
export function formatTick(v: number, step: number): string {
  const digits = Math.min(6, Math.max(0, -Math.floor(Math.log10(step))));
  const s = v.toFixed(digits);
  return s === "-0" || /^-0\.0+$/.test(s) ? s.slice(1) : s;
}
```

### 12.9 交互（OrbitControls）

- `target = (0, 0, 0)`；`enableDamping = false`（阻尼需要持续动画循环，与按需渲染冲突）。
- 距离限制：`minDistance = 1.2 * radius`，`maxDistance = 10 * radius`。
- **滚轮不劫持页面滚动**【必须】：初始 `controls.enableZoom = false`。在舞台上 `pointerdown` 后设为 `true`，并显示提示“滚轮缩放已启用”；`pointerleave` 时恢复 `false`。未启用时舞台上显示一行淡色提示“点击后可滚轮缩放”（3 秒后淡出）。
- `controls` 的 `change` 事件 → `scheduler.request(view)`，并把相机位置换算回 `model.view`（yaw = atan2(y, x)，pitch = asin(z / d)，distance = d / radius）。
- 双击舞台：重置为 `spec.view` 并渲染。
- 键盘（舞台 `tabindex=0`）：方向键旋转 5°，`+`/`-` 缩放，`0` 重置。

### 12.10 尺寸与按需渲染

- `ResizeObserver` 观察舞台元素（登记到 ResourceBag）；尺寸变化时 `setSize` + 更新 `camera.aspect` + `request`。
- 只在以下情况渲染：相机变化、数据更新、尺寸变化、主题变化、首次激活。**静止时零渲染。**

---

## 13. 2D 渲染（`src/render/svg/`）

### 13.1 结构

- SVG `viewBox="0 0 W H"`，`W` = 容器宽度，`H` = `spec.height`；边距 `{ left: 52, right: 12, top: 12, bottom: 28 }`。
- 图层顺序：网格 → 坐标轴（若 0 在范围内）→ 曲线（放在 `clipPath` 内）→ 刻度文字。
- 颜色用 CSS 类引用 Obsidian 变量，主题切换无需 JS：

```css
.fastviz-grid  { stroke: var(--background-modifier-border); stroke-width: 1; }
.fastviz-axis  { stroke: var(--text-muted); stroke-width: 1.2; }
.fastviz-tick  { fill: var(--text-muted); font-size: 11px; font-family: var(--font-interface); }
.fastviz-curve { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
```

- 曲线颜色调色板（深浅主题都可读）：`["#4C78A8","#F58518","#54A24B","#E45756","#72B7B2","#B279A2","#EECA3B","#9D755D"]`。
- 路径：遍历 `points`，遇到 NaN 后下一个点用 `M`，否则用 `L`；坐标保留 2 位小数。
- 文字一律 `textContent`。

### 13.2 交互（P1）

- 拖动平移；滚轮缩放（以光标为中心，同样需要先点击启用，见 §12.9）；双击重置。
- 视图范围变化后通过 `scheduler.request` 在下一帧**重新采样**（不是缩放旧路径），保证放大后依然平滑。
- y 范围：`spec.y` 固定时使用固定值；否则首次采样后确定，平移缩放时与 x 等比例变化，不再自动调整（避免画面跳动）。

---

## 14. 界面、主题与保存视图

### 14.1 容器结构（`render/ui/container.ts`）

```text
div.fastviz.fastviz-{kind}
  div.fastviz-header
    span.fastviz-title            （有标题时）
    div.fastviz-toolbar           （按钮）
  div.fastviz-stage  [tabindex=0, style="height: {height}px", aria-label="{描述}"]
    div.fastviz-static            （img 或 canvas；STATIC 时显示）
    div.fastviz-live              （WebGL canvas；LIVE 时显示）
    div.fastviz-hint              （交互提示）
    span.fastviz-badge            （“静态预览”等状态徽标）
  div.fastviz-params              （参数滑块，有参数时）
```

`aria-label` 自动生成，例如“3D 曲面：z = sin(x)*cos(y)，x ∈ [-3.14, 3.14]”。

### 14.2 参数滑块（`paramControls.ts`）

- 每个参数一行：名称 + `<input type="range">` + 数值显示。
- `input` 事件（拖动中）：更新 `model.paramValues`；以**降低的分辨率**（`max(20, floor(resolution / 2))`）重算并请求渲染，在下一帧合并处理（同一帧内多次 input 只算一次）。
- `change` 事件（松开）：以完整分辨率重算。
- 任何参数变化都会使 `liveSnapshot` 失效（置为 null，并释放其 URL）。
- STATIC 状态下参数变化：重算并软件重绘静态层。

### 14.3 错误卡片（`errorCard.ts`）

```text
div.fastviz-error
  strong   "FastViz：{错误类别}"
  div      {message}
  div      "位置：第 {line} 行，第 {column} 列"（有时）
  div      "提示：{hint}"（有时）
  details  "源码" → pre（textContent = source）
```

错误类别映射：`EXPR_*` → “表达式错误”，`CONFIG_*` → “配置错误”，`FILE_*` → “文件错误”，`DATA_*` → “数据错误”，其他 → “内部错误”。

### 14.4 保存视图（`obsidian/saveView.ts`）

工具栏“保存视图”按钮：把当前相机与参数值写回代码块，作为下次打开的默认值。

```ts
export async function saveViewToBlock(app: App, sourcePath: string,
  getSectionInfo: () => MarkdownSectionInformation | null,
  originalSource: string, newBody: string): Promise<boolean>;
```

步骤：

1. `info = getSectionInfo()`；为 null → `new Notice("无法定位代码块，请在阅读视图中重试")`，返回 false。
2. `newBody = stringifyYaml(plot3dToYamlObject(spec, { view, paramValues })).trimEnd()`（L1 写法会被转换为 L2 写法，这是预期行为）。
3. 调用 `app.vault.process(file, (data) => { ... })`，在回调内：
   - 按 `\n` 分行，取 `[info.lineStart, info.lineEnd]`；
   - **校验**：首行匹配 `/^(\s*)(`{3,}|~{3,})\s*plot3d\b/`，末行是同样的围栏，中间行规范化后等于 `normalize(originalSource)`；
   - 校验失败：**原样返回 `data`**，并记录 `mismatch = true`；
   - 校验通过：保留首尾围栏行与缩进，替换中间内容。
4. `mismatch` 为真 → Notice“代码块已被修改，未保存，请重试”；否则 Notice“已保存视图”。

这是插件**唯一**写入笔记的地方，且只在用户点击时发生。

### 14.5 导出 PNG

工具栏“导出 PNG”：

- LIVE：渲染一帧，立即 `canvas.toBlob`；STATIC：用静态层（img 或 canvas）生成 blob。
- 文件名：`{笔记名}-fastviz-{sourceHash 前 8 位}.png`；路径用 `app.fileManager.getAvailablePathForAttachment(name, sourcePath)`；`app.vault.createBinary(path, arrayBuffer)`。
- 完成后 Notice 显示路径。

### 14.6 主题（`obsidian/themeWatcher.ts`）

```ts
export class ThemeWatcher {
  constructor(plugin: Plugin) {}         // 内部用 plugin.registerEvent(app.workspace.on("css-change", ...))
  get current(): ThemeInfo;
  subscribe(fn: (t: ThemeInfo) => void): () => void;
}
```

读取方式：`mode = document.body.classList.contains("theme-dark") ? "dark" : "light"`；其余字段用 `getComputedStyle(document.body).getPropertyValue(...)` 读取：

| 字段 | CSS 变量 |
|---|---|
| textColor | `--text-normal` |
| mutedColor | `--text-muted` |
| gridColor | `--background-modifier-border` |
| accentColor | `--interactive-accent` |
| backgroundColor | `--background-primary` |
| fontFamily | `--font-interface` |

`css-change` 可能频繁触发：比较新旧 ThemeInfo，相同则不通知。

主题变化时：3D LIVE 更新坐标框颜色并重绘；STATIC 若显示的是另一主题的 `liveSnapshot`，改为软件重绘；2D 无需处理（CSS 变量自动生效）。


---

## 15. 沙箱 HTML（`src/sandbox/` + `obsidian/sandboxChild.ts`）

### 15.1 代码块写法

内联（内容第一个非空白字符是 `<`）：

````markdown
```fastviz-html
<!doctype html>
<html> ... 单文件交互页面 ... </html>
```
````

引用文件（YAML）：

````markdown
```fastviz-html
src: visualizations/attention-demo.html
height: auto          # 或固定像素，如 520
network: cdn          # none | cdn，缺省取插件设置
title: 注意力机制演示
```
````

- `src`：先按 Vault 根目录解析，找不到再按笔记所在目录解析；必须是 `.html` / `.htm` 文件；大小 ≤ 2MB（`FILE_TOO_LARGE`）；用 `vault.cachedRead` 读取。
- `height`：`auto`（默认，按页面上报高度，限制在 [120, 2400]）或固定数字。
- 未知键 → `CONFIG_UNKNOWN_KEY`。

### 15.2 隔离方式【必须】

```ts
const iframe = document.createElement("iframe");
iframe.setAttribute("sandbox", "allow-scripts");     // 只有这一项；绝不加 allow-same-origin
iframe.setAttribute("referrerpolicy", "no-referrer");
iframe.setAttribute("title", title ?? "交互式 HTML 演示");
iframe.srcdoc = buildSrcdoc(html, { network, sdk: SDK_SOURCE });
```

【禁止】添加 `allow-same-origin`、`allow-popups`、`allow-top-navigation`、`allow-forms`、`allow-modals`、`allow-downloads`。

效果：iframe 为不透明源，无法访问 `window.parent.document`、`require`、Node、Vault、Obsidian API；`alert` 等弹窗静默失效。

### 15.3 CSP（`csp.ts`）

```ts
const CDN_HOSTS = [
  "https://cdn.jsdelivr.net", "https://unpkg.com", "https://cdnjs.cloudflare.com",
  "https://esm.sh", "https://cdn.plot.ly", "https://d3js.org",
];
export function buildCsp(network: "none" | "cdn"): string {
  const cdn = network === "cdn" ? " " + CDN_HOSTS.join(" ") : "";
  const fonts = network === "cdn" ? " https://fonts.gstatic.com" : "";
  const fontCss = network === "cdn" ? " https://fonts.googleapis.com" : "";
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: data:${cdn}`,
    `style-src 'unsafe-inline' blob: data:${cdn}${fontCss}`,
    `img-src data: blob:${cdn}`,
    `font-src data:${cdn}${fonts}`,
    `media-src data: blob:`,
    `worker-src blob:`,
    `connect-src ${network === "cdn" ? CDN_HOSTS.join(" ") : "'none'"}`,
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}
```

- `none` 模式完全断网；`cdn` 模式只允许从固定的公共 CDN 加载库（大多数 AI 生成的页面通过 CDN 引入 three.js 等）。iframe 里没有任何 Vault 数据，因此允许 CDN 不会泄露笔记内容。
- CSP 字符串中【禁止】出现双引号 `"`（会破坏 meta 属性）。单元测试中断言这一点。

### 15.4 srcdoc 拼装（`buildSrcdoc.ts`）

```ts
export function buildSrcdoc(userHtml: string, opts: { network: "none" | "cdn"; sdk: string }): string {
  const head =
    `<!doctype html><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${buildCsp(opts.network)}">` +
    `<script>${opts.sdk}</script>`;
  return head + userHtml;
}
```

**始终把注入内容放在最前面**，不用正则去找用户的 `<head>`：

- 我们的 `<!doctype html>` 在最前，保证标准模式；用户自己的 doctype 会被浏览器忽略。
- CSP 与 SDK 在用户的任何脚本之前生效。
- 按 HTML 解析规则，用户后面的 `<html>`、`<head>` 标签会被合并或忽略，`<meta>`、`<style>`、`<script>` 照常进入文档。

【需验证】用一个完整的 three.js 示例页（带 doctype、head、body、内联样式）测试：页面渲染正常；`document.compatMode === "CSS1Compat"`；CSP 生效（在 `none` 模式下 `fetch` 被拒绝）。

`sdk` 字符串中不能包含 `</script>`（构建时由单元测试检查）。

### 15.5 SDK（`sdkSource.ts`）

以字符串常量导出，注入到 iframe 中运行。完整代码如下（实现时原样使用，可做格式调整）：

```js
(function () {
  "use strict";
  var parentWin = window.parent;
  var post = function (msg) { try { parentWin.postMessage(msg, "*"); } catch (e) {} };

  // 1. 存储兜底：不透明源访问 localStorage 会抛异常，许多页面会因此崩溃
  ["localStorage", "sessionStorage"].forEach(function (name) {
    try { void window[name]; } catch (e) {
      var data = {};
      var mem = {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
        setItem: function (k, v) { data[k] = String(v); },
        removeItem: function (k) { delete data[k]; },
        clear: function () { data = {}; },
        key: function (i) { return Object.keys(data)[i] || null; },
        get length() { return Object.keys(data).length; }
      };
      try { Object.defineProperty(window, name, { value: mem, configurable: true }); } catch (e2) {}
    }
  });

  // 2. WebGL 保留绘制缓冲，使快照可用
  var origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") {
      attrs = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
    }
    return origGetContext.call(this, type, attrs);
  };

  // 3. 暂停/恢复：拦截 requestAnimationFrame
  var suspended = false, queue = [], nextId = 1, origRaf = window.requestAnimationFrame.bind(window),
      origCaf = window.cancelAnimationFrame.bind(window), idMap = {};
  window.requestAnimationFrame = function (cb) {
    var id = nextId++;
    if (suspended) { queue.push({ id: id, cb: cb }); return id; }
    idMap[id] = origRaf(function (t) { delete idMap[id]; cb(t); });
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    if (idMap[id] !== undefined) { origCaf(idMap[id]); delete idMap[id]; }
    queue = queue.filter(function (q) { return q.id !== id; });
  };
  var listeners = { suspend: [], resume: [] };
  function setSuspended(v) {
    if (suspended === v) return;
    suspended = v;
    (v ? listeners.suspend : listeners.resume).forEach(function (f) { try { f(); } catch (e) {} });
    if (!v) {
      var q = queue; queue = [];
      q.forEach(function (item) { idMap[item.id] = origRaf(function (t) { delete idMap[item.id]; item.cb(t); }); });
    }
  }

  // 4. 高度上报
  var lastH = 0, pending = false;
  function reportHeight() {
    pending = false;
    var de = document.documentElement, b = document.body;
    var h = Math.max(de ? de.scrollHeight : 0, b ? b.scrollHeight : 0);
    if (h !== lastH) { lastH = h; post({ type: "fastviz:resize", height: h }); }
  }
  function scheduleHeight() { if (!pending) { pending = true; origRaf(reportHeight); } }
  window.addEventListener("load", scheduleHeight);
  if (typeof ResizeObserver !== "undefined") {
    var ro = new ResizeObserver(scheduleHeight);
    var start = function () { ro.observe(document.documentElement); if (document.body) ro.observe(document.body); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  }

  // 5. 快照：取面积最大的 canvas
  function snapshot(reqId) {
    var best = null, area = 0;
    document.querySelectorAll("canvas").forEach(function (c) {
      var a = c.width * c.height; if (a > area) { area = a; best = c; }
    });
    var url = null;
    try { if (best && area > 0) url = best.toDataURL("image/png"); } catch (e) {}
    post({ type: "fastviz:snapshot", id: reqId, url: url });
  }

  // 6. 主题
  var theme = null;
  function applyTheme(t) {
    theme = t;
    var s = document.documentElement.style;
    document.documentElement.setAttribute("data-fastviz-theme", t.mode);
    s.setProperty("--fv-text", t.textColor); s.setProperty("--fv-muted", t.mutedColor);
    s.setProperty("--fv-accent", t.accentColor); s.setProperty("--fv-bg", t.backgroundColor);
    window.dispatchEvent(new CustomEvent("fastviz:theme", { detail: t }));
  }

  // 7. 接收宿主消息
  window.addEventListener("message", function (ev) {
    if (ev.source !== parentWin) return;
    var d = ev.data;
    if (!d || typeof d.type !== "string") return;
    if (d.type === "fastviz:suspend") setSuspended(true);
    else if (d.type === "fastviz:resume") setSuspended(false);
    else if (d.type === "fastviz:snapshot-request") snapshot(d.id);
    else if (d.type === "fastviz:theme" && d.theme) applyTheme(d.theme);
  });

  // 8. 给页面作者的可选 API
  window.fastviz = {
    get suspended() { return suspended; },
    get theme() { return theme; },
    onSuspend: function (f) { listeners.suspend.push(f); },
    onResume: function (f) { listeners.resume.push(f); }
  };
  post({ type: "fastviz:ready" });
})();
```

已知限制（写入用户文档）：`setInterval`/`setTimeout` 驱动的动画不会被暂停；页面主动创建的 `preserveDrawingBuffer: false` 会被覆盖为 true（性能略降）；快照只截取最大的 canvas，纯 SVG/DOM 页面不支持快照。

### 15.6 宿主侧（`sandboxView.ts`）

状态：`STATIC`（无 iframe）、`LOADED`（iframe 存在）、`DISPOSED`。使用第二个 `ContextPool` 实例 `"sandboxes"`，上限 `maxLiveSandboxes`（默认 3）。

| 当前 | 事件 | 动作 | 下一状态 |
|---|---|---|---|
| STATIC | 可见且 `autoActivate` | `request("auto")`，成功则创建 iframe | LOADED |
| STATIC | 用户点击占位卡片 | `request("user")`，创建 iframe | LOADED |
| LOADED | 不可见 | 发送 `fastviz:suspend`；启动 `sandboxHiddenUnloadMs`（默认 15000）计时 | LOADED |
| LOADED | 重新可见 | 取消计时；发送 `fastviz:resume` | LOADED |
| LOADED | 隐藏计时到期 / `onRevoke` / unload | `unload()` | STATIC / DISPOSED |

`unload()`：

1. 发送 `fastviz:snapshot-request`（带递增 id），最多等 500ms；收到 `url` 非空则存入模型 `snapshotUrl`。（`onRevoke` 和 unload 是同步调用的：此时不等待，若已有旧快照则使用旧快照。）
2. 移除 iframe（设置 `iframe.src = "about:blank"` 后再移除，促使资源释放）；释放租约；`diagnostics.dec("liveSandboxes")`。
3. 静态层显示快照 `<img>`；没有快照则显示占位卡片：标题 +“交互式 HTML 演示（点击加载）”。

消息处理【必须】：

- 监听器挂在 `iframe.ownerDocument.defaultView` 上（弹出窗口中是另一个 window），并登记到 ResourceBag。
- 只处理 `ev.source === iframe.contentWindow` 的消息；`ev.data` 必须是对象且 `type` 为字符串。
- `fastviz:resize`：`height` 必须是有限数字；截断到 [120, 2400]；只在 `height: auto` 时生效；用 `scheduler.request` 合并到下一帧设置。
- `fastviz:ready`：发送当前主题；如当前不可见，立即发送 `suspend`。
- `fastviz:snapshot`：`url` 必须是字符串且以 `data:image/png;base64,` 开头，长度 ≤ 8MB，否则丢弃。
- 其他消息一律忽略。

主题变化时向所有 LOADED 的 iframe 发送 `fastviz:theme`。

没有 SDK 回应（页面覆盖了 `postMessage` 等异常情况）时：高度保持初始值（`height: auto` 时为 480px），隐藏时直接卸载。

### 15.7 沙箱模型缓存

```ts
interface SandboxModel { key: string; srcdoc: string; snapshotUrl: string | null; height: number }
```

使用独立的 `InstanceCache<SandboxModel>`（加入 `Services` 为 `sandboxCache`），规则同 §10.4。

---

## 16. 流水线调度模板（P2，`src/templates/pipeline/`）

### 16.1 代码块

````markdown
```fastviz
template: pipeline-schedule
data: visualizations/pipeline-demo.json
height: 640
```
````

`templates/index.ts` 维护模板注册表：

```ts
export interface TemplateFactory {
  id: string;
  load(params: Record<string, unknown>, io: TemplateIO): Promise<TemplateInstance>;
}
export interface TemplateIO {
  readText(path: string, maxBytes: number): Promise<string>;   // 由 obsidian 层实现
  services: Services;
}
export interface TemplateInstance {
  mount(host: HTMLElement): void;
  dispose(): void;
}
```

### 16.2 数据结构（`schema.ts`）

```ts
export interface PipelineData {
  schemaVersion: 1;
  template: "pipeline-schedule";
  title?: string;
  topology: {
    stages: number;                 // 1..64
    devicesPerStage: number;        // 1..64
    layout?: "isometric" | "flat";  // 默认 isometric
    stageLabels?: string[];         // 长度 = stages
  };
  schedule: {
    timeUnit: "s" | "ms" | "us" | "step";
    events: PipelineEvent[];        // 1..5000
    kinds?: Record<string, { label: string; color?: string }>;
  };
  narrative?: NarrativeStep[];      // 0..200
}
export interface PipelineEvent {
  id: string;                       // /^[\w.-]{1,64}$/，唯一
  stage: number;                    // 1-based
  batch: number;                    // 非负整数
  kind: string;                     // 如 forward / backward / optimizer / comm
  start: number;                    // >= 0
  duration: number;                 // > 0
  devices?: number[];               // 1-based，缺省 = 该 stage 全部设备
  dependsOn?: string[];             // 引用已存在的 id
  label?: string;
}
export interface NarrativeStep {
  id: string; title: string; text?: string;
  at: number;                       // 开始时间
  until?: number;                   // 播放到此自动暂停（可选）
  focus?: string[];                 // 事件 id
}
```

### 16.3 校验（`validate.ts`）

手写校验函数（不引入 ajv），返回第一处错误的 JSON 路径与原因：

```ts
export function validatePipelineData(x: unknown): { ok: true; data: PipelineData } | { ok: false; path: string; message: string };
```

规则：上面注释中的所有范围；未知键报错；字符串 ≤ 200 字符；颜色匹配 `/^#[0-9a-fA-F]{6}$/`；所有数字有限；`stage ≤ stages`；`devices` 中每项 ≤ `devicesPerStage`；`dependsOn` 中的 id 存在且不能指向自己；`narrative` 按 `at` 排序（不报错，自动排序）。JSON 文件 ≤ 5MB；`JSON.parse` 失败时报告 `DATA_INVALID`。

**语义原则**【必须】：模板只显示数据中的事件，**不推断、不补全**任何调度。

测试（`tests/templates/pipelineValidate.test.ts`）：合法样例通过；重复 id、stage 越界、负 duration、未知键、悬空 `dependsOn` 各有一个失败用例，且 `path` 正确（如 `schedule.events[3].stage`）。

### 16.4 共享状态（`core/state/store.ts`）

```ts
export interface Store<T extends object> {
  get(): T;
  set(patch: Partial<T>): void;     // 浅合并；值未变化的键不触发通知
  subscribe(fn: (s: T, prev: T) => void): () => void;
}
export function createStore<T extends object>(initial: T, queue: (cb: () => void) => void = queueMicrotask): Store<T>;
```

同一任务内多次 `set` 合并为一次通知（微任务中发出）。

流水线状态：

```ts
interface PipelineState {
  time: number;                     // 当前时间
  playing: boolean;
  speed: number;                    // 播放倍率，1 = 全程 10 秒播完
  stepIndex: number | null;
  focus: string[];                  // 聚焦的事件 id
  selectedEventId: string | null;
  hoverEventId: string | null;
}
```

### 16.5 时间轴控制器（`core/state/timeline.ts`）

```ts
export class TimelineController {
  constructor(store: Store<PipelineState>, totalTime: number, steps: NarrativeStep[],
              clock: { now(): number; request(cb: () => void): void });
  play(): void; pause(): void; toggle(): void;
  seek(t: number): void;            // 截断到 [0, totalTime]；同时更新 stepIndex 为最后一个 at <= t 的步骤
  stepTo(i: number): void;          // seek(steps[i].at)；focus = steps[i].focus ?? 该时刻活跃的事件
  next(): void; prev(): void;
  setSpeed(s: number): void;        // 0.25 / 0.5 / 1 / 2 / 4
  dispose(): void;
}
```

- 播放：每次 `clock.request` 回调中 `dt = now - last`（秒），`time += dt * speed * totalTime / 10`。
- 到达 `totalTime` 自动暂停；若当前步骤有 `until` 且越过它，暂停在 `until`。
- 暂停时不请求帧。
- `totalTime = max(start + duration)`。

### 16.6 拓扑视图（`isoLayout.ts` + `topologyView.ts`，SVG）

**布局**：

- 每个 stage 的设备排成网格：`cols = ceil(sqrt(n))`，`rows = ceil(n / cols)`。
- stage 沿 x 方向排列，stage 之间间隔 1.5 个设备宽。
- 等轴测投影（cell = 设备边长）：
  `sx = (gx - gy) * cos(30°) * cell`，`sy = (gx + gy) * sin(30°) * cell - gz * cell`。
- 每个设备画成立方体：顶面、左面、右面三个多边形；顶面颜色表示状态，左右面用同色加深 15% / 30%。
- 每个 stage 下方有一块底板（多边形）和标签（`stageLabels[i]` 或 `Stage i`）。
- 相邻 stage 底板中心之间画箭头。
- `flat` 布局：不做投影，直接画矩形网格。
- 最后计算整体包围盒，设置 `viewBox`，使图形居中适配容器。

**状态着色**：

- 预处理：对每个 stage，把事件按 `start` 排序存入数组。
- 时间 `t` 时，设备 `d` 的颜色：在该 stage 的事件中二分查找满足 `start ≤ t < start + duration` 且包含 `d` 的事件（多个时取 `start` 最大的）；找到则用 kind 颜色，否则为空闲色（`var(--background-modifier-border)`）。
- **增量更新**【必须】：保存每个设备顶面元素和上一次的颜色，只在颜色变化时 `setAttribute("fill", …)`。
- 聚焦：`focus` 非空时，聚焦事件所在 stage 的底板描边为强调色，其余 stage 整体 `opacity: 0.45`。

默认 kind 颜色：`forward #4C78A8`、`backward #F58518`、`optimizer #54A24B`、`comm #B279A2`；未定义的 kind 依次使用 §13.1 调色板中剩余的颜色。

### 16.7 时间轴视图（`timelineView.ts`，Canvas 2D）

- 两层 canvas 叠放：**底层**画事件块（缩放、主题、聚焦变化时重绘）；**顶层**画时间游标、悬停与选中描边（每次时间变化只重绘顶层）。
- 每个 stage 一条泳道，高 26px，间距 6px；左侧 72px 标签区；底部 24px 时间刻度（`niceTicks`）。
- 事件块：kind 颜色填充；宽度 > 16px 时在块内居中写 batch 编号；聚焦时非聚焦块透明度 0.35。
- 依赖线（工具栏开关，默认关）：从依赖事件的结束点到本事件的开始点画细贝塞尔曲线。
- 命中测试：按泳道找到 stage，对该泳道的事件二分查找 x 对应的时间。
- 悬停：DOM 提示框显示 `id、kind、batch、start、duration（带单位）`。
- 点击事件块：`seek(start)` 并选中。
- 缩放平移：同 §12.9 的规则（点击后启用滚轮）；双击重置。
- 两层 canvas 都按 `devicePixelRatio`（≤ 2）设置像素尺寸。

### 16.8 叙事面板

位于两图下方的 DOM 区域：

```text
[◀ 上一步] [⏯ 播放/暂停] [下一步 ▶]   速度 [1x ▾]   时间 [==========o====] 0.48 s
步骤 3 / 8：Second lap
（步骤正文 text）
```

- 拖动时间滑块时调用 `seek`（拖动时自动暂停）。
- 舞台获得焦点时的快捷键：空格播放/暂停；`←`/`→` 上一步/下一步。
- 没有 `narrative` 时隐藏步骤行，只保留播放控件。

### 16.9 联动规则

- 拓扑视图与时间轴视图都订阅同一个 Store；各自保留自己的缩放、悬停状态。
- 时间变化 → 拓扑增量重绘 + 时间轴顶层重绘（经 `scheduler` 合并到一帧）。
- 聚焦变化 → 拓扑透明度更新 + 时间轴底层重绘。
- 控制源优先级：用户直接操作（拖动、点击）会立即暂停播放。

### 16.10 数据文件变化

`templateChild.ts` 中用 `plugin.registerEvent` 的同类机制（登记到实例的 ResourceBag）监听 `vault.on("modify")`：被引用的数据文件变化时，300ms 防抖后重新加载并重建模板实例，保留 `time` 与 `stepIndex`。

---

## 17. 设置（`src/settings.ts`）

```ts
export interface FastVizSettings {
  autoActivate: boolean;                 // true：可见时自动激活 3D/沙箱（受池上限约束）
  maxLiveContexts: number;               // 4，范围 1–12
  maxLiveSandboxes: number;              // 3，范围 1–8
  idleReleaseMs: number;                 // 30000；0 = 不因空闲释放
  maxPixelRatio: number;                 // 2，范围 1–3
  cacheTtlMs: number;                    // 10000
  sandboxDefaultNetwork: "none" | "cdn"; // "cdn"
  sandboxHiddenUnloadMs: number;         // 15000
  showDiagnosticsBadge: boolean;         // false：开发用，在每个实例角落显示状态
}
export const DEFAULT_SETTINGS: FastVizSettings = { /* 如上 */ };
```

- 用 `loadData()` / `saveData()` 持久化；加载时与默认值合并，并把每个数字截断到合法范围。
- 设置页用 `PluginSettingTab` + `Setting` 构建，每项附一行中文说明。
- 修改 `maxLiveContexts` / `maxLiveSandboxes` 立即调用对应池的 `setMax`。

## 18. 安全清单（每个阶段结束时逐项检查）

| # | 检查项 | 方法 |
|---|---|---|
| S1 | 代码中无 `eval`、`new Function`、`innerHTML` 等 | lint 规则 + `grep -rn` |
| S2 | 表达式无法访问原型属性 | 单元测试（`constructor`、`__proto__`） |
| S3 | 超长/超深表达式被拒绝 | 单元测试 |
| S4 | 采样次数有上限 | 代码审查 `LIMITS` 的使用 |
| S5 | iframe 只有 `allow-scripts` | 单元测试检查 `sandboxView` 创建的属性 |
| S6 | 沙箱页面无法访问外层 | 手动：在沙箱页面中执行 `window.parent.document`（应抛错）、`typeof require`（应为 undefined） |
| S7 | `none` 模式断网 | 手动：页面中 `fetch("https://example.com")` 应被 CSP 拒绝 |
| S8 | 外层只接受来自对应 iframe 的消息 | 代码审查 + 手动：另一个 iframe 发送 `fastviz:resize` 不生效 |
| S9 | 数据文件有大小与数量上限 | 单元测试 |
| S10 | 图中所有文字经 `textContent` 或 canvas `fillText` 输出 | 代码审查；用户数据中含 `<img src=x onerror=alert(1)>` 时原样显示为文字 |
| S11 | 插件只在“保存视图”和“导出 PNG”时写文件 | `grep` 所有 `vault.modify`、`vault.process`、`vault.create` 调用 |
| S12 | 单个实例出错不影响笔记其他部分 | 手动：`03 错误输入.md` 中其余图正常 |


---

## 19. 测试策略

### 19.1 自动测试（vitest）

- 范围：`src/core/**`、`src/sandbox/buildSrcdoc.ts`、`src/sandbox/csp.ts`、`src/templates/pipeline/validate.ts`。
- 运行环境：`node`（core 不依赖 DOM）。需要 DOM 的少量测试使用 `// @vitest-environment happy-dom`（届时再加 `happy-dom` 开发依赖）。
- 时间相关逻辑（调度器、缓存、时间轴）通过注入假的 `raf` / `setTimeout` / `now` 测试，不使用真实计时。
- 覆盖率目标：`src/core/expr` 与 `src/core/config` ≥ 90% 行覆盖。

### 19.2 测试库（`test-vault/`）

把 `test-vault` 当作 Obsidian Vault 打开，用软链接或复制把构建产物放到 `test-vault/.obsidian/plugins/fastviz/`。

**`01 基础3D.md`**

````markdown
```plot3d
sin(x)*cos(y)
```

```plot3d
z: a*exp(-(x^2+y^2)/4)*cos(b*sqrt(x^2+y^2))
x: [-2*pi, 2*pi]
y: [-2*pi, 2*pi]
params:
  a: [0.2, 2, 1]
  b: [0.5, 4, 2]
colormap: coolwarm
title: 衰减波
```

```plot3d
parametric:
  x: (2 + cos(v))*cos(u)
  y: (2 + cos(v))*sin(u)
  z: sin(v)
  u: [0, 2*pi]
  v: [0, 2*pi]
title: 圆环面
```

```plot3d
1/(x^2 + y^2)
```
````

**`02 多图长笔记.md`**：20 个 `plot3d` 代码块（可用 `sin(k*x)*cos(y)`，k = 1..20），每两个之间插入几段普通文字。用于检查上下文池与滚动性能。

**`03 错误输入.md`**：每个代码块一种错误，且末尾放一个正确的块，检查它仍能正常显示：

````markdown
```plot3d
sin(x
```
```plot3d
foo(x)
```
```plot3d
x y
```
```plot3d
z: sin(x)
colour: red
```
```plot3d
z: a*x
params: {x: [0, 1]}
```
```plot3d
z: sin(x)*cos(y)
resolution: 5000
```
```plot3d
x^2 - y^2
```
````

**`04 沙箱HTML.md`**：

````markdown
```fastviz-html
src: visualizations/three-cube.html
```

```fastviz-html
<!doctype html><html><body>
<button onclick="document.body.append(String(typeof require))">测试 require</button>
<button onclick="try{parent.document;document.body.append(' 可访问外层!')}catch(e){document.body.append(' 外层隔离OK')}">测试外层</button>
<button onclick="fetch('https://example.com').then(()=>document.body.append(' 联网!')).catch(()=>document.body.append(' 网络被拒OK'))">测试联网</button>
</body></html>
```
````

`visualizations/three-cube.html`：

```html
<!doctype html>
<html><head><style>body{margin:0}canvas{display:block;width:100%;height:360px}</style>
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"}}</script>
</head><body>
<script type="module">
import * as THREE from "three";
const r = new THREE.WebGLRenderer({ antialias: true });
r.setSize(innerWidth, 360); document.body.appendChild(r.domElement);
const s = new THREE.Scene(), c = new THREE.PerspectiveCamera(50, innerWidth / 360, 0.1, 100);
c.position.z = 3;
const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshNormalMaterial()); s.add(m);
(function loop(){ m.rotation.x += 0.01; m.rotation.y += 0.013; r.render(s, c); requestAnimationFrame(loop); })();
</script></body></html>
```

**`05 2D函数.md`**：`sin(x)`、`tan(x)`、`1/x`、`sqrt(x)`、`floor(x)`、多曲线 L2 示例、参数曲线（李萨如图形）。

**`06 流水线.md`**：引用 `visualizations/pipeline-demo.json`。

`pipeline-demo.json` 由脚本 `scripts/gen-pipeline-demo.mjs` 生成（**演示数据，不代表真实运行**，在 `title` 中注明）：4 个 stage、每 stage 4 个设备、4 个 micro-batch；前向耗时 1、反向耗时 2：

- 前向 `F(s, b)`：`start = (s - 1) + (b - 1)`，`duration = 1`，`kind = "forward"`，`dependsOn = s > 1 ? ["F(s-1,b)"] : []`。
- 反向 `B(s, b)`：`start = 7 + 2 * (4 - s) + 2 * (b - 1)`，`duration = 2`，`kind = "backward"`，`dependsOn = s < 4 ? ["B(s+1,b)"] : ["F(4,b)"]`。
- id 写作 `F1-1`、`B4-2` 这类形式。
- 叙事步骤：`前向填充`（at 0）、`前向稳定`（at 3）、`前向收尾`（at 6）、`反向开始`（at 7）、`反向收尾`（at 19）。

### 19.3 P0 性能与资源验收（手动，结果记录到 `docs/VERIFY.md`）

| # | 场景 | 通过标准 |
|---|---|---|
| V1 | 打开 `02 多图长笔记.md`（阅读视图），从头滚到尾再回到顶部 | 诊断信息中 `liveContexts` 始终 ≤ 设置上限；控制台无 “Too many active WebGL contexts” 警告；所有图都不空白 |
| V2 | 同上，Live Preview 模式 | 同 V1；光标移入移出代码块时没有重新采样（开发模式下打印 “sample” 日志计数不增加） |
| V3 | 打开再关闭 `02 多图长笔记.md` 20 次，最后关闭所有标签页并等待 15 秒 | `instances`、`liveContexts`、`listeners`、`timers`、`observers`、`geometries`、`textures` 全部为 0；`cachedModels` 为 0 |
| V4 | 在含 5 个 3D 图的笔记中连续输入文字 1 分钟 | 主观无卡顿；Performance 面板中输入期间没有本插件造成的 > 50ms 长任务 |
| V5 | 单个静态层（软件渲染）耗时 | 开发模式下记录，4 曲面 × 48² 单元 < 15ms |
| V6 | 插件启动 | `onload` 耗时 < 30ms（`console.time` 记录）；three 在首次激活前未被求值 |
| V7 | 导出 `01 基础3D.md` 为 PDF | 每个 3D 图位置都有图像，无空白 |
| V8 | 拖动参数滑块 | 画面跟手；松开后显示完整分辨率；无计算积压 |
| V9 | 切换浅色/深色主题 | 坐标框、刻度、2D 网格颜色正确更新 |
| V10 | 弹出窗口（把笔记拖出为新窗口） | 图能激活、交互、释放；关闭弹出窗口后计数归零 |

---

## 20. 任务清单

规则：按编号顺序执行；每个任务完成时 `build`、`test`、`lint` 必须通过；“验收”中的每一条都要满足。

### P0：运行时 + 3D + 沙箱

**T00 项目骨架**
- 依赖章节：§3、§4。
- 文件：`package.json`、`tsconfig.json`、`esbuild.config.mjs`、`.eslintrc.cjs`、`vitest.config.ts`、`manifest.json`、`styles.css`（空）、`src/main.ts`、`docs/DECISIONS.md`、`docs/VERIFY.md`。
- `main.ts`：`export default class FastVizPlugin extends Plugin`，`onload` 中仅 `console.log("[FastViz] loaded")`。
- `tsconfig.json`：`strict: true`、`target: ES2020`、`module: ESNext`、`moduleResolution: bundler`、`lib: ["DOM", "ES2020"]`、`noEmit: true`、`isolatedModules: true`。
- 验收：`npm run build` 生成 `main.js`；在 test-vault 中启用插件，控制台出现加载日志且无错误。

**T01 基础工具**
- 依赖：§5、§5.1、§5.2、§12.1、§12.8。
- 文件：`core/types.ts`、`core/errors.ts`、`core/hash.ts`、`core/math.ts`、`tests/core/hash.test.ts`。
- `math.ts` 包含：`clamp`、`lerp`、`percentileSorted`、`niceTicks`、`formatTick`、`makeBoxTransform`、`cameraPosition`。
- 验收：哈希对相同输入稳定、对不同输入不同；`niceTicks(0, 10, 5)` → step 2，ticks [0,2,4,6,8,10]；`niceTicks(-3.14, 3.14, 5)` → step 1；`formatTick(-0.0000001, 0.5)` → "0"。

**T02 表达式引擎**
- 依赖：§6。
- 文件：`core/expr/*`、`tests/core/expr.test.ts`。
- 验收：§6.7 全部用例通过；对 `x^2 + y^2` 编译后在 40000 个点上求值耗时 < 10ms（测试中打印，不作为断言）。

**T03 3D 配置解析**
- 依赖：§7.1–§7.3、§7.5、§7.6。
- 文件：`core/config/detect.ts`、`core/config/plot3dConfig.ts`、`core/config/serialize.ts`、`tests/core/config.test.ts`。
- 测试中不要引入 YAML 库（【禁止】新增依赖）：直接传入一个返回预设对象的假 `parseYaml`。
- 验收：§7.6 全部用例通过；`serialize` 对默认 spec 输出仅含表达式的对象。

**T04 3D 采样**
- 依赖：§8.1–§8.4、§8.6（3D 部分）。
- 文件：`core/sampling/surface.ts`、`autoRange.ts`、`limits.ts`、`tests/core/sampling.test.ts`。
- 验收：§8.6 中 3D 与 autoRange 用例通过；分辨率超过上限时抛 `CONFIG_LIMIT`。

**T05 运行时服务**
- 依赖：§9。
- 文件：`core/runtime/*`、`tests/core/contextPool.test.ts`、`tests/core/store.test.ts`（若此时尚无 store，可推迟到 T17）。
- 额外测试：FrameScheduler 用假 `raf`：同一帧请求 3 次只渲染 1 次；无请求时不调用 `raf`。ResourceBag：`dispose` 逆序执行、幂等、单个清理抛错不影响其他。
- 验收：测试全部通过。

**T06 主题、色带、设置**
- 依赖：§12.7、§14.6、§17。
- 文件：`render/colormap.ts`、`render/theme.ts`、`obsidian/themeWatcher.ts`、`src/settings.ts`；`main.ts` 中加载设置、注册设置页、创建 Services（此时池、调度器等都创建好）。
- 验收：设置页显示全部项且可保存；切换主题时 `ThemeWatcher` 回调被调用一次（相同主题不重复回调）。

**T07 3D 静态渲染与错误卡片**
- 依赖：§10.1、§10.2、§11.2、§12.6、§14.1、§14.3。
- 文件：`render/software/surfacePainter.ts`、`render/ui/container.ts`、`render/ui/errorCard.ts`、`obsidian/processors.ts`、`obsidian/plotChild.ts`。
- 本任务**不创建 WebGL**：`plot3d` 代码块只显示软件渲染的静态层。
- 验收：`01 基础3D.md` 四个图都显示（第四个中心有挖空）；`03 错误输入.md` 前 6 个显示对应错误卡片，最后一个正常显示；浅色/深色主题下外框颜色正确。

**T08 实例缓存**
- 依赖：§10.4。
- 文件：`obsidian/instanceCache.ts`；在 `plotChild.ts` 中接入。
- 开发模式下每次采样打印 `[FastViz] sample <key>`。
- 验收：Live Preview 中光标进入再离开代码块，不打印新的 sample 日志；等待 10 秒后 `cachedModels` 归零。

**T09 WebGL 视图与状态机**
- 依赖：§10.3、§12.1–§12.5、§12.9、§12.10。
- 文件：`render/three/loadThree.ts`、`surfaceGeometry.ts`、`axes3d.ts`、`plot3dView.ts`。
- 验收：V1、V2、V6 通过；可旋转、平移；未点击时滚轮滚动页面而不是缩放；点击后滚轮缩放；双击重置；`release` 后静态层显示的是释放前最后一帧（视角一致）。

**T10 参数滑块与工具栏**
- 依赖：§14.2、§14.5。
- 文件：`render/ui/paramControls.ts`、`render/ui/toolbar.ts`。
- 验收：V8 通过；“重置视图”“导出 PNG”可用，导出的文件出现在附件目录中。

**T11 保存视图**
- 依赖：§7.5、§14.4。
- 文件：`obsidian/saveView.ts`。
- 验收：旋转并调整参数后点击“保存视图”，代码块内容更新为带 `view` 与参数值的 YAML；重新打开笔记后视角一致；手动修改代码块后（不刷新）点击保存，提示“代码块已被修改”且文件不变。

**T12 打印与 PDF 导出**
- 依赖：§11。
- 文件：`styles.css`、`plotChild.ts`（`isPrintContext`）。
- 验收：V7 通过；完成 §11.4 两个【需验证】并记录结果。

**T13 沙箱 HTML**
- 依赖：§15。
- 文件：`sandbox/csp.ts`、`sandbox/sdkSource.ts`、`sandbox/buildSrcdoc.ts`、`sandbox/sandboxView.ts`、`obsidian/sandboxChild.ts`、`tests/sandbox/buildSrcdoc.test.ts`。
- 单元测试：CSP 无双引号；`none` 模式包含 `connect-src 'none'`；srcdoc 以 `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"` 开头；SDK 字符串不含 `</script>`；用户 HTML 原样出现在结尾。
- 验收：`04 沙箱HTML.md` 中立方体旋转；三个测试按钮分别显示 `undefined`、`外层隔离OK`、在 `network: none` 时显示 `网络被拒OK`（需另加一个 `network: none` 的块）；滚出视口后立方体停止（CPU 占用下降），15 秒后 iframe 被卸载并显示快照；安全清单 S5–S8 通过。

**T14 P0 总验收**
- 完成 §19.3 中 V1–V10（V9 中 2D 部分在 P1 补测）与 §18 安全清单，结果写入 `docs/VERIFY.md`。

### P1：2D 函数图

**T15 2D 采样**：§8.5、§8.6（2D 部分）。文件 `core/sampling/curve2d.ts`。验收：2D 用例全部通过。

**T16 2D 配置与视图**：§7.4、§13。文件 `core/config/plot2dConfig.ts`、`render/svg/*`、`processors.ts` 注册 `plot`。验收：`05 2D函数.md` 中 `tan(x)`、`1/x` 无竖直伪线，`sqrt(x)` 起点贴近 0；平移缩放后重新采样且平滑；主题切换颜色正确；PDF 导出清晰（矢量）。

### P2：流水线模板

**T17 Store 与时间轴控制器**：§16.4、§16.5。用假时钟测试播放、到终点暂停、`until` 暂停、`seek` 更新 `stepIndex`。

**T18 数据校验**：§16.2、§16.3。验收：§16.3 测试通过；`scripts/gen-pipeline-demo.mjs` 生成的文件通过校验。

**T19 拓扑视图**：§16.6。验收：等轴测立方体正确排列；时间变化时只有颜色变化的设备被更新（开发模式下统计 `setAttribute` 次数）。

**T20 时间轴视图**：§16.7。验收：事件块位置与数据一致（抽查 `B3-2`：start = 7 + 2×1 + 2×1 = 11，duration 2）；悬停提示正确；点击跳转。

**T21 叙事面板与联动**：§16.1、§16.8–§16.10、`templates/index.ts`、`obsidian/templateChild.ts`。验收：`06 流水线.md` 中播放、单步、拖动、变速正常，两图同步；修改 JSON 文件后自动刷新且保留当前时间。

**T22 P2 总验收**：重复 V3、V4（含流水线笔记），并检查安全清单 S9、S10。

### P3 及以后（届时再细化为任务）

| 阶段 | 内容 |
|---|---|
| P3 | 引用索引与重命名同步；磁盘高清快照（§11.5）；从曲面与流水线两个模板中抽取公共原语；MoE 路由与计算图模板（dagre 布局） |
| P4 | Worker 计算（`ComputeClient` 接口，主线程实现与 Worker 实现可切换）；正文滚动绑定；Matrix/Tensor 模板；源码编辑时的视图迁移；公式标签（Obsidian MathJax）；移动端快照模式 |
| P5 | Wolfram 绘图子集翻译层；序列帧/视频导出；外部计算内核；共享 WebGLRenderer |

---

## 21. 待决问题

| 问题 | 当前决定 | 何时复核 |
|---|---|---|
| Canvas 2D 静态层能否出现在 PDF 中 | 先用 canvas，不行改 `<img>` | T12 |
| 导出容器是否在 `.print` 内 | T12 实测为否；不影响静态 PDF 正确性，可能多创建一次 WebGL | T12 |
| 沙箱中覆盖 `localStorage` 是否生效 | 按 SDK 实现 | T13 |
| `sandboxDefaultNetwork` 默认 `cdn` 还是 `none` | `cdn`（兼容 AI 生成页面） | T13 后根据使用体验 |
| 上下文池默认上限 4 是否合适 | 4 | T14 实测 |
| 空闲释放 30 秒是否太短/太长 | 30 秒 | T14 实测 |
| 是否需要 Worker | P0–P2 不需要 | 若 V4/V8 不达标则提前到 P2 |
| 是否支持移动端 | 首版不支持 | P4 |

---

## 22. 结论

FastViz 的整体形态是：**Obsidian 原生宿主 + 表达式与 YAML 参数块 + 沙箱 HTML 兼容通道 + 可组合教学模板 + 以上下文池、同步静态层和实例缓存为核心的运行时。**

三条贯穿始终的约束：

1. **永远有静态图**：任何可视化在 `onload` 中同步生成静态表示，WebGL 只是交互时的增强。这同时解决了上下文上限、导出空白、Live Preview 闪烁三个问题。
2. **永远不在插件上下文执行用户代码**：表达式编译为受限闭包；任意脚本只能进入不透明源的沙箱 iframe。
3. **静止即零开销**：按需渲染、不可见即释放、所有资源登记在 ResourceBag 中并可用诊断计数验证归零。

> 本文为工程规格；标注【需验证】的条目以实测结果为准，结果与决定分别记录在 `docs/VERIFY.md` 与 `docs/DECISIONS.md`。
