import type { Plot3DFinish, PlotStyle, ReferenceIntegralStatus, RiemannMethod } from "./types";

export type Locale = "zh" | "en";

export interface UiStrings {
  readonly locale: Locale;
  readonly chartNames: {
    readonly plot: string;
    readonly plot3d: string;
    readonly template: string;
  };
  readonly toolbar: {
    readonly appearance: string;
    appearanceAria(chartLabel: string): string;
    appearanceDialogAria(chartLabel: string): string;
    appearanceTitle(styleLabel: string, finishLabel?: string): string;
    readonly paletteSection: string;
    paletteAria(label: string): string;
    readonly finishSection: string;
    finishAria(label: string): string;
    readonly aidsSection: string;
    readonly contours: string;
    readonly contoursAria: string;
    readonly floorProjection: string;
    readonly floorProjectionAria: string;
    readonly floorUnavailable: Readonly<Record<"no-surface" | "all-hidden" | "mesh-only" | "flat-surface" | "secondary-solid-only", string>>;
    readonly wireframe: string;
    readonly wireframeAria: string;
    readonly aspect1to1: string;
    readonly aspect1to1Aria: string;
    readonly reset: string;
    resetAria(chartLabel: string): string;
    readonly copy: string;
    copyAria(chartLabel: string): string;
    readonly exportPng: string;
    exportPngAria(chartLabel: string): string;
    readonly exportAnnotatedPng: string;
    exportAnnotatedPngAria(chartLabel: string): string;
    readonly save: string;
    readonly saveAria: string;
    readonly more: string;
    moreAria(chartLabel: string): string;
    moreMenuAria(chartLabel: string): string;
    readonly help: string;
    helpAria(chartLabel: string): string;
  };
  readonly styles: Readonly<Record<PlotStyle, string>>;
  readonly styleShortLabels: Readonly<Record<PlotStyle, string>>;
  readonly finishes: Readonly<Record<Plot3DFinish, string>>;
  readonly finishDescriptions: Readonly<Record<Plot3DFinish, string>>;
  readonly hud: {
    readonly zoomIn: string;
    readonly zoomOut: string;
    readonly hint2dDefault: string;
    readonly hint3dDefault: string;
    readonly hintZoomEnabled: string;
    fillBoundAmbiguousRef(field: string, value: number, curveExpr: string): string;
    fillBoundAmbiguousConstant(field: string, value: number): string;
    readonly gizmoAria: string;
    gizmoAxisAria(label: string): string;
    readonly isoView: string;
    readonly xyView: string;
    readonly xzView: string;
    readonly toggleCurveShow: string;
    readonly toggleCurveHide: string;
    readonly toggleSurface: string;
    readonly staticPreview: string;
  };
  readonly errorCard: {
    readonly prefix: string;
    readonly categories: {
      readonly expr: string;
      readonly config: string;
      readonly file: string;
      readonly data: string;
      readonly internal: string;
    };
    location(line?: number, column?: number): string;
    readonly hintPrefix: string;
    readonly sourceSummary: string;
  };
  readonly paramControls: {
    autoplayParam(name: string): string;
    paramValueAria(name: string): string;
  };
  readonly notices: {
    pngExported(path: string): string;
    pngExportDowngraded(path: string, scale: string): string;
    pngExportFailed(message: string): string;
    readonly pngCopied: string;
    pngCopyFallbackSaved(path: string): string;
    pngCopyFailed(message: string): string;
    readonly saveSuccess: string;
    readonly saveNoSection: string;
    readonly saveNoFile: string;
    readonly saveConflict: string;
    saveFailed(message: string): string;
  };
  readonly stepPlayer: {
    readonly prev: string;
    readonly play: string;
    readonly pause: string;
    readonly next: string;
    readonly speed: string;
    readonly speedAria: string;
    readonly sliderAria: string;
    stepCounter(current: number, total: number, title?: string): string;
  };
  readonly commands: {
    readonly showDiagnostics: string;
    readonly insertVisualization: string;
  };
  readonly pipelineDiagnostics: {
    bannerPrefix(issueCount: number): string;
    readonly incompleteData: string;
    cycleIssue(cycleIds: readonly string[], paths: readonly string[]): string;
    timingIssue(
      eventId: string,
      dependencyId: string,
      predecessorEnd: string,
      successorStart: string,
      overlapAmount: string,
      unit: string,
      path: string,
    ): string;
  };
  readonly pipeline: {
    readonly timelineTitle: string;
    readonly depLinesOn: string;
    readonly depLinesOff: string;
    readonly timelineAria: string;
    readonly timeSliderAria: string;
    readonly allDevices: string;
    readonly noDependencies: string;
    readonly detailIdle: string;
    readonly conflictTag: string;
  };
  readonly sandbox: {
    readonly reload: string;
    reloadAria(title: string): string;
    readonly retry: string;
    readonly loading: string;
    readonly placeholderHint: string;
    readonly resumePill: string;
    readonly offlineBadge: string;
    readonly networkBadge: string;
    readonly recoveryHint: string;
  };
  readonly savePreview: {
    readonly title: string;
    readonly subtitleL1: string;
    readonly subtitleComplex: string;
    readonly impactComments: string;
    readonly impactFormatting: string;
    readonly impactFields: string;
    readonly originalLabel: string;
    readonly candidateLabel: string;
    readonly confirmBtn: string;
    readonly cancelBtn: string;
    readonly copyBtn: string;
    readonly copiedNotice: string;
    readonly copyFailedNotice: string;
    readonly noPreviewNotice: string;
    readonly semanticInvalidNotice: string;
  };
  readonly riemann: {
    readonly sumLabel: string;
    readonly referenceLabel: string;
    readonly diffLabel: string;
    readonly cellsLabel: string;
    readonly methods: Readonly<Record<RiemannMethod, string>>;
    sumInvalidDomain: string;
    sumInvalidCells(valid: number, total: number): string;
    referenceUnavailable(status: Exclude<ReferenceIntegralStatus, "estimated">): string;
    cellsSummary(method: RiemannMethod, valid: number, total: number, domainText: string | null): string;
  };
  readonly venn: {
    eulerExactSubtitle(setCount: number): string;
    eulerApproxSubtitle(setCount: number): string;
    eulerSchematicSubtitle(setCount: number): string;
    eulerEmptySubtitle(setCount: number): string;
    vennSubtitle(setCount: number, regionCount: number): string;
    approxNotice(maxErrPct: string): string;
    readonly schematicNotice: string;
    readonly switchToSchematic: string;
    readonly switchToEuler: string;
    readonly regionTableHeading: string;
    readonly colRegion: string;
    readonly colCount: string;
    readonly colShare: string;
    readonly notDrawnBadge: string;
  };
  readonly implicitSampling: {
    readonly label2d: string;
    readonly label3d: string;
    partial2d(unresolvedEdges: number): string;
    partial3d(unresolvedEdges: number): string;
    readonly budgetExhausted2d: string;
    readonly budgetExhausted3d: string;
    readonly unresolved2d: string;
    readonly unresolved3d: string;
    readonly empty2d: string;
    readonly empty3d: string;
  };
}

const ZH_STRINGS: UiStrings = {
  locale: "zh",
  chartNames: {
    plot: "2D 函数图",
    plot3d: "3D 图",
    template: "交互视图",
  },
  toolbar: {
    appearance: "外观",
    appearanceAria: (chartLabel) => `调整${chartLabel}外观`,
    appearanceDialogAria: (chartLabel) => `${chartLabel}外观设置`,
    appearanceTitle: (styleLabel, finishLabel) => `外观设置：${styleLabel}${finishLabel ? ` · ${finishLabel}` : ""}`,
    paletteSection: "配色",
    paletteAria: (label) => `配色：${label}`,
    finishSection: "3D 质感",
    finishAria: (label) => `3D 质感：${label}`,
    aidsSection: "空间辅助",
    contours: "曲面等高线",
    contoursAria: "切换曲面等高线显示",
    floorProjection: "底面投影",
    floorProjectionAria: "切换底部等高线投影显示",
    floorUnavailable: {
      "no-surface": "当前无曲面可投影到底面",
      "all-hidden": "所有曲面已隐藏，恢复曲面后可开启底面投影",
      "mesh-only": "隐式三角网格暂不支持底面等高线投影",
      "flat-surface": "当前曲面高度近似常量，无可投影等高线",
      "secondary-solid-only": "仅剩次要纯色面，无高度色带面可投影",
    },
    wireframe: "参数网格",
    wireframeAria: "切换曲面参数网格线显示",
    aspect1to1: "1:1",
    aspect1to1Aria: "将 X 与 Y 坐标轴设为 1:1 等比例",
    reset: "重置",
    resetAria: (chartLabel) => `重置${chartLabel}视图`,
    copy: "复制",
    copyAria: (chartLabel) => `复制${chartLabel} PNG 到剪贴板`,
    exportPng: "导出",
    exportPngAria: (chartLabel) => `导出${chartLabel}为 PNG`,
    exportAnnotatedPng: "带说明导出",
    exportAnnotatedPngAria: (chartLabel) => `导出含标题与图例说明的${chartLabel} PNG`,
    save: "保存",
    saveAria: "将当前视图和参数写回代码块",
    more: "更多",
    moreAria: (chartLabel) => `${chartLabel}更多操作`,
    moreMenuAria: (chartLabel) => `${chartLabel}更多操作菜单`,
    help: "帮助",
    helpAria: (chartLabel) => `显示${chartLabel}操作提示`,
  },
  styles: {
    fresh: "清新薄荷",
    ocean: "蔚蓝深海",
    sunset: "暖霞柔光",
    academic: "经典学术",
    monochrome: "极简墨韵",
  },
  styleShortLabels: {
    fresh: "清新",
    ocean: "蔚蓝",
    sunset: "暖霞",
    academic: "学术",
    monochrome: "极简",
  },
  finishes: {
    standard: "标准",
    glass: "液态玻璃",
    jelly: "凝脂果冻",
    clay: "雕塑陶瓷",
    editorial: "科学插画",
    holo: "全息微光",
  },
  finishDescriptions: {
    standard: "经典 Phong 光照与柔和高光",
    glass: "零漫反射光学玻璃，摄影棚灯带反射与折射棱镜色散",
    jelly: "次表面透光凝胶，厚度加深显色与湿润水膜双高光",
    clay: "工作室 MatCap 哑光陶瓷与温润石膏质感",
    editorial: "Gooch 冷暖色调与轮廓墨线，永不发黑",
    holo: "深邃半透基底与边缘微光等高环",
  },
  hud: {
    zoomIn: "放大视图",
    zoomOut: "缩小视图",
    hint2dDefault: "悬停查看坐标 · 拖拽平移 · 点击后滚轮缩放",
    hint3dDefault: "拖拽旋转 · 点击轴标切换视角",
    hintZoomEnabled: "滚轮缩放已启用 · 双击重置",
    fillBoundAmbiguousRef: (field, value, curveExpr) =>
      `提示：${field}: ${value} 按旧语义引用第 ${value} 条曲线（${curveExpr}）；若需常量请写 "${value}"`,
    fillBoundAmbiguousConstant: (field, value) =>
      `提示：${field}: ${value} 当前按常量 ${value}（零轴）处理；建议写 "${value}" 以消除歧义`,
    gizmoAria: "3D 坐标轴方向指示器（点击轴端点对齐视角）",
    gizmoAxisAria: (label) => `对齐 ${label} 轴视角`,
    isoView: "等轴测视角",
    xyView: "俯视图（XY 平面）",
    xzView: "正视图（XZ 平面）",
    toggleCurveShow: "点击显示该曲线",
    toggleCurveHide: "点击隐藏该曲线",
    toggleSurface: "点击显示/隐藏该曲面",
    staticPreview: "静态预览",
  },
  errorCard: {
    prefix: "FastViz：",
    categories: {
      expr: "表达式错误",
      config: "配置错误",
      file: "文件错误",
      data: "数据错误",
      internal: "内部错误",
    },
    location: (line, column) => {
      const parts: string[] = [];
      if (line !== undefined) parts.push(`第 ${line} 行`);
      if (column !== undefined) parts.push(`第 ${column} 列`);
      return `位置：${parts.join("，")}`;
    },
    hintPrefix: "提示：",
    sourceSummary: "源码",
  },
  paramControls: {
    autoplayParam: (name) => `自动演示参数 ${name}`,
    paramValueAria: (name) => `${name} 数值`,
  },
  notices: {
    pngExported: (path) => `PNG 已导出：${path}`,
    pngExportDowngraded: (path, scale) => `PNG 已导出（超出像素预算，已自动降采样至 ${scale}×）：${path}`,
    pngExportFailed: (message) => `PNG 导出失败：${message}`,
    pngCopied: "已复制 PNG 到剪贴板",
    pngCopyFallbackSaved: (path) => `当前环境不支持图片剪贴板，已自动保存 PNG 至：${path}`,
    pngCopyFailed: (message) => `复制 PNG 失败：${message}`,
    saveSuccess: "已保存视图",
    saveNoSection: "无法定位代码块，请在阅读视图中重试",
    saveNoFile: "无法找到当前笔记，未保存视图",
    saveConflict: "代码块已被修改，未保存，请重试",
    saveFailed: (message) => `保存视图失败：${message}`,
  },
  stepPlayer: {
    prev: "◀ 上一步",
    play: "▶ 播放",
    pause: "⏸ 暂停",
    next: "下一步 ▶",
    speed: "速度",
    speedAria: "播放速度",
    sliderAria: "步骤进度",
    stepCounter: (current, total, title) => `步骤 ${current} / ${total}${title ? `：${title}` : ""}`,
  },
  commands: {
    showDiagnostics: "显示诊断信息",
    insertVisualization: "插入可视化模板…",
  },
  pipelineDiagnostics: {
    bannerPrefix: (count) => `⚠ 调度存在 ${count} 项冲突（保留原始教学数据）：`,
    incompleteData: "⚠ 流水线调度数据不完备，未判定为有效调度。",
    cycleIssue: (cycleIds, paths) => `依赖闭环 ${cycleIds.join(" -> ")}（${paths.join("、")}）`,
    timingIssue: (eventId, depId, predEnd, succStart, overlap, unit, path) =>
      `${eventId} 于 ${succStart} ${unit} 启动，早于前置 ${depId} 结束 ${predEnd} ${unit}（冲突 ${overlap} ${unit}，${path}）`,
  },
  pipeline: {
    timelineTitle: "调度时间轴",
    depLinesOn: "依赖线：开",
    depLinesOff: "依赖线：关",
    timelineAria: "流水线事件时间轴；点击事件可跳转，点击后可滚轮缩放，双击重置",
    timeSliderAria: "流水线当前时间",
    allDevices: "全部设备",
    noDependencies: "无依赖",
    detailIdle: "点击时间轴事件或拓扑设备查看起止、设备与依赖详情",
    conflictTag: "冲突",
  },
  sandbox: {
    reload: "重新加载",
    reloadAria: (title) => `重新加载 ${title}`,
    retry: "重试加载",
    loading: "正在加载隔离沙箱…",
    placeholderHint: "交互式 HTML 演示（点击加载）",
    resumePill: "▶ 点击继续交互",
    offlineBadge: "离线隔离",
    networkBadge: "允许联网",
    recoveryHint: "确认相对路径与文件有效后点击「重试加载」，或保存目标文件自动热更新。",
  },
  savePreview: {
    title: "确认代码块转换与保存",
    subtitleL1: "原代码块使用简写语法，写回视图需要转换为标准 YAML 格式。",
    subtitleComplex: "原代码块包含注释、锚点、多行标量或复杂结构，无法安全局部编辑。",
    impactComments: "注释变化：以下原注释不会保留在候选配置中",
    impactFormatting: "排版变化：空行、缩进或字段顺序将按标准 YAML 重新整理",
    impactFields: "涉及字段",
    originalLabel: "原代码块内容",
    candidateLabel: "候选配置（可手动选择复制）",
    confirmBtn: "确认写回",
    cancelBtn: "取消",
    copyBtn: "复制候选",
    copiedNotice: "已复制候选配置到剪贴板",
    copyFailedNotice: "自动复制失败，请在下方文本框中手动选择并复制",
    noPreviewNotice: "当前环境无法打开转换预览弹窗，未自动写回。",
    semanticInvalidNotice: "候选配置未通过语义复验，无法确认写回。",
  },
  riemann: {
    sumLabel: "S_n",
    referenceLabel: "∫f(x)dx",
    diffLabel: "|误差|",
    cellsLabel: "分块",
    methods: {
      left: "左端",
      right: "右端",
      midpoint: "中点",
      trapezoid: "梯形",
    },
    sumInvalidDomain: "区间无效",
    sumInvalidCells: (valid, total) => `不可用（${valid}/${total} 格有效）`,
    referenceUnavailable: (status) => {
      if (status === "suspected-discontinuity") return "未收敛（疑似不连续或奇点）";
      if (status === "budget-exhausted") return "未收敛（达到求值预算上限）";
      return "区间无效";
    },
    cellsSummary: (method, valid, total, domainText) => {
      const m = ZH_STRINGS.riemann.methods[method];
      return domainText !== null ? `${m} · ${valid}/${total} 格 · ${domainText}` : `${m} · ${valid}/${total} 格`;
    },
  },
  venn: {
    eulerExactSubtitle: (n) => `欧拉图 · ${n} 集合面积比例`,
    eulerApproxSubtitle: (n) => `欧拉图 · ${n} 集合（面积近似，数值以标签为准）`,
    eulerSchematicSubtitle: (n) => `示意图 · ${n} 集合（非面积比例，数值以标签为准）`,
    eulerEmptySubtitle: (n) => `欧拉图 · ${n} 集合（并集为空）`,
    vennSubtitle: (n, regionCount) => `维恩图 · ${n} 集合 ${regionCount} 分区`,
    approxNotice: (pct) => `面积近似，数值以标签为准（最大分区占比偏差约 ${pct}%）`,
    schematicNotice: "当前为示意布局（非面积比例），全部互斥分区均可点击定位",
    switchToSchematic: "切换示意布局",
    switchToEuler: "返回欧拉布局",
    regionTableHeading: "互斥分区计数表",
    colRegion: "互斥分区",
    colCount: "计数",
    colShare: "占并集",
    notDrawnBadge: "图中无面积",
  },
  implicitSampling: {
    label2d: "隐式采样",
    label3d: "隐式曲面",
    partial2d: (n) => `部分区域未确认（跳过 ${n} 条可疑边），可调整范围或分辨率`,
    partial3d: (n) => `部分区域未确认（跳过 ${n} 条可疑边），可调整范围或分辨率`,
    budgetExhausted2d: "已达求值预算上限，结果可能不完整，可缩小范围或调整分辨率",
    budgetExhausted3d: "已达求值预算上限，结果可能不完整，可缩小范围或调整分辨率",
    unresolved2d: "当前采样未确认有效等值线（存在极点或间断），可调整范围或分辨率",
    unresolved3d: "当前采样未确认有效等值面（存在极点或间断），可调整范围或分辨率",
    empty2d: "当前采样未检测到等值线（受有限采样边界限制），可调整范围或分辨率",
    empty3d: "当前采样未检测到等值面（受有限采样边界限制），可调整范围或分辨率",
  },
};

const EN_STRINGS: UiStrings = {
  locale: "en",
  chartNames: {
    plot: "2D plot",
    plot3d: "3D plot",
    template: "interactive view",
  },
  toolbar: {
    appearance: "Style",
    appearanceAria: (chartLabel) => `Adjust ${chartLabel} appearance`,
    appearanceDialogAria: (chartLabel) => `${chartLabel} appearance settings`,
    appearanceTitle: (styleLabel, finishLabel) => `Appearance: ${styleLabel}${finishLabel ? ` · ${finishLabel}` : ""}`,
    paletteSection: "Palette",
    paletteAria: (label) => `Palette: ${label}`,
    finishSection: "3D Finish",
    finishAria: (label) => `3D Finish: ${label}`,
    aidsSection: "Visual Aids",
    contours: "Contours",
    contoursAria: "Toggle surface contours",
    floorProjection: "Floor projection",
    floorProjectionAria: "Toggle floor contour projection",
    floorUnavailable: {
      "no-surface": "No surface available for floor projection",
      "all-hidden": "All surfaces hidden; show a surface to enable floor projection",
      "mesh-only": "Implicit mesh surfaces do not support floor contour projection",
      "flat-surface": "Surface height is nearly constant; no contours to project",
      "secondary-solid-only": "Only secondary solid surfaces visible; no projectable surface",
    },
    wireframe: "Wireframe",
    wireframeAria: "Toggle wireframe grid",
    aspect1to1: "1:1",
    aspect1to1Aria: "Set 1:1 equal aspect ratio",
    reset: "Reset",
    resetAria: (chartLabel) => `Reset ${chartLabel} view`,
    copy: "Copy",
    copyAria: (chartLabel) => `Copy ${chartLabel} PNG to clipboard`,
    exportPng: "Export",
    exportPngAria: (chartLabel) => `Export ${chartLabel} as PNG`,
    exportAnnotatedPng: "Export with notes",
    exportAnnotatedPngAria: (chartLabel) => `Export ${chartLabel} PNG with title, legend, and notes`,
    save: "Save",
    saveAria: "Save current view and parameters to code block",
    more: "More",
    moreAria: (chartLabel) => `More ${chartLabel} actions`,
    moreMenuAria: (chartLabel) => `More ${chartLabel} actions menu`,
    help: "Help",
    helpAria: (chartLabel) => `Show ${chartLabel} interaction help`,
  },
  styles: {
    fresh: "Fresh Mint",
    ocean: "Deep Ocean",
    sunset: "Warm Sunset",
    academic: "Academic",
    monochrome: "Monochrome Ink",
  },
  styleShortLabels: {
    fresh: "Fresh",
    ocean: "Ocean",
    sunset: "Sunset",
    academic: "Academic",
    monochrome: "Mono",
  },
  finishes: {
    standard: "Standard",
    glass: "Liquid Glass",
    jelly: "Translucent Jelly",
    clay: "Sculpted Clay",
    editorial: "Editorial",
    holo: "Hologram",
  },
  finishDescriptions: {
    standard: "Classic Phong lighting with soft specular highlights",
    glass: "Optical refractive glass with studio softboxes and dispersion",
    jelly: "Subsurface translucent gel with wet dual-layer clearcoat",
    clay: "Studio MatCap matte porcelain and sculptural plaster",
    editorial: "Gooch cool-warm shading with crisp ink silhouettes",
    holo: "Sheer translucent hologram with glowing rim contours",
  },
  hud: {
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    hint2dDefault: "Hover for coordinates · Drag to pan · Click then scroll to zoom",
    hint3dDefault: "Drag to orbit · Click axis labels to snap view",
    hintZoomEnabled: "Scroll zoom enabled · Double-click to reset",
    fillBoundAmbiguousRef: (field, value, curveExpr) =>
      `Note: ${field}: ${value} uses legacy curve #${value} (${curveExpr}); write "${value}" for a constant`,
    fillBoundAmbiguousConstant: (field, value) =>
      `Note: ${field}: ${value} is treated as constant ${value}; write "${value}" to be explicit`,
    gizmoAria: "3D orientation gizmo (click an axis to align view)",
    gizmoAxisAria: (label) => `Align view to ${label} axis`,
    isoView: "Isometric view",
    xyView: "Top view (XY plane)",
    xzView: "Front view (XZ plane)",
    toggleCurveShow: "Click to show curve",
    toggleCurveHide: "Click to hide curve",
    toggleSurface: "Click to toggle surface visibility",
    staticPreview: "Static preview",
  },
  errorCard: {
    prefix: "FastViz: ",
    categories: {
      expr: "Expression error",
      config: "Configuration error",
      file: "File error",
      data: "Data error",
      internal: "Internal error",
    },
    location: (line, column) => {
      const parts: string[] = [];
      if (line !== undefined) parts.push(`line ${line}`);
      if (column !== undefined) parts.push(`col ${column}`);
      return `Location: ${parts.join(", ")}`;
    },
    hintPrefix: "Hint: ",
    sourceSummary: "Source",
  },
  paramControls: {
    autoplayParam: (name) => `Animate parameter ${name}`,
    paramValueAria: (name) => `${name} value`,
  },
  notices: {
    pngExported: (path) => `PNG exported: ${path}`,
    pngExportDowngraded: (path, scale) => `PNG exported (pixel budget exceeded, scaled to ${scale}x): ${path}`,
    pngExportFailed: (message) => `PNG export failed: ${message}`,
    pngCopied: "PNG copied to clipboard",
    pngCopyFallbackSaved: (path) => `Image clipboard unavailable; saved PNG to: ${path}`,
    pngCopyFailed: (message) => `Failed to copy PNG: ${message}`,
    saveSuccess: "View saved",
    saveNoSection: "Cannot locate code block; try again in Reading view",
    saveNoFile: "Cannot find active note; view not saved",
    saveConflict: "Code block was modified; not saved, please retry",
    saveFailed: (message) => `Failed to save view: ${message}`,
  },
  stepPlayer: {
    prev: "◀ Prev",
    play: "▶ Play",
    pause: "⏸ Pause",
    next: "Next ▶",
    speed: "Speed",
    speedAria: "Playback speed",
    sliderAria: "Step progress",
    stepCounter: (current, total, title) => `Step ${current} / ${total}${title ? `: ${title}` : ""}`,
  },
  commands: {
    showDiagnostics: "Show diagnostics",
    insertVisualization: "Insert visualization template...",
  },
  pipelineDiagnostics: {
    bannerPrefix: (count) => `⚠ Schedule has ${count} conflict(s) (original teaching data preserved): `,
    incompleteData: "⚠ Pipeline schedule data is incomplete and cannot be marked valid.",
    cycleIssue: (cycleIds, paths) => `Dependency cycle ${cycleIds.join(" -> ")} (${paths.join(", ")})`,
    timingIssue: (eventId, depId, predEnd, succStart, overlap, unit, path) =>
      `${eventId} starts at ${succStart} ${unit} before ${depId} ends at ${predEnd} ${unit} (early by ${overlap} ${unit}, ${path})`,
  },
  pipeline: {
    timelineTitle: "Schedule Timeline",
    depLinesOn: "Dependencies: On",
    depLinesOff: "Dependencies: Off",
    timelineAria: "Pipeline event timeline; click an event to inspect, click then scroll to zoom, double-click to reset",
    timeSliderAria: "Pipeline current time",
    allDevices: "All devices",
    noDependencies: "None",
    detailIdle: "Click a timeline event or topology device to inspect timing, devices, and dependencies",
    conflictTag: "Conflict",
  },
  sandbox: {
    reload: "Reload",
    reloadAria: (title) => `Reload ${title}`,
    retry: "Retry",
    loading: "Loading isolated sandbox…",
    placeholderHint: "Interactive HTML demo (click to load)",
    resumePill: "▶ Click to resume",
    offlineBadge: "Offline isolated",
    networkBadge: "Network allowed",
    recoveryHint: "Verify the relative path and file contents, then click Retry or save the file to hot-reload.",
  },
  savePreview: {
    title: "Confirm code block conversion & save",
    subtitleL1: "This block uses shorthand syntax; saving converts it to YAML.",
    subtitleComplex: "This block contains comments, anchors, multiline scalars, or complex YAML that cannot be patched in place.",
    impactComments: "Comments: these comments will not be preserved in the candidate",
    impactFormatting: "Formatting: blank lines, indentation, or key order will be reformatted as YAML",
    impactFields: "Changed fields",
    originalLabel: "Original block",
    candidateLabel: "Candidate configuration (selectable)",
    confirmBtn: "Confirm & Save",
    cancelBtn: "Cancel",
    copyBtn: "Copy candidate",
    copiedNotice: "Copied candidate to clipboard",
    copyFailedNotice: "Clipboard copy failed; select and copy the candidate text below",
    noPreviewNotice: "Conversion preview unavailable; block was not saved automatically.",
    semanticInvalidNotice: "Candidate failed semantic validation and cannot be confirmed.",
  },
  riemann: {
    sumLabel: "S_n",
    referenceLabel: "∫f(x)dx",
    diffLabel: "|error|",
    cellsLabel: "Cells",
    methods: {
      left: "Left",
      right: "Right",
      midpoint: "Midpoint",
      trapezoid: "Trapezoid",
    },
    sumInvalidDomain: "Invalid domain",
    sumInvalidCells: (valid, total) => `Unavailable (${valid}/${total} valid)`,
    referenceUnavailable: (status) => {
      if (status === "suspected-discontinuity") return "Not converged (suspected discontinuity)";
      if (status === "budget-exhausted") return "Not converged (evaluation budget reached)";
      return "Invalid domain";
    },
    cellsSummary: (method, valid, total, domainText) => {
      const m = EN_STRINGS.riemann.methods[method];
      return domainText !== null ? `${m} · ${valid}/${total} · ${domainText}` : `${m} · ${valid}/${total}`;
    },
  },
  venn: {
    eulerExactSubtitle: (n) => `Euler (${n} sets · area-proportional)`,
    eulerApproxSubtitle: (n) => `Euler (${n} sets · area approximate, use labeled counts)`,
    eulerSchematicSubtitle: (n) => `Schematic (${n} sets · non-proportional, use labeled counts)`,
    eulerEmptySubtitle: (n) => `Euler (${n} sets · empty union)`,
    vennSubtitle: (n, regionCount) => `Venn (${n} sets · ${regionCount} regions)`,
    approxNotice: (pct) => `Area approximate; use labeled counts (max region share diff ~${pct}%)`,
    schematicNotice: "Schematic layout (non-proportional): every disjoint region is clickable",
    switchToSchematic: "Schematic view",
    switchToEuler: "Euler view",
    regionTableHeading: "Disjoint region counts",
    colRegion: "Region",
    colCount: "Count",
    colShare: "Union share",
    notDrawnBadge: "Not drawn",
  },
  implicitSampling: {
    label2d: "Implicit",
    label3d: "Implicit surface",
    partial2d: (n) => `Partial contour (${n} unresolved edges skipped); try adjusting range or resolution`,
    partial3d: (n) => `Partial isosurface (${n} unresolved edges skipped); try adjusting range or resolution`,
    budgetExhausted2d: "Sampling budget reached; contour may be incomplete — adjust range or resolution",
    budgetExhausted3d: "Sampling budget reached; isosurface may be incomplete — adjust range or resolution",
    unresolved2d: "No confirmed contour in current sample (pole or discontinuity); try adjusting range or resolution",
    unresolved3d: "No confirmed isosurface in current sample (pole or discontinuity); try adjusting range or resolution",
    empty2d: "No contour detected in current sample (finite-grid limit); try adjusting range or resolution",
    empty3d: "No isosurface detected in current sample (finite-grid limit); try adjusting range or resolution",
  },
};

let activeLocale: Locale = "zh";

export function getActiveLocale(): Locale {
  return activeLocale;
}

export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

export function resolveLocale(locale?: string): Locale {
  if (locale === "en" || locale === "zh") return locale;
  if (typeof locale === "string") {
    const lower = locale.trim().toLowerCase();
    if (lower.startsWith("en")) return "en";
    if (lower.startsWith("zh")) return "zh";
  }
  return activeLocale;
}

export function getUiStrings(locale?: string): UiStrings {
  const resolved = resolveLocale(locale);
  return resolved === "en" ? EN_STRINGS : ZH_STRINGS;
}

const STRUCTURED_ERROR_TEMPLATES: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  zh: {
    "config.unknownKey": "配置包含未知键 “{key}”。",
    "config.rangeInvalid": "{field} 必须是有限且递增的范围。",
    "expr.unknownSymbol": "表达式包含未定义符号 “{symbol}”。",
    "pipeline.cycle": "检测到依赖闭环：{cycle}（字段：{paths}）。",
    "pipeline.timingViolation": "事件 “{eventId}” 开始时间 {start} {unit} 早于前置 “{dependencyId}” 结束时间 {predEnd} {unit}（提前 {overlap} {unit}，字段：{path}）。",
  },
  en: {
    "config.unknownKey": "Configuration contains unknown key \"{key}\".",
    "config.rangeInvalid": "{field} must be a finite strictly increasing range.",
    "expr.unknownSymbol": "Expression references unknown symbol \"{symbol}\".",
    "pipeline.cycle": "Dependency cycle detected: {cycle} (fields: {paths}).",
    "pipeline.timingViolation": "Event \"{eventId}\" starts at {start} {unit}, before predecessor \"{dependencyId}\" ends at {predEnd} {unit} (overlap {overlap} {unit}, field: {path}).",
  },
};

function interpolateTemplate(template: string, params: Readonly<Record<string, string | number>> | undefined): string {
  if (params === undefined) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => (
    Object.hasOwn(params, key) ? String(params[key]) : match
  ));
}

/**
 * Formats a FastVizError using structured messageKey/params when available,
 * falling back to English/Chinese templates and finally the legacy message string.
 */
export function formatErrorMessage(
  error: {
    readonly message: string;
    readonly detail?: {
      readonly messageKey?: string;
      readonly params?: Readonly<Record<string, string | number>>;
    };
  },
  locale?: string,
): string {
  const key = error.detail?.messageKey;
  if (key !== undefined) {
    const resolved = resolveLocale(locale);
    const table = STRUCTURED_ERROR_TEMPLATES[resolved];
    const template = table[key] ?? STRUCTURED_ERROR_TEMPLATES.en[key] ?? STRUCTURED_ERROR_TEMPLATES.zh[key];
    if (template !== undefined) {
      return interpolateTemplate(template, error.detail?.params);
    }
  }
  return error.message;
}
