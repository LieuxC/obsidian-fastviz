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
