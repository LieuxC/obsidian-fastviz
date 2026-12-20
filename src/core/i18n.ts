import type { Plot3DFinish, PlotStyle } from "./types";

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
    readonly save: string;
    readonly saveAria: string;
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
    save: "保存",
    saveAria: "将当前视图和参数写回代码块",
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
    save: "Save",
    saveAria: "Save current view and parameters to code block",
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
};

let activeLocale: Locale = "zh";

export function getActiveLocale(): Locale {
  return activeLocale;
}

export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

export function getUiStrings(locale?: Locale): UiStrings {
  const resolved = locale ?? activeLocale;
  return resolved === "en" ? EN_STRINGS : ZH_STRINGS;
}
