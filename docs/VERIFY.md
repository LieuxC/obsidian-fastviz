# 验收记录

## T00 项目骨架

- `npm run build`：通过；`tsc --noEmit` 通过，生产构建生成约 1 KB 的 `main.js`。
- `npm run test`：通过；当前尚无测试文件，Vitest 按 `passWithNoTests` 成功退出。
- `npm run lint`：通过。
- Obsidian 手动验收：通过；Obsidian 1.15.0 在 `test-vault` 中启用 FastViz v0.1.0，开发者控制台出现 `[FastViz] loaded`，未见插件错误。

## T01 基础工具

- `npm run build`：通过；生成约 1 KB 的 `main.js`。
- `npm run test`：通过；2 个测试文件、9 项测试通过。
- `npm run lint`：通过。
- 验收样例：`niceTicks(0, 10, 5)` 返回 step 2 与 `[0, 2, 4, 6, 8, 10]`；`niceTicks(-3.14, 3.14, 5)` 返回 step 1；`formatTick(-0.0000001, 0.5)` 返回 `"0"`。

## T02 表达式引擎

- `npm run build`：通过；生成约 1 KB 的 `main.js`。
- `npm run test`：通过；3 个测试文件、28 项测试通过，包含 §6.7 语法、白名单、复杂度和长度边界用例。
- `npm run lint`：通过。
- 性能验收：`x^2 + y^2` 在 40,000 个点上求值耗时 1.60 ms（Vitest 单次测量，非断言）。
- 对象原型属性验收：`constructor`、`__proto__`、`toString` 均不会作为变量或函数通过白名单检查。

## T03 3D 配置解析

- `npm run build`：通过；生成约 1 KB 的 `main.js`。
- `npm run test`：通过；4 个测试文件、36 项测试通过，包含 §7.6 的 L1/L2 解析、范围、参数、错误上下文和序列化验收。
- `npm run lint`：通过。
- 配置测试使用注入的 YAML 假解析器，没有新增依赖；L2 文本保留 YAML 缩进，注释行和空行会在交给解析器前移除。

## T04 3D 采样

- `npm run build`：通过；生成约 1 KB 的 `main.js`。
- `npm run test`：通过；5 个测试文件、45 项测试通过，覆盖显式/参数曲面采样、尖刺裁剪、共享 zRange、自动值域及分辨率上限。
- `npm run lint`：通过。
- `finalizeSurfaces` 会复制采样缓冲区，再按共享值域裁剪无效顶点；输入采样结果保持不变。

## T05 运行时服务

- `npm run build`：通过；`tsc --noEmit` 通过，生产构建成功。
- `npm run test`：通过；7 个测试文件、60 项测试通过，包含 ContextPool、FrameScheduler、ResourceBag、VisibilityManager 与 Diagnostics 用例。
- `npm run lint`：通过。
- 尚无 SnapshotStore 实现；按 T05 任务说明，`tests/core/store.test.ts` 推迟到 T17。

## T06 主题、色带、设置

- `npm run build`：通过；生产构建生成约 14 KB 的 `main.js`。
- `npm run test`：通过；9 个测试文件、66 项测试通过，覆盖色带采样、主题变量读取与去重通知、设置默认值/范围归一化及九项设置控件。
- `npm run lint`：通过。
- `main.ts` 已加载并持久化设置、注册设置页，并创建调度器、可见性管理器、WebGL/沙箱上下文池、诊断器和主题观察器；调整池上限会立即调用 `setMax`。

## T07 3D 静态渲染与错误卡片

- `npm run build`：通过；`tsc --noEmit` 通过，生产构建生成约 47 KB 的 `main.js`。
- `npm run lint`：通过。
- 软件渲染耗时：4 个 48×48 单元曲面、800×420 画布、DPR 2，3 次预热后测 9 次，中位数 6.09 ms（Node.js 下使用 no-op Canvas 2D 上下文，包含几何投影、排序、取色和绘制调用开销，不包含浏览器原生 Canvas 栅格化）。
- T07 未新增或运行测试；T06 的 66 项既有测试未在本任务中重跑。未进行 Obsidian 手动验收：规格中引用的 `01 基础3D.md`、`03 错误输入.md` 验收笔记不在当前工作区。
- `plot3d` 代码块同步解析、采样并生成 Canvas 2D 静态层；无效网格顶点会跳过相邻面，保留奇点孔洞。解析/采样错误使用安全文本节点显示错误卡片，主题变化会重绘静态层，卸载时释放主题订阅并回收实例计数。

## T08 实例缓存

- `npm run build`：通过；`tsc --noEmit` 通过，生产构建生成约 52 KB 的 `main.js`。
- `npm run lint`：通过；检查范围包含 `src/` 与 `obsidian/` 下的 TypeScript 文件。
- T08 完成时未运行测试；T09 验证中补充了实例缓存测试，当前全套 75 项测试通过。未进行 Obsidian Live Preview 手动验收：规格引用的验收笔记不在当前工作区。
- 按笔记路径与规范化源码哈希缓存 3D 模型；重复代码块使用 FIFO 队列。默认 10 秒 TTL、最多 50 个模型，支持更新现有缓存计时；驱逐/插件卸载会释放快照并同步 `cachedModels`。开发构建只在新采样时输出 `[FastViz] sample <key>`。

## T09 WebGL 视图与状态机

- `npm run build`：通过；`tsc --noEmit` 通过，生产构建生成约 823 KB 的 `main.js`（低于 1.5 MB 预算）。
- `npm run test`：通过；12 个测试文件、75 项测试通过，新增缓存 FIFO/TTL/淘汰测试、延迟 Three.js 加载测试及曲面几何测试。
- `npm run lint`：通过；检查 `src/` 与 `obsidian/` 下的 TypeScript 文件。
- `loadThree.ts` 是唯一包含 Three.js 运行时动态导入的位置；控制器按可见性/用户意图申请上下文租约，使用 OrbitControls 按需绘制，离开可视区或空闲后释放并尝试同步保存最后一帧。
- `test-vault/01 基础3D.md` 手动交互：拖动可旋转；未点击时滚轮滚动页面，点击画布后滚轮缩放；双击和“重置视图”按钮均恢复默认视角。旋转后将图表滚出视口再滚回，静态层保留了离屏前的相机角度。
- 平移由 OrbitControls 默认配置启用（`enablePan = true`，右键映射到 `PAN`，见 `node_modules/three/examples/jsm/controls/OrbitControls.js`）；本轮未手动验证右键拖动。
- V1、V2、V6 的长笔记、启动和延迟加载验收见 T14 汇总记录。

## T10 参数滑块与工具栏

- `npm run build`：通过；生产构建生成约 828 KB 的 `main.js`。
- `npm run test`：通过；13 个测试文件、76 项测试通过，新增参数化模型重采样用例。
- `npm run lint`：通过；检查 `src/` 与 `obsidian/` 下的 TypeScript 文件。
- 参数 `input` 事件由 FrameScheduler 合帧后用预览分辨率重采样，`change` 事件提交完整分辨率；工具栏已接入视图重置和 PNG 导出到 Vault 附件路径。
- 手动验收：“重置视图”将已旋转的首图恢复默认相机；“导出 PNG”显示导出成功提示，文件 `test-vault/01 基础3D-fastviz-0f82695e.png` 出现在 Vault 文件列表中（217,102 字节）。V8 滑块验收见 T14 汇总记录。

## T11 保存视图

- `npm run build`：通过；生产构建生成约 832 KB 的 `main.js`。
- `npm run test`：通过；14 个测试文件、79 项测试通过，新增保存视图代码块替换测试。
- `npm run lint`：通过。
- 工具栏“保存视图”把当前相机与参数值序列化为 YAML，并通过 `vault.process` 校验代码块围栏及原始源码后再替换；校验失败不改写笔记并显示提示。纯替换函数覆盖了围栏不匹配、源码变化、嵌套缩进和 CRLF。
- 手动验收：在隔离 `test-vault` 的参数曲面上旋转视角、调整参数并点击“保存视图”，显示“已保存视图”；关闭并重开笔记后，参数值与相机角度恢复一致。
- 新增 `tests/obsidian/saveViewService.test.ts`：模拟代码块在保存前被并发改写，验证服务返回失败、显示“代码块已被修改，未保存，请重试”，且原文不变。替换函数测试也覆盖源码不匹配。
- 手动尝试通过外部改文件触发冲突时，Obsidian 自动刷新了打开的图表，点击保存后显示“已保存视图”；因此没有在 UI 中复现“旧渲染未刷新时保存”的竞态。隔离夹具 `test-vault/06 保存视图冲突.md` 已恢复到干净初始内容，供复测。

## T12 打印与 PDF 导出

- `npm run build`、`npm run test`、`npm run lint`：通过；最终构建 `main.js` 约 849 KB，17 个测试文件、88 项测试通过。
- V7：在隔离 `test-vault` 导出规格中的四图 `01 基础3D.md`。PDF 为 Letter、3 页；第 1 页有基础曲面，第 2 页有“衰减波”和“圆环面”，第 3 页有倒数曲面；四图均有图像，没有空白图卡。
- Canvas 2D 静态层在 PDF 中可见，无需转成 data URL 图片。打印 CSS 对 `.fastviz` 和 `.fastviz-stage` 使用避免分页规则。
- `.print` 运行时选择器：在 PDF 导出保存面板仍打开时，用 DevTools Elements 搜索 `.print` 显示 `0 of 0`；所选 `.fastviz.fastviz-plot3d` 节点位于普通 Live Preview 的 `block-language-plot3d` 内，DOM 中没有 `.print` 祖先，因此 `isPrintContext(containerEl)` 对该导出路径返回 `false`。Canvas 2D 静态层仍通过打印样式进入 PDF，四张图和分页均正常。该判断分支在此 Obsidian 导出路径下不会阻止控制器注册，理论上可能多创建一次 WebGL；依据 §11.4，这不影响 PDF 正确性或 P0 验收。

## T13 沙箱 HTML

- 沙箱 iframe 自动化用例通过：只授予 `allow-scripts`，`referrerpolicy` 为 `no-referrer`；srcdoc、CSP、SDK 和原始 HTML 结尾均通过测试。
- 手动安全验证：`04 沙箱HTML.md` 中 `typeof require` 显示 `undefined`；访问 `parent.document` 显示“外层隔离OK”；`network: none` 下 fetch 显示“网络被拒OK”；点击“发送伪造 resize”后 iframe 高度保持不变。
- Three.js 立方体在 Obsidian 中连续旋转；滚出视口后等待 16 秒再返回，显示离屏前姿态的静态快照。SDK 在暂停时把后续 `requestAnimationFrame` 回调排队，预期动画停止；本次未记录 CPU 数值。

## T14 P0 总验收（V1–V10、S1–S12 通过；T12 `.print` 结果已确认）

最终静态检查与自动化结果：`npm run build`（849 KB）、`npm run test`（18 个文件、89 项通过）、`npm run lint` 全部通过。以下手动验收均在隔离的 `test-vault` 中执行。

| 项目 | 当前结果 | 记录 |
|---|---|---|
| V1 长笔记 Reading View | 通过 | 20 个图块从头滚到底再回顶部均可见；`liveContexts` 最高观察值 2，设置上限为 4；未见空白图或 “Too many active WebGL contexts” 警告。 |
| V2 长笔记 Live Preview | 通过 | 清空开发者控制台后进入再离开代码块，没有新增 sample 日志。 |
| V3 20 次开关笔记 | 通过 | 最后关闭笔记并等待 16 秒，instances、liveContexts、liveSandboxes、cachedModels、listeners、timers、observers、geometries、textures 均为 0。 |
| V4 5 图输入 1 分钟 | 通过 | 在 5 图笔记中连续输入 60 字符约 61 秒，无主观卡顿。Performance trace 共 99.022 秒，按 ≥15 ms 筛选后唯一一项 70.456 ms `Evaluate Script` 从 trace 起始 0.388 ms 处开始，子项为 68.905 ms `Profiling Overhead`，早于输入；输入区间内没有观察到本插件造成的 >50 ms 长任务。 |
| V5 软件渲染耗时 | 通过 | 4 个 48×48 单元曲面、800×420 画布、DPR 2，3 次预热后测 9 次，中位数 6.09 ms；测量不含浏览器原生 Canvas 栅格化。 |
| V6 启动耗时/延迟加载 | 通过 | 控制台 onload 日志为 1.30 ms 与 1.40 ms；Three.js 由首次激活路径动态加载，自动化延迟加载测试通过。 |
| V7 PDF 导出 | 通过 | 参见 T12；四个图位置均有静态图像，3 页分页无空白图卡。 |
| V8 参数滑块 | 通过 | 在阅读视图中拖动参数 `a`，值从 0.992 变为 1.766；松手后显示最终值且曲面更新。点击和键盘输入也能改变参数。 |
| V9 主题切换 | 通过（P0 3D） | 浅色/深色主题切换后 3D 坐标轴、刻度和曲面仍清晰；2D 部分按规格留到 P1。 |
| V10 弹出窗口 | 通过 | 弹出后图表可激活、旋转和交互；关闭窗口并等待后，在新空白标签页诊断显示 instances、liveContexts、liveSandboxes、cachedModels、listeners、timers、observers、geometries、textures 全为 0。 |

安全清单状态：S1 无动态代码执行及不安全 DOM 写入；S2/S3 表达式原型属性与复杂度限制由测试覆盖；S4 采样硬上限在采样器中实际执行；S5 iframe 属性测试通过；S6–S8 手动验证通过；S9 代码含 HTML 2 MiB 上限和缓存 50 项上限（边界值未单独做自动化用例）；S10 错误输入按纯文本显示；S11 Vault 写入点只有保存视图 `vault.process` 与 PNG `vault.createBinary`；S12 多个错误代码块之后的有效图仍正常显示。

P0 场景 V1–V10 与安全清单 S1–S12 均已通过。T12 的 PDF 静态图像和分页验收已通过；运行时确认该 Obsidian 导出路径没有 `.print` 祖先，辅助判断返回 `false`。按照 §11.4 的说明，这只可能造成多余的 WebGL 激活，不影响静态打印结果，因此不阻塞 T14 P0 总验收。

T09 平移手势由 OrbitControls 默认设置启用，但本轮未手工右键拖动；T11 并发冲突分支由服务集成测试验证，手工外部改文件时 Obsidian 自动刷新，未能复现旧渲染状态下点击保存。以上记录不影响 V1–V10 与 S1–S12 的 P0 结果。

## T15 2D 采样

- `npm run build`、`npm run test`、`npm run lint`：通过；P1 最终全套测试结果见 T16。
- `sampleFunction2D` 对显式函数做有界自适应采样，在定义域边界和跳跃处插入 NaN 断点；参数曲线按 1024 个 t 样本采样，并在相邻点距离超过视图对角线一半时断开。
- 自动验收覆盖 `sqrt(x)` 在定义域边界附近、`tan(x)` 渐近线、`1/x` 零点断线以及参数曲线采样。

## T16 2D 配置与视图

- 最终检查：`npm run build`、`npm run test -- --reporter=dot`、`npm run lint` 全部通过；18 个测试文件、97 项测试通过，生产构建生成约 870 KB 的 `main.js`。
- 已接入 L1/L2 `plot` 配置、最多 8 条显式/参数曲线、参数控件、缓存、SVG 网格/坐标轴/曲线和 PNG 导出；平移、点击后滚轮缩放、双击重置及参数更新会排队重采样。
- `test-vault/05 2D函数.md` 包含 `tan(x)`、`1/x`、`sqrt(x)`、`floor(x)`、多曲线参数滑块和李萨如参数曲线。
- Obsidian 手动验收未确认：已将构建产物同步到隔离 `test-vault` 并重载插件，控制台出现 `[FastViz] loaded`，但笔记中的 `plot` 代码块仍显示原始源码；因此尚未确认图形显示、平移缩放、主题切换和 PDF 矢量导出。需在 Obsidian 中排查代码块处理器未替换源码的问题后复测。
