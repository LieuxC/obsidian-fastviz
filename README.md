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
| `plot` | 2D 显式函数、参数曲线、多曲线对比 | 自适应采样 + SVG |
| `plot3d` | 3D 显式曲面、参数曲面 | Canvas 2D 静态预览 + Three.js WebGL 按需激活 |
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

### 带参数滑块与参数曲线（YAML 模式）

````markdown
```plot
title: 李萨如图形与谐波
style: fresh
x: [-pi, pi]
yRange: [-1.5, 1.5]
y:
  - a * sin(k * x)
parametric:
  - x: sin(3 * t)
    y: sin(2 * t)
    t: [-pi, pi]
params:
  a: [0.2, 1.4, 1.0]
  k:
    min: 1
    max: 6
    value: 2
    step: 0.1
height: 340
```
````

### `plot` 支持的字段

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `y` | `string \| string[]` | — | 显式函数 `y = f(x)`，变量为 `x` 及 `params` 中声明的参数 |
| `parametric` | `object \| object[]` | — | 参数曲线 `{ x, y, t: [min, max] }`，变量为 `t` 及参数（可与 `y` 同时使用，总数 ≤ 8） |
| `x` | `[min, max]` | `[-10, 10]` | 横轴初始范围；端点可写常量表达式（如 `"-2*pi"`）。仅含参数曲线且未写 `x` 时会自动包裹曲线范围 |
| `yRange` | `[min, max]` | 自动 | 纵轴初始范围；省略时按采样点 2%～98% 分位数自动留白 |
| `params` | `Record<string, ...>` | `{}` | 参数定义，支持简写 `[min, max, value?]` 或完整对象 `{ min, max, value?, step? }`（最多 8 个） |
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

### `plot3d` 支持的字段

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `z` | `string \| object \| Array` | — | 显式曲面 `z = f(x, y)`；写成对象 `{ expr, color?, opacity?, resolution?, wireframe?, label? }` 可单独定制外观 |
| `parametric` | `object \| object[]` | — | 参数曲面 `{ x, y, z, u, v, color?, opacity?, resolution?, wireframe?, label? }`（曲面总数 ≤ 4） |
| `curves` | `object \| object[]` | — | 3D 空间参数曲线 `{ x, y, z, t: [min, max], color?, dashed?, width?, label? }`（≤ 8 条，适合画投影垂线、交线或轨迹） |
| `points` | `object \| object[]` | — | 3D 空间特征点 `{ x, y, z, color?, size?, label? }`（≤ 16 个，适合标注切点、极值点） |
| `x`, `y` | `[min, max]` | `[-5, 5]` | 显式曲面的采样区间，支持 `"pi/2"` 等常量表达式 |
| `zRange` | `[min, max]` | 自动 | 固定 Z 轴色带与坐标框范围；省略时自动过滤奇点尖峰，并在含参数滑块时锁定包络量纲防止跳动 |
| `params` | `Record<string, ...>` | `{}` | 参数滑块定义，支持 `[min, max, value?]` 或 `{ min, max, value?, step? }`（≤ 6 个） |
| `resolution` | `number` | `80` | 全局网格细分度（`10`–`200`）；微元贴片可在各自曲面内单独写 `resolution: 6` |
| `style` | `string` | 跟随设置 | 视觉风格预设（见下表） |
| `colormap` | `string` | 跟随风格 | 色带：`fresh` / `ocean` / `sunset` / `viridis` / `coolwarm` / `plasma` / `ink` |
| `opacity` | `number` | 单面 `1` / 多面 `0.8` | 主显式曲面透明度（`0.05`–`1`），便于透视观察切平面或底面投影 |
| `wireframe` | `boolean` | `false` | 是否加密显示等参网格线（无三角剖分对角线干扰，也可在工具栏直接切换） |
| `view` | `{ yaw, pitch, distance }` | `{-45, 30, 2.6}` | 相机方位角（度）、俯仰角（`-89`～`89`）、归一化距离（`1.2`–`10`） |
| `height` | `number` | `420` | 舞台高度（`200`–`1200` 像素） |
| `title` | `string` | `null` | 标题（≤ 100 字符） |

---

## 视觉风格预设

默认使用 `fresh`（清新薄荷），可以在插件设置里改全局默认值，也可以在单张图右上角下拉框切换后点「保存」写回代码块：

| `style` 值 | 名称 | 2D 曲线特征 | 默认 3D 色带 | 适用场景 |
| --- | --- | --- | --- | --- |
| `fresh` | 清新薄荷（默认） | 天青 / 翠绿 / 珊瑚红，带柔和描边光晕 | `fresh`（深蓝→青绿→柔黄） | 日常笔记、讲义演示 |
| `ocean` | 蔚蓝深海 | 深海蓝 / 青色 / 靛蓝冷色系 | `ocean` | 波动方程、流场、复变函数 |
| `sunset` | 暖霞柔光 | 玫瑰红 / 琥珀橙 / 紫罗兰暖色系 | `sunset` | 能量分布、热力学、势能面 |
| `academic` | 经典学术 | Okabe-Ito 色盲友好调色板，无光晕锐利线条 | `viridis` | 论文草稿、打印或导出 PDF |
| `monochrome` | 极简墨韵 | 石墨灰阶 + 单点冰蓝强调，带细密等高网格 | `ink` | 几何结构、线框分析 |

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

或者用 YAML 引用 Vault 里的文件并控制网络策略：

````markdown
```fastviz-html
src: visualizations/pendulum.html
title: 双摆相空间
height: auto
network: none
```
````

### 沙箱机制与内置 `window.fastviz` SDK

- iframe 固定为 `sandbox="allow-scripts"`（**不**含 `allow-same-origin`），内部脚本无法读取外层 Obsidian DOM、本地文件或 Node/Electron API。
- `network: none` 时注入严格 CSP（`default-src 'none'`），完全断网；`network: cdn` 时仅放行 `unpkg.com`、`cdn.jsdelivr.net`、`cdnjs.cloudflare.com`、`esm.sh` 的 HTTPS 资源。
- 宿主会自动注入轻量 SDK：
  - 自动在 `:root` 上同步 Obsidian 当前主题的 CSS 变量：`--bg`、`--fg`、`--muted`、`--grid`、`--accent`、`--font`，以及 `data-theme="light|dark"`。
  - 沙箱滚出视口时自动拦截 `requestAnimationFrame` 暂停动画，重新进入视口后恢复。
  - 也可在脚本中主动调用 `window.fastviz.onTheme(cb)`、`window.fastviz.onVisibility(cb)`、`window.fastviz.setHeight(px)`。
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
