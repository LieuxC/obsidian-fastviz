# 决策记录

## D00：ESLint 配置入口

规格以 `.eslintrc.cjs` 描述 ESLint 配置。当前依赖为 ESLint 10，它只读取 flat config，因此保留 `.eslintrc.cjs` 作为配置模块，并通过 `eslint.config.mjs` 加载；目录边界规则按 flat config 的 `files` 范围配置。这样可以使用当前稳定版并保持 `npm run lint` 可执行。

## D01：零刻度文本

§12.8 的 `formatTick` 示例实现会将 `formatTick(-0.0000001, 0.5)` 格式为 `"0.0"`，但 T01 验收明确要求结果为 `"0"`。实现遵循验收结果：正零和负零都输出 `"0"`。

## D02：表达式白名单属性检查

§6.7 要求白名单查询使用 `Object.hasOwn`，以拒绝 `constructor`、`__proto__` 等继承属性。该 API 的 TypeScript 类型定义属于 ES2022，因此将 `tsconfig.json` 的库类型从 ES2020 调整为 ES2022；编译目标仍为 ES2020。

## D03：多套视觉预设与默认清新配色（`style` / `colormap` 扩展）

原规格仅内置 `viridis`、`coolwarm` 两种 3D 色带与单一 2D 折线调色板，默认观感偏陈旧。现扩展如下（保持向后兼容）：

- 在 `plot` 与 `plot3d` 的 L2 配置中新增可选键 `style`，支持 `fresh`（默认，清新薄荷）、`ocean`（蔚蓝深海）、`sunset`（暖霞柔光）、`academic`（经典学术，Okabe-Ito 色盲友好调色板 + `viridis`）、`monochrome`（极简墨韵）。
- 插件设置新增 `defaultPlotStyle`（默认 `"fresh"`），支持全局切换默认图表风格，工具栏也支持单图即时预览与保存。
- `colormap` 保留 `viridis`、`coolwarm` 全部色标不变，新增 `fresh`、`ocean`、`sunset`、`plasma`、`ink`；未显式写 `colormap` 时自动跟随当前 `style` 的默认色带。

## D04：3D 坐标框与曲面绘制采用底部基准网格及统一 `zRange`

- 原 12 条满框线会遮挡曲面正面。现改为 `z = -0.7` 底部坐标网格 + 背面辅助立柱 + 单侧主 Z 轴刻度，正面视野无遮挡，并在 WebGL 与 Canvas 2D 软件渲染器中保持一致。
- 修正 3D 坐标框高度映射：统一使用 `SurfaceData.zRange`（而非原始 `bounds.z`）构建 `BoxTransform` 与静态投影，解决常值平面（如 `z = 0`）退化及奇点尖峰挤压主体曲面的问题。

## D05：交互体验升级（方向指示器、十字准星吸附、参数自动演示与 2D 视图保存）

- **3D 舞台 HUD**：右上角增加可交互 SVG 三维轴向指示器（实时投影 X/Y/Z 轴向，点击轴端或 `ISO`/`XY`/`XZ` 快速对齐视角）与右下角 Z 值域色标条。
- **2D 舞台交互**：增加次级网格线、多曲线图例显隐开关、`1:1` 等比例坐标按钮，以及悬停十字准星与曲线精确求值吸附读数；纯参数曲线（未显式写 `x` 范围时）自动适配初始 X 视野，避免横向压缩。
- **参数滑块与保存**：参数栏增加基于 `FrameScheduler` 的往复播放按钮（无空闲帧循环，手动拖拽或卸载时立即停止）与数值直接输入框；`plot` 代码块同样支持将缩放后的视野、参数和风格写回源码。

## D06：模块依赖边界收敛（`ThemeSource`）

`src/core/state/timeline.ts` 不再反向引用 `src/templates/pipeline/schema.ts`，`src/templates/pipeline/*` 改为依赖 `src/core/types.ts` 中的纯接口 `ThemeSource`，并在 `.eslintrc.cjs` 中收紧跨层级相对路径匹配（`**/obsidian/*` 等），确保 `core`、`render`、`sandbox`、`templates` 边界由静态检查严格闭环。

## D07：3D 多曲面微积分场景增强（分层着色、自适应等参网格、空间曲线与特征点、稳定参数包络）

针对多曲面几何演示（如主曲面叠加切平面微元、定义域投影块）暴露出的视觉混淆与 Z-fighting 问题，在保持 L1/L2 原语法完全兼容的前提下做如下扩展：

- **单曲面与多曲面外观增强**：`plot3d` 顶层新增可选 `opacity`；`z`（对象形式 `{ expr, ... }`）与 `parametric` 曲面项支持可选 `color`（`#RGB`、`#RRGGBB`、`colormap` 或语义色名 `sky`、`teal`、`emerald`、`amber`、`rose` 等）、`opacity`、`wireframe`、`resolution`（`2`–`200`）与 `label`。未手动配置时，多曲面场景默认对主曲面启用 `0.8` 半透明渐变，对次级贴片自动分配高对比强调色、锐利外边界轮廓及分层 `polygonOffset` / `renderOrder`，消除相切处的深度闪烁并提供左上角图例显隐开关。
- **自适应无斜杠等参线框**：将原先基于三角剖分的 `MeshBasicMaterial({ wireframe: true })` 替换为无对角线的 `(u, v)` 等参网格线 `LineSegments`，并根据曲面在归一化盒内的几何尺度自适应抽稀网格线数，避免小尺寸微元贴片在高采样率下糊成黑斑。
- **3D 空间曲线与特征点**：`plot3d` 新增可选 `curves`（`{ x, y, z, t, color?, dashed?, width?, label? }`）与 `points`（`{ x, y, z, color?, size?, label? }`），用于绘制投影垂线、空间轨迹及切点标记，并在 WebGL 与 Canvas 2D 静态渲染器中同步支持。
- **参数包络稳定 `zRange` 与交互保活**：未显式指定 `zRange` 且含参数滑块时，初始化阶段对代表性参数极值做低分辨率探测以锁定交互过程中的 `zRange` 量纲；同时在参数控制栏交互期间自动激活并保活 WebGL 上下文。

## D08：`plot` / `plot3d` 通用数学原语与交互辅助（Step 1）

在保持原有 L1/L2 语法与序列化往返（`serialize.ts`）完全兼容的前提下，为 `plot` 与 `plot3d` 补齐面向线性代数、向量微积分与教学演示的基础几何/读数原语：

- **2D 与 3D 向量箭头（`vectors`）**：`plot` 与 `plot3d` 均新增 `vectors`（最多 32 个，`{ x?, y?, (z?,) dx, dy, (dz?,) color?, width?, dashed?, label? }`，起点省略时默认为 `"0"`）。`plot3d` 的向量在 WebGL（`LineSegments` 杆身 + `ConeGeometry` 箭头 + `CanvasTexture` 标签）与 `surfacePainter.ts` Canvas 2D 静态回退渲染器中保持同步渲染一致。
- **2D 特征点与无曲面/无曲线场景（`points`）**：`plot` 新增 `points`（最多 32 个，`{ x, y, color?, size?, label? }`）。同时放宽 L2 场景非空校验：`plot` 允许仅由 `vectors`/`points` 构成无曲线图，`plot3d` 允许仅由 `curves`/`points`/`vectors` 构成无曲面空间场景，并通过共享边界函数 `resolvePlot3DBounds` 与 `automaticPlot2DXRange`/`YRange` 自动适配坐标轴范围。
- **参数预设按钮与只读标量读数栏（`params.presets`、`readout`）**：`plot` 与 `plot3d` 的 `params`（最多 6 个数值滑块）新增可选 `presets`（数组或键值映射，最多 12 个快捷按钮，点击停止自动播放并批量应用参数）；新增顶层 `readout`（最多 8 项，支持对象、数组或标签-表达式映射，`precision` 支持 `0`–`8`），在舞台与参数栏之间以只读 `.fastviz-readout-bar` 实时求值显示。
- **有意排除项**：本迭代不在 `plot`（2D）中引入 `polygons`（显式拒绝为 `CONFIG_UNKNOWN_KEY`），且 `plot`/`plot3d` 的 `params` 仅保留数值滑块与 `presets`，不引入 `type: boolean`（`param` 对象含 `type` 键按 `CONFIG_UNKNOWN_KEY` 拒绝），以避免与数学表达式求值器符号体系混淆并控制配置复杂度。

## D09：`fastviz-html` 参数化微组件运行时（Step 2）

将 `fastviz-html` 从静态展示沙箱升级为可配置、可联动、可热重载的轻量微组件运行时：

- **静态配置注入（`props`）**：YAML 模式新增 `props` 普通对象，递归校验可 JSON 序列化性并限制序列化后 UTF-8 体积不超过 64 KB（65,536 字节）；通过启动引导 JSON 注入沙箱并在 `<body>` 脚本执行前暴露为 `window.fastviz.props`。
- **混合参数控制栏（`params`）**：最多支持 12 个参数与 12 个 `presets`，复用宿主 `src/render/ui/paramControls.ts`（`createSandboxParamControls`），同时支持与 `plot`/`plot3d` 同构的数值滑块（含 `presets` 与 `▶` 自动播放）及布尔开关（`type: boolean`）。参数变更通过 `postMessage`（`fastviz:params`）实时推送至沙箱内的 `window.fastviz.onParams(cb)`，并在视图卸载、滚出视口或销毁时保留 `paramValues` 且立即停止 `▶` 自动播放，避免后台空转。
- **风格调色盘与轻量 UI 样式（`style`、`ui`）**：复用 `src/render/styles.ts` 的 5 套预设（`fresh`/`ocean`/`sunset`/`academic`/`monochrome`），通过 `getSandboxStylePalette` 计算具体颜色值并向沙箱注入完整 CSS 变量（`--fv-c1`–`--fv-c6`、`--fv-panel`、`--fv-border`、`--fv-surface` 等）。新增 `ui: true` 开关（默认 `false`），启用时自动注入零冲突的 `.fv-*` 基础控件样式（`.fv-root`、`.fv-card`、`.fv-panel`、`.fv-btn`、`.fv-input`、`.fv-range` 等）。
- **SDK 与 CSS 变量双向兼容**：统一 `README.md` 与 `src/sandbox/sdkSource.ts` 的命名分歧，同时向 `:root` 写入 `--fv-bg`/`--fv-text`/`--fv-muted`/`--fv-grid`/`--fv-accent`/`--fv-font` 与短别名 `--bg`/`--fg`/`--muted`/`--grid`/`--accent`/`--font`，同步设置 `data-fastviz-theme` 与 `data-theme`（以及 `data-fastviz-style`）；`window.fastviz` 完整提供 `props`、`params`、`style`、`theme`、`suspended`、`onParams`、`onTheme`（含 `CustomEvent("fastviz:theme")`）、`onVisibility`、`setHeight`、`onSuspend`、`onResume`。
- **外部 HTML 热重载与写回边界**：参照 `pipeline-schedule` 的监听模型，当 `src` 引用的 Vault 内 `.html`/`.htm` 文件被修改时，经 300 ms 防抖自动重读并更新 `srcdoc`，同时保留宿主当前的 `paramValues`（读取失败时渲染错误卡片并保留监听器以便后续编辑自动恢复）。本迭代有意不为 `fastviz-html` 增加「保存参数写回源码」功能，工具栏仅保留「重新加载」。

## D10：3D 质感体系（`finish`）、GPU 等高线、底面投影与液态玻璃「外观」浮层

将 3D 曲面渲染从单一 Phong 塑料材质演进为“配色（`style`）× 质感（`finish`）× 空间辅助（`contours` / `floorProjection` / `wireframe`）”正交可组合体系，同时保持零新增第三方依赖与软件渲染兜底一致：

- **5 套 3D 表面质感（`finish`）**：`plot3d` 新增可选字段 `finish`（`standard` / `glass` / `clay` / `editorial` / `holo`，插件设置支持 `defaultPlot3DFinish` 默认值）。在 `src/render/three/materials3d.ts` 中分别以轻量单遍 GLSL 着色器或程序化 Canvas MatCap 贴图实现：液态玻璃（菲涅尔边缘通透高光 + 轻薄膜色散 + 清漆高光）、雕塑陶瓷（256×256 程序化工作室 MatCap）、科学插画（Gooch 冷暖色调 + 轮廓墨线）与全息微光（半透深底 + 边缘微光等高环）；无重型屏幕空间折射渲染目标，零外部图片资源。
- **曲面等高线（`contours`）与底面等高线投影（`floorProjection`）**：为曲面几何体附加归一化高度属性 `aHeight`，在片元着色器内用 `fwidth` 实时绘制屏幕空间抗锯齿主/次等高线；`floorProjection: true` 时在 `z = -0.694` 底部参考面同步渲染半透明色彩与等高线投影，并与图例显隐及参数滑块实时联动。
- **Canvas 2D 静态兜底同步**：`src/render/software/surfacePainter.ts` 同步支持全部 5 种质感着色、面片等高线切分与底面投影，确保未激活预览、快照切换与 PDF 导出观感一致；`liveSnapshot` 缓存键同步纳入 `finish`、`contours` 与 `floorProjection`。
- **单入口「外观 ▾」液态玻璃面板**：`src/render/ui/toolbar.ts` 将原配色下拉框与 3D 网格按钮整合为一颗带色点预览的「外观 ▾」按钮，点击弹出 `backdrop-filter: blur(18px)` 磨砂面板，支持不关闭浮层连续试配配色、质感与空间辅助，并可通过「保存」将非默认项精简写回 YAML。

## D11：`plot3d` 轻量 `implicit` 等值面与 3D 着色器色彩空间校准

面向凝聚态物理（费米面）、量子化学（原子/分子轨道正负相位）与微分几何（极小曲面）等无法表示为显式 $z=f(x,y)$ 或闭式参数方程的三维标量场，在 `plot3d` 中零破坏地引入轻量 `implicit` 原语，并同步校准全部 3D 着色器特效：

- **隐式等值面（`implicit`）**：`plot3d` L2 模式新增可选键 `implicit`（支持简写字符串含 `F(x,y,z) = c` 等式或 `{ expr, iso?, color?, opacity?, resolution?, wireframe?, label? }`，与 `z`/`parametric` 共享 `maxSurfaces = 4` 上限；未写 `zRange` 时自动沿用 `x` 范围或 `[-5, 5]`）。
- **无裂缝体素提取与平滑法线**：`src/core/sampling/marchingCubes.ts` 采用 6-四面体 Kuhn 分解提取水密无拓扑歧义三角网格，以三维标量场中心差分梯度计算平滑法线并做逆转置盒缩放校准；默认体素分辨率 `28`（硬上限 `48`，滑块拖拽期间自动降至 `18` 保持 60fps）；开启 `wireframe` 时显示淡雅三角线框，开启 `floorProjection` 时默认跳过隐式封闭壳体以避免压扁重叠；`surfacePainter.ts` 同步提供三角形深度排序静态兜底。
- **3D 特效色彩空间与过曝校准**：统一通过 `colorToSrgbVec3` 向自定义 GLSL `ShaderMaterial` 传入精确 sRGB uniform；`clay` MatCap 纹理改用 `THREE.NoColorSpace` 消除双伽马压暗；重做 `glass` 与浅色模式 `holo` 为能量守恒混合并区分 `gl_FrontFacing` 内外壁，消除碗状曲面过曝发白；为 `computeContourMask` 增加平坦区梯度淡出与过密抗混叠衰减，并校准 `standard` 等高线明度与 `editorial` 斜面边缘阈值。
