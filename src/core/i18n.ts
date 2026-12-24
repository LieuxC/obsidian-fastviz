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
    readonly edit: string;
    editAria(chartLabel: string): string;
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
    readonly createFastViz: string;
    readonly openInspector: string;
    readonly openAssets: string;
    readonly migrateNote: string;
    readonly migrateVault: string;
  };
  readonly assetManager: {
    readonly viewTitle: string;
    readonly ribbonTooltip: string;
    readonly searchPlaceholder: string;
    readonly newBtn: string;
    readonly refreshBtn: string;
    readonly cleanOrphansBtn: string;
    statTotal(count: number): string;
    statOrphans(count: number): string;
    statInvalid(count: number): string;
    readonly filterAll: string;
    readonly filterCurrentNote: string;
    readonly filterOrphans: string;
    readonly filterInvalid: string;
    readonly scopeLabel: string;
    readonly typeLabel: string;
    readonly groupLabel: string;
    readonly groupFolder: string;
    readonly groupType: string;
    readonly groupNone: string;
    readonly groupRoot: string;
    readonly sortLabel: string;
    readonly sortModified: string;
    readonly sortName: string;
    readonly sortRefs: string;
    readonly typeAll: string;
    readonly emptyVault: string;
    readonly emptyFiltered: string;
    readonly emptyCurrentNote: string;
    readonly orphanBadge: string;
    readonly invalidBadge: string;
    refCount(count: number): string;
    readonly loadMore: (remaining: number) => string;
    readonly btnMore: string;
    readonly btnMoreAria: string;
    readonly btnCanvas: string;
    readonly btnCopy: string;
    readonly btnRefs: string;
    readonly btnRename: string;
    readonly btnDelete: string;
    readonly copiedEmbed: string;
    readonly copyFailed: string;
    readonly renameTitle: string;
    readonly renamePlaceholder: string;
    readonly renameConfirm: string;
    renamedNotice(path: string): string;
    renameFailed(message: string): string;
    readonly deleteTitle: string;
    deleteBody(path: string): string;
    deleteReferencedWarning(count: number): string;
    readonly deleteConfirm: string;
    deletedNotice(path: string): string;
    readonly orphanCleanTitle: string;
    orphanCleanDesc(count: number): string;
    orphanCleanConfirm(count: number): string;
    orphanCleanedNotice(count: number): string;
    readonly cancelBtn: string;
    readonly noRefs: string;
  };
  readonly migration: {
    modalTitleNote(name: string): string;
    readonly modalTitleVault: string;
    summary(okCount: number, errCount: number, noteCount: number): string;
    readonly emptyNotice: string;
    readonly selectAll: string;
    readonly deselectAll: string;
    readonly statusReady: string;
    statusError(message: string): string;
    migrateBtn(count: number): string;
    readonly cancelBtn: string;
    doneNotice(migrated: number, skipped: number): string;
    failedNotice(message: string): string;
  };
  readonly inspector: {
    readonly viewTitle: string;
    readonly tabForm: string;
    readonly tabSource: string;
    readonly tabInfo: string;
    readonly emptyTitle: string;
    readonly emptyDesc: string;
    readonly emptyCreateBtn: string;
    readonly openCanvasBtn: string;
    readonly undoAria: string;
    readonly redoAria: string;
    readonly saveBtn: string;
    readonly revertBtn: string;
    readonly statusSaved: string;
    readonly statusDirty: string;
    readonly statusError: string;
    readonly savedNotice: string;
    readonly sectionBasics: string;
    readonly sectionAppearance: string;
    readonly sectionQuickSpec: string;
    readonly sectionFile: string;
    readonly sectionBacklinks: string;
    readonly fieldTitle: string;
    readonly fieldTitlePlaceholder: string;
    readonly fieldHeight: string;
    readonly fieldHeightAuto: string;
    readonly fieldTags: string;
    readonly fieldTagsPlaceholder: string;
    readonly tagRemoveAria: (tag: string) => string;
    readonly fieldStyle: string;
    readonly fieldFinish: string;
    readonly fieldContours: string;
    readonly fieldFloorProjection: string;
    readonly fieldWireframe: string;
    readonly fieldPolarGrid: string;
    readonly fieldResolution: string;
    readonly fieldOpacity: string;
    readonly fieldVennLayout: string;
    readonly fieldVennHighlight: string;
    readonly fieldTreeKind: string;
    readonly fieldTreeTraverse: string;
    readonly fieldTreeNullLeaves: string;
    readonly fieldDsType: string;
    readonly fieldMemMode: string;
    readonly fieldMatrixMode: string;
    readonly fieldMatrixHeatmap: string;
    readonly fieldHtmlNetwork: string;
    readonly fieldHtmlUi: string;
    readonly optionDefault: string;
    readonly advancedHint: string;
    readonly sourcePlaceholder: string;
    readonly sourceValid: string;
    readonly copyEmbed: string;
    readonly copyEmbedWidth: string;
    readonly copiedEmbed: string;
    readonly copyEmbedFailed: string;
    readonly renameLabel: string;
    readonly renameBtn: string;
    renamedNotice(path: string): string;
    renameFailedNotice(message: string): string;
    readonly noBacklinks: string;
    backlinkCount(count: number): string;
    readonly unsavedTitle: string;
    unsavedBody(fileName: string): string;
    readonly unsavedSaveBtn: string;
    readonly unsavedDiscardBtn: string;
    readonly unsavedCancelBtn: string;
    readonly conflictTitle: string;
    conflictBody(fileName: string): string;
    readonly conflictOverwriteBtn: string;
    readonly conflictReloadBtn: string;
    readonly conflictCancelBtn: string;
    readonly draftTitle: string;
    readonly draftBadge: string;
    readonly draftPreviewTitle: string;
    readonly draftPreviewCollapse: string;
    readonly draftPreviewExpand: string;
    readonly draftPreviewCompact: string;
    readonly draftPreviewTall: string;
    readonly draftFloatingShow: string;
    readonly draftFloatingHide: string;
    readonly draftFloatingDragHint: string;
    readonly draftFloatingStandard: string;
    readonly draftFloatingLarge: string;
    readonly draftStarterSection: string;
    readonly draftPresetLabel: string;
    readonly draftPresetDefault: string;
    readonly draftFileNameLabel: string;
    readonly draftFileNamePlaceholder: string;
    readonly draftPathPreview: (path: string) => string;
    readonly draftCreateAndInsert: string;
    readonly draftCreateOnly: string;
    readonly draftTargetNote: (name: string) => string;
    readonly draftCancelBtn: string;
    readonly draftCreatedNotice: (path: string) => string;
    readonly draftCreateFailed: (message: string) => string;
    readonly guide: {
      readonly modeLabel: string;
      readonly plotModeFunction: string;
      readonly plotModePolar: string;
      readonly plotModeImplicit: string;
      readonly plotModeParametric: string;
      readonly plot3dModeExplicit: string;
      readonly plot3dModeImplicit: string;
      readonly plot3dModeParametric: string;
      readonly exprLabel: string;
      readonly exprHelp2d: string;
      readonly exprHelp3d: string;
      readonly implicitHelp2d: string;
      readonly implicitHelp3d: string;
      readonly polarHelp: string;
      readonly parametricHelp2d: string;
      readonly parametricHelp3d: string;
      readonly addCurve: string;
      readonly removeItem: string;
      readonly xRangeLabel: string;
      readonly xRangeHelp: string;
      readonly yRangeLabel: string;
      readonly yRangeHelp2d: string;
      readonly yRangeHelp3d: string;
      readonly zRangeLabel: string;
      readonly zRangeHelp: string;
      readonly autoScalePlaceholder: string;
      readonly clearRange: string;
      readonly paramsLabel: string;
      readonly paramsHelp: string;
      readonly addParam: string;
      readonly setsLabel: string;
      readonly addSet: string;
      readonly setElementsPlaceholder: string;
      readonly highlightHelp: string;
      readonly treeNodesLabel: string;
      readonly treeNodesHelp: string;
      readonly treeWordsLabel: string;
      readonly treeWordsHelp: string;
      readonly treeComplexHint: string;
      readonly dsItemsLabel: string;
      readonly dsItemsHelp: string;
      readonly dsDoubly: string;
      readonly dsDirected: string;
      readonly dsNodesLabel: string;
      readonly dsEdgesLabel: string;
      readonly dsEdgesHelp: string;
      readonly dsFsmInput: string;
      readonly dsFsmStart: string;
      readonly dsFsmAccept: string;
      readonly dsFsmTransitions: string;
      readonly dsFsmHelp: string;
      readonly dsHashMode: string;
      readonly dsHashSize: string;
      readonly memPreset: string;
      readonly memFloatValue: string;
      readonly memStructLabel: string;
      readonly memStructHelp: string;
      readonly memArch: string;
      readonly memPack: string;
      readonly memCompareOptimal: string;
      readonly memRegionsHint: string;
      readonly matrixRowsLabel: string;
      readonly matrixRowsHelp: string;
      readonly matrixTransformLabel: string;
      readonly matrixInitialT: string;
      readonly matrixEigenvectors: string;
      readonly matrixUnitCircle: string;
      readonly pipelineModeInline: string;
      readonly pipelineModeFile: string;
      readonly pipelineFileLabel: string;
      readonly pipelineFileHelp: string;
      readonly pipelineFilePickerEmpty: string;
      readonly pipelineLayout: string;
      readonly pipelineTimeUnit: string;
      readonly pipelineInlineHint: string;
      readonly htmlSourceInline: string;
      readonly htmlSourceFile: string;
      readonly htmlFilePickerLabel: string;
      readonly htmlFilePickerEmpty: string;
      readonly htmlCdnTemplates: string;
      readonly htmlCdnHelp: string;
      readonly htmlNetworkHelp: string;
      readonly htmlNetworkOffline: string;
      readonly htmlNetworkCdn: string;
      readonly editInSourceBtn: string;
    };
  };
  readonly fileView: {
    readonly viewTitle: string;
    readonly canvasMode: string;
    readonly sourceMode: string;
    readonly save: string;
    readonly revert: string;
    readonly copyEmbed: string;
    readonly copiedEmbed: string;
    readonly copyEmbedFailed: string;
    readonly saved: string;
    readonly dirtyBadge: string;
    readonly validYaml: string;
    invalidYaml(message: string): string;
    readonly sourcePlaceholder: string;
  };
  readonly embed: {
    readonly edit: string;
    editAria(path: string): string;
    missing(linkpath: string): string;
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
    edit: "编辑",
    editAria: (chartLabel) => `编辑${chartLabel}`,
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
    insertVisualization: "插入旧版代码块模板（兼容）…",
    createFastViz: "新建 FastViz 可视化…",
    openInspector: "打开 FastViz 检查器",
    openAssets: "打开 FastViz 资产管理器",
    migrateNote: "迁移当前笔记的旧代码块为 .fastviz…",
    migrateVault: "扫描并批量迁移全库旧代码块…",
  },
  assetManager: {
    viewTitle: "FastViz 资产",
    ribbonTooltip: "FastViz 资产管理器",
    searchPlaceholder: "搜索文件名、路径、标题或标签…",
    newBtn: "新建",
    refreshBtn: "刷新",
    cleanOrphansBtn: "清理孤立资产",
    statTotal: (n) => `共 ${n} 项`,
    statOrphans: (n) => `孤立 ${n}`,
    statInvalid: (n) => `异常 ${n}`,
    filterAll: "全部",
    filterCurrentNote: "当前笔记",
    filterOrphans: "仅孤立",
    filterInvalid: "仅异常",
    scopeLabel: "范围",
    typeLabel: "类型",
    groupLabel: "分组",
    groupFolder: "按目录",
    groupType: "按类型",
    groupNone: "平铺",
    groupRoot: "根目录",
    sortLabel: "排序",
    sortModified: "最近修改",
    sortName: "按名称",
    sortRefs: "按引用数",
    typeAll: "全部类型",
    emptyVault: "库中尚无 .fastviz 资产文件，点击「新建」开始创建。",
    emptyFiltered: "没有符合当前筛选条件的资产。",
    emptyCurrentNote: "当前笔记尚未引用任何 .fastviz 资产。",
    orphanBadge: "未引用",
    invalidBadge: "校验异常",
    refCount: (n) => `${n} 处引用`,
    loadMore: (remaining) => `显示更多（剩余 ${remaining} 项）`,
    btnMore: "⋯",
    btnMoreAria: "更多操作",
    btnCanvas: "画布",
    btnCopy: "复制",
    btnRefs: "引用",
    btnRename: "重命名",
    btnDelete: "删除",
    copiedEmbed: "已复制嵌入链接",
    copyFailed: "复制嵌入链接失败",
    renameTitle: "重命名资产文件",
    renamePlaceholder: "输入新文件名（无需后缀）",
    renameConfirm: "重命名",
    renamedNotice: (path) => `已重命名为：${path}`,
    renameFailed: (msg) => `重命名失败：${msg}`,
    deleteTitle: "移入回收站",
    deleteBody: (path) => `确定要将 “${path}” 移入系统回收站吗？`,
    deleteReferencedWarning: (n) => `注意：当前仍有 ${n} 处笔记引用此文件，删除后相关嵌入将失效。`,
    deleteConfirm: "移入回收站",
    deletedNotice: (path) => `已移入回收站：${path}`,
    orphanCleanTitle: "清理孤立 .fastviz 资产",
    orphanCleanDesc: (n) => `以下 ${n} 个文件当前未被任何笔记引用，勾选后将移入系统回收站（可恢复）：`,
    orphanCleanConfirm: (n) => `清理 ${n} 个文件`,
    orphanCleanedNotice: (n) => `已将 ${n} 个孤立资产移入回收站`,
    cancelBtn: "取消",
    noRefs: "暂无笔记引用此文件",
  },
  migration: {
    modalTitleNote: (name) => `迁移「${name}」中的旧代码块`,
    modalTitleVault: "批量迁移全库旧代码块",
    summary: (ok, err, notes) => `涉及 ${notes} 篇笔记：${ok} 个可迁移，${err} 个有错误将跳过。`,
    emptyNotice: "未检测到可迁移的旧版 FastViz 代码块。",
    selectAll: "全选",
    deselectAll: "全不选",
    statusReady: "可迁移",
    statusError: (msg) => `跳过：${msg}`,
    migrateBtn: (n) => `迁移 ${n} 个代码块`,
    cancelBtn: "取消",
    doneNotice: (migrated, skipped) => `迁移完成：成功 ${migrated} 个，跳过/失败 ${skipped} 个。`,
    failedNotice: (msg) => `迁移失败：${msg}`,
  },
  inspector: {
    viewTitle: "FastViz 检查器",
    tabForm: "表单",
    tabSource: "源码",
    tabInfo: "文件与引用",
    emptyTitle: "未选择可视化",
    emptyDesc: "点击任意嵌入图上的「编辑」，或打开一个 .fastviz 文件即可实时调整参数与外观。",
    emptyCreateBtn: "新建 FastViz 可视化",
    openCanvasBtn: "打开独立画布",
    undoAria: "撤销 (Cmd/Ctrl+Z)",
    redoAria: "重做 (Cmd/Ctrl+Shift+Z)",
    saveBtn: "保存",
    revertBtn: "放弃修改",
    statusSaved: "已同步",
    statusDirty: "有未保存修改",
    statusError: "存在校验错误",
    savedNotice: "已保存 .fastviz 文件",
    sectionBasics: "基本信息",
    sectionAppearance: "外观与材质",
    sectionQuickSpec: "快捷参数",
    sectionFile: "文件操作",
    sectionBacklinks: "引用此资产的笔记",
    fieldTitle: "标题",
    fieldTitlePlaceholder: "留空则隐藏标题",
    fieldHeight: "高度 (px)",
    fieldHeightAuto: "自动",
    fieldTags: "标签",
    fieldTagsPlaceholder: "输入后按回车或逗号添加",
    tagRemoveAria: (tag) => `移除标签 ${tag}`,
    fieldStyle: "主题配色",
    fieldFinish: "3D 质感",
    fieldContours: "等高线",
    fieldFloorProjection: "底面投影",
    fieldWireframe: "参数网格",
    fieldPolarGrid: "极坐标网格",
    fieldResolution: "网格精度",
    fieldOpacity: "不透明度",
    fieldVennLayout: "布局模式",
    fieldVennHighlight: "高亮表达式",
    fieldTreeKind: "树类型",
    fieldTreeTraverse: "遍历方式",
    fieldTreeNullLeaves: "显示空叶节点",
    fieldDsType: "结构类型",
    fieldMemMode: "视图模式",
    fieldMatrixMode: "矩阵模式",
    fieldMatrixHeatmap: "热力图",
    fieldHtmlNetwork: "网络策略",
    fieldHtmlUi: "内置控制栏",
    optionDefault: "默认",
    advancedHint: "更多高级字段可在「源码」标签页直接编辑，保存时保留所有未改动字段。",
    sourcePlaceholder: "编辑 .fastviz YAML 配置…",
    sourceValid: "YAML 校验通过",
    copyEmbed: "复制 ![[路径]]",
    copyEmbedWidth: "复制 |600 宽度",
    copiedEmbed: "已复制嵌入链接",
    copyEmbedFailed: "复制嵌入链接失败",
    renameLabel: "重命名文件",
    renameBtn: "重命名",
    renamedNotice: (path) => `已重命名为：${path}`,
    renameFailedNotice: (message) => `重命名失败：${message}`,
    noBacklinks: "暂无笔记引用此 .fastviz 文件",
    backlinkCount: (count) => `${count} 处`,
    unsavedTitle: "存在未保存的修改",
    unsavedBody: (fileName) => `“${fileName}” 有尚未保存的草稿更改。切换前如何处理？`,
    unsavedSaveBtn: "保存并切换",
    unsavedDiscardBtn: "放弃修改",
    unsavedCancelBtn: "取消",
    conflictTitle: "检测到外部修改冲突",
    conflictBody: (fileName) => `“${fileName}” 在磁盘上已被其他程序修改。要如何处理当前草稿？`,
    conflictOverwriteBtn: "覆盖磁盘文件",
    conflictReloadBtn: "重新加载磁盘版本",
    conflictCancelBtn: "取消",
    draftTitle: "新建可视化",
    draftBadge: "新建",
    draftPreviewTitle: "实时预览",
    draftPreviewCollapse: "收起",
    draftPreviewExpand: "展开",
    draftPreviewCompact: "紧凑",
    draftPreviewTall: "大视图",
    draftFloatingShow: "显示预览",
    draftFloatingHide: "收起预览",
    draftFloatingDragHint: "按住拖动，双击复位",
    draftFloatingStandard: "标准",
    draftFloatingLarge: "大图",
    draftStarterSection: "选择起步类型",
    draftPresetLabel: "参考示例（可选）",
    draftPresetDefault: "空白起步模板（默认）",
    draftFileNameLabel: "文件名",
    draftFileNamePlaceholder: "例如：fermi-surface",
    draftPathPreview: (path) => `保存到：${path}`,
    draftCreateAndInsert: "创建并插入笔记",
    draftCreateOnly: "仅创建文件",
    draftTargetNote: (name) => `插入目标：${name}`,
    draftCancelBtn: "取消",
    draftCreatedNotice: (path) => `已创建并保存：${path}`,
    draftCreateFailed: (msg) => `创建失败：${msg}`,
    guide: {
      modeLabel: "模式",
      plotModeFunction: "显式函数",
      plotModePolar: "极坐标",
      plotModeImplicit: "隐式方程",
      plotModeParametric: "参数曲线",
      plot3dModeExplicit: "显式曲面",
      plot3dModeImplicit: "隐式曲面",
      plot3dModeParametric: "参数曲面",
      exprLabel: "公式表达式",
      exprHelp2d: "输入关于 x 的函数，如 sin(x)、x^2 - 1",
      exprHelp3d: "输入 z = f(x, y)，如 sin(x) * cos(y)",
      implicitHelp2d: "输入等式 F(x, y) = c，如 x^2 + y^2 = 4",
      implicitHelp3d: "输入等式 F(x, y, z) = c，如 x^2 + y^2 + z^2 = 4",
      polarHelp: "输入极径 r(theta)，如 2 * cos(3 * theta)",
      parametricHelp2d: "输入 x(t)、y(t) 与参数 t 范围",
      parametricHelp3d: "输入 x(u,v)、y(u,v)、z(u,v) 与 u/v 范围",
      addCurve: "+ 添加公式",
      removeItem: "删除",
      xRangeLabel: "X 轴范围 (x)",
      xRangeHelp: "横向采样区间，支持数字或 pi 等常量",
      yRangeLabel: "Y 轴范围 (yRange)",
      yRangeHelp2d: "可选：固定纵轴上下限，留空则自动缩放",
      yRangeHelp3d: "纵向采样区间，支持数字或 pi 等常量",
      zRangeLabel: "Z 轴显示范围 (zRange)",
      zRangeHelp: "可选：固定竖轴显示上下限；留空自动缩放，隐式曲面用于限定采样盒",
      autoScalePlaceholder: "自动",
      clearRange: "清空",
      paramsLabel: "交互滑块参数 (params)",
      paramsHelp: "可在公式里使用参数名（如 a、k），画布底部自动生成滑块",
      addParam: "+ 添加滑块",
      setsLabel: "集合列表",
      addSet: "+ 添加集合",
      setElementsPlaceholder: "逗号分隔元素，如 1, 2, 3",
      highlightHelp: "点击快捷按钮或输入集合布尔表达式（& 交 | 并 - 差）",
      treeNodesLabel: "节点序列 (nodes)",
      treeNodesHelp: "层序逗号分隔，支持 null 空节点；红黑树可用 13:B / 8:R",
      treeWordsLabel: "词表 (words)",
      treeWordsHelp: "逗号分隔单词，自动构建 Trie 前缀树",
      treeComplexHint: "当前树型为嵌套结构，请点击下方按钮前往「源码」Tab 精细编辑。",
      dsItemsLabel: "元素列表",
      dsItemsHelp: "逗号分隔的元素，如 3, 7, 1, 9",
      dsDoubly: "双向链表",
      dsDirected: "有向图",
      dsNodesLabel: "节点",
      dsEdgesLabel: "边列表",
      dsEdgesHelp: "每行一条：S -> A : 2（冒号后权重可选）",
      dsFsmInput: "测试输入串",
      dsFsmStart: "初始状态",
      dsFsmAccept: "接受状态（逗号分隔）",
      dsFsmTransitions: "转移规则",
      dsFsmHelp: "每行一条：q0 -> q1 : a",
      dsHashMode: "冲突策略",
      dsHashSize: "桶数量",
      memPreset: "位域预设",
      memFloatValue: "初始浮点值",
      memStructLabel: "结构体定义 (struct)",
      memStructHelp: "直接编写 C/Rust struct 字段声明，自动计算对齐与 Padding",
      memArch: "架构",
      memPack: "对齐 pack",
      memCompareOptimal: "对比最优重排",
      memRegionsHint: "栈/堆内存区域含指针拓扑，请前往「源码」Tab 精细编辑。",
      matrixRowsLabel: "矩阵数值",
      matrixRowsHelp: "每行用逗号分隔，例如 1, 0.5, 0.2",
      matrixTransformLabel: "2×2 变换矩阵",
      matrixInitialT: "动画进度 t",
      matrixEigenvectors: "特征向量",
      matrixUnitCircle: "单位圆",
      pipelineModeInline: "内联调度",
      pipelineModeFile: "外部 .json",
      pipelineFileLabel: "调度 JSON 文件",
      pipelineFileHelp: "选择 Vault 内的 .json 调度文件或手填相对路径",
      pipelineFilePickerEmpty: "（Vault 内暂无 .json 文件）",
      pipelineLayout: "拓扑布局",
      pipelineTimeUnit: "时间单位",
      pipelineInlineHint: "内联调度已内置 1F1B 示例，可在「源码」Tab 增删事件。",
      htmlSourceInline: "内联 HTML",
      htmlSourceFile: "本地 .html 文件",
      htmlFilePickerLabel: "选择本地 HTML",
      htmlFilePickerEmpty: "（Vault 内暂无 .html 文件，可直接输入路径）",
      htmlCdnTemplates: "快捷库模板",
      htmlCdnHelp: "点选即可生成示例代码并自动切换网络权限",
      htmlNetworkHelp: "默认离线隔离；使用 Plotly/ECharts/Three.js 等 CDN 库时需允许 CDN",
      htmlNetworkOffline: "离线隔离",
      htmlNetworkCdn: "允许 CDN",
      editInSourceBtn: "在源码 Tab 中编辑",
    },
  },
  fileView: {
    viewTitle: "FastViz 视图",
    canvasMode: "画布",
    sourceMode: "源码",
    save: "保存",
    revert: "撤销更改",
    copyEmbed: "复制嵌入",
    copiedEmbed: "已复制嵌入链接",
    copyEmbedFailed: "复制嵌入链接失败",
    saved: "已保存 .fastviz 文件",
    dirtyBadge: "未保存",
    validYaml: "YAML 校验通过",
    invalidYaml: (message) => `校验错误：${message}`,
    sourcePlaceholder: "编辑 .fastviz YAML 配置…",
  },
  embed: {
    edit: "编辑",
    editAria: (path) => `打开并编辑 ${path}`,
    missing: (linkpath) => `找不到 FastViz 文件：${linkpath}`,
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
    edit: "Edit",
    editAria: (chartLabel) => `Edit ${chartLabel}`,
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
    insertVisualization: "Insert legacy code block template...",
    createFastViz: "Create new FastViz visualization...",
    openInspector: "Open FastViz inspector",
    openAssets: "Open FastViz asset manager",
    migrateNote: "Migrate legacy code blocks in current note to .fastviz...",
    migrateVault: "Scan & migrate legacy code blocks across vault...",
  },
  assetManager: {
    viewTitle: "FastViz Assets",
    ribbonTooltip: "FastViz asset manager",
    searchPlaceholder: "Search name, path, title, or tag...",
    newBtn: "New",
    refreshBtn: "Refresh",
    cleanOrphansBtn: "Clean orphans",
    statTotal: (n) => `${n} total`,
    statOrphans: (n) => `${n} orphan`,
    statInvalid: (n) => `${n} invalid`,
    filterAll: "All",
    filterCurrentNote: "Current note",
    filterOrphans: "Orphans",
    filterInvalid: "Invalid",
    scopeLabel: "Scope",
    typeLabel: "Type",
    groupLabel: "Group",
    groupFolder: "Folder",
    groupType: "Type",
    groupNone: "Flat",
    groupRoot: "Root",
    sortLabel: "Sort",
    sortModified: "Modified",
    sortName: "Name",
    sortRefs: "Refs",
    typeAll: "All types",
    emptyVault: "No .fastviz asset files found yet. Click New to create one.",
    emptyFiltered: "No assets match the current filter.",
    emptyCurrentNote: "The current note does not embed any .fastviz assets yet.",
    orphanBadge: "Orphan",
    invalidBadge: "Invalid",
    refCount: (n) => `${n} ref${n === 1 ? "" : "s"}`,
    loadMore: (remaining) => `Show more (${remaining} remaining)`,
    btnMore: "⋯",
    btnMoreAria: "More actions",
    btnCanvas: "Canvas",
    btnCopy: "Copy",
    btnRefs: "Refs",
    btnRename: "Rename",
    btnDelete: "Delete",
    copiedEmbed: "Embed link copied",
    copyFailed: "Failed to copy embed link",
    renameTitle: "Rename asset file",
    renamePlaceholder: "New file name (without extension)",
    renameConfirm: "Rename",
    renamedNotice: (path) => `Renamed to: ${path}`,
    renameFailed: (msg) => `Rename failed: ${msg}`,
    deleteTitle: "Move to trash",
    deleteBody: (path) => `Move "${path}" to the system trash?`,
    deleteReferencedWarning: (n) => `Warning: ${n} reference(s) still point to this file. Deleting it will leave broken embeds.`,
    deleteConfirm: "Move to trash",
    deletedNotice: (path) => `Moved to trash: ${path}`,
    orphanCleanTitle: "Clean orphan .fastviz assets",
    orphanCleanDesc: (n) => `The following ${n} file(s) are not referenced by any note. Selected items will be moved to trash (recoverable):`,
    orphanCleanConfirm: (n) => `Trash ${n} file(s)`,
    orphanCleanedNotice: (n) => `Moved ${n} orphan asset(s) to trash`,
    cancelBtn: "Cancel",
    noRefs: "No notes reference this file yet",
  },
  migration: {
    modalTitleNote: (name) => `Migrate legacy code blocks in "${name}"`,
    modalTitleVault: "Batch migrate legacy code blocks across vault",
    summary: (ok, err, notes) => `${notes} note(s): ${ok} ready to migrate, ${err} skipped with errors.`,
    emptyNotice: "No legacy FastViz code blocks found to migrate.",
    selectAll: "Select all",
    deselectAll: "Deselect all",
    statusReady: "Ready",
    statusError: (msg) => `Skipped: ${msg}`,
    migrateBtn: (n) => `Migrate ${n} block(s)`,
    cancelBtn: "Cancel",
    doneNotice: (migrated, skipped) => `Migration complete: ${migrated} migrated, ${skipped} skipped/failed.`,
    failedNotice: (msg) => `Migration failed: ${msg}`,
  },
  inspector: {
    viewTitle: "FastViz Inspector",
    tabForm: "Form",
    tabSource: "Source",
    tabInfo: "File & Refs",
    emptyTitle: "No visualization selected",
    emptyDesc: "Click Edit on any embed or open a .fastviz file to adjust parameters and appearance live.",
    emptyCreateBtn: "New FastViz visualization",
    openCanvasBtn: "Open canvas",
    undoAria: "Undo (Cmd/Ctrl+Z)",
    redoAria: "Redo (Cmd/Ctrl+Shift+Z)",
    saveBtn: "Save",
    revertBtn: "Discard",
    statusSaved: "Saved",
    statusDirty: "Unsaved changes",
    statusError: "Validation error",
    savedNotice: "Saved .fastviz file",
    sectionBasics: "Basics",
    sectionAppearance: "Appearance",
    sectionQuickSpec: "Quick controls",
    sectionFile: "File actions",
    sectionBacklinks: "Notes referencing this asset",
    fieldTitle: "Title",
    fieldTitlePlaceholder: "Leave blank to hide title",
    fieldHeight: "Height (px)",
    fieldHeightAuto: "Auto",
    fieldTags: "Tags",
    fieldTagsPlaceholder: "Type and press Enter or comma",
    tagRemoveAria: (tag) => `Remove tag ${tag}`,
    fieldStyle: "Palette",
    fieldFinish: "3D Finish",
    fieldContours: "Contours",
    fieldFloorProjection: "Floor projection",
    fieldWireframe: "Wireframe",
    fieldPolarGrid: "Polar grid",
    fieldResolution: "Resolution",
    fieldOpacity: "Opacity",
    fieldVennLayout: "Layout",
    fieldVennHighlight: "Highlight expr",
    fieldTreeKind: "Tree kind",
    fieldTreeTraverse: "Traversal",
    fieldTreeNullLeaves: "Show null leaves",
    fieldDsType: "Structure type",
    fieldMemMode: "View mode",
    fieldMatrixMode: "Matrix mode",
    fieldMatrixHeatmap: "Heatmap",
    fieldHtmlNetwork: "Network policy",
    fieldHtmlUi: "Built-in UI",
    optionDefault: "Default",
    advancedHint: "Edit advanced fields directly in Source; untouched spec keys are always preserved.",
    sourcePlaceholder: "Edit .fastviz YAML configuration...",
    sourceValid: "Valid FastViz YAML",
    copyEmbed: "Copy ![[path]]",
    copyEmbedWidth: "Copy |600 width",
    copiedEmbed: "Embed link copied",
    copyEmbedFailed: "Failed to copy embed link",
    renameLabel: "Rename file",
    renameBtn: "Rename",
    renamedNotice: (path) => `Renamed to: ${path}`,
    renameFailedNotice: (message) => `Rename failed: ${message}`,
    noBacklinks: "No notes reference this .fastviz file yet",
    backlinkCount: (count) => `${count}×`,
    unsavedTitle: "Unsaved changes",
    unsavedBody: (fileName) => `"${fileName}" has unsaved draft changes. What would you like to do?`,
    unsavedSaveBtn: "Save & switch",
    unsavedDiscardBtn: "Discard",
    unsavedCancelBtn: "Cancel",
    conflictTitle: "External change conflict",
    conflictBody: (fileName) => `"${fileName}" was modified on disk outside this inspector. How would you like to proceed?`,
    conflictOverwriteBtn: "Overwrite disk file",
    conflictReloadBtn: "Reload disk version",
    conflictCancelBtn: "Cancel",
    draftTitle: "New Visualization",
    draftBadge: "NEW",
    draftPreviewTitle: "Live preview",
    draftPreviewCollapse: "Hide",
    draftPreviewExpand: "Show",
    draftPreviewCompact: "Compact",
    draftPreviewTall: "Tall",
    draftFloatingShow: "Show preview",
    draftFloatingHide: "Hide preview",
    draftFloatingDragHint: "Drag to move · double-click to reset",
    draftFloatingStandard: "Standard",
    draftFloatingLarge: "Large",
    draftStarterSection: "Choose a starter",
    draftPresetLabel: "Reference example (optional)",
    draftPresetDefault: "Minimal starter (default)",
    draftFileNameLabel: "File name",
    draftFileNamePlaceholder: "e.g. fermi-surface",
    draftPathPreview: (path) => `Save to: ${path}`,
    draftCreateAndInsert: "Create & insert",
    draftCreateOnly: "Create file only",
    draftTargetNote: (name) => `Target note: ${name}`,
    draftCancelBtn: "Cancel",
    draftCreatedNotice: (path) => `Created: ${path}`,
    draftCreateFailed: (msg) => `Create failed: ${msg}`,
    guide: {
      modeLabel: "Mode",
      plotModeFunction: "Functions",
      plotModePolar: "Polar",
      plotModeImplicit: "Implicit",
      plotModeParametric: "Parametric",
      plot3dModeExplicit: "Explicit",
      plot3dModeImplicit: "Implicit",
      plot3dModeParametric: "Parametric",
      exprLabel: "Expression",
      exprHelp2d: "Function of x, e.g. sin(x), x^2 - 1",
      exprHelp3d: "Surface z = f(x, y), e.g. sin(x) * cos(y)",
      implicitHelp2d: "Equation F(x, y) = c, e.g. x^2 + y^2 = 4",
      implicitHelp3d: "Equation F(x, y, z) = c, e.g. x^2 + y^2 + z^2 = 4",
      polarHelp: "Radius r(theta), e.g. 2 * cos(3 * theta)",
      parametricHelp2d: "Define x(t), y(t), and t range",
      parametricHelp3d: "Define x(u,v), y(u,v), z(u,v), and u/v ranges",
      addCurve: "+ Add formula",
      removeItem: "Remove",
      xRangeLabel: "X range (x)",
      xRangeHelp: "Horizontal sampling interval (numbers or pi)",
      yRangeLabel: "Y range (yRange)",
      yRangeHelp2d: "Optional vertical bounds; leave blank for auto-scale",
      yRangeHelp3d: "Depth sampling interval (numbers or pi)",
      zRangeLabel: "Z range (zRange)",
      zRangeHelp: "Optional vertical bounds; blank auto-scales, required for implicit bounding box",
      autoScalePlaceholder: "Auto",
      clearRange: "Clear",
      paramsLabel: "Interactive sliders (params)",
      paramsHelp: "Use variable names (a, k, ...) in formulas to expose live sliders",
      addParam: "+ Add slider",
      setsLabel: "Sets",
      addSet: "+ Add set",
      setElementsPlaceholder: "Comma-separated items, e.g. 1, 2, 3",
      highlightHelp: "Pick a preset or enter a boolean expression (& | -)",
      treeNodesLabel: "Nodes (nodes)",
      treeNodesHelp: "Level-order comma list (supports null, 13:B, 8:R)",
      treeWordsLabel: "Words (words)",
      treeWordsHelp: "Comma-separated words for Trie construction",
      treeComplexHint: "This tree kind uses nested keys; open Source tab to edit nodes precisely.",
      dsItemsLabel: "Items",
      dsItemsHelp: "Comma-separated values, e.g. 3, 7, 1, 9",
      dsDoubly: "Doubly linked",
      dsDirected: "Directed",
      dsNodesLabel: "Nodes",
      dsEdgesLabel: "Edges",
      dsEdgesHelp: "One per line: S -> A : 2 (weight optional)",
      dsFsmInput: "Test input",
      dsFsmStart: "Start state",
      dsFsmAccept: "Accept states (comma-separated)",
      dsFsmTransitions: "Transitions",
      dsFsmHelp: "One per line: q0 -> q1 : a",
      dsHashMode: "Collision mode",
      dsHashSize: "Buckets",
      memPreset: "Bitfield preset",
      memFloatValue: "Initial float",
      memStructLabel: "Struct definition",
      memStructHelp: "C/Rust struct fields; alignment & padding are computed automatically",
      memArch: "Arch",
      memPack: "Pack",
      memCompareOptimal: "Compare optimal",
      memRegionsHint: "Stack/Heap pointer layouts can be edited in detail inside Source tab.",
      matrixRowsLabel: "Matrix values",
      matrixRowsHelp: "Comma-separated rows, e.g. 1, 0.5, 0.2",
      matrixTransformLabel: "2×2 transform matrix",
      matrixInitialT: "Morph t",
      matrixEigenvectors: "Eigenvectors",
      matrixUnitCircle: "Unit circle",
      pipelineModeInline: "Inline",
      pipelineModeFile: "External .json",
      pipelineFileLabel: "Schedule JSON file",
      pipelineFileHelp: "Pick a Vault .json file or type a relative path",
      pipelineFilePickerEmpty: "(No .json files in Vault)",
      pipelineLayout: "Layout",
      pipelineTimeUnit: "Time unit",
      pipelineInlineHint: "Built-in 1F1B inline schedule ready; edit events in Source tab.",
      htmlSourceInline: "Inline HTML",
      htmlSourceFile: "Local .html file",
      htmlFilePickerLabel: "Vault HTML file",
      htmlFilePickerEmpty: "(No .html files in Vault; enter a path)",
      htmlCdnTemplates: "Quick library starters",
      htmlCdnHelp: "Click to insert starter code and auto-set network policy",
      htmlNetworkHelp: "Offline by default; enable CDN for Plotly/ECharts/Three.js/D3/Chart.js",
      htmlNetworkOffline: "Offline",
      htmlNetworkCdn: "Allow CDN",
      editInSourceBtn: "Edit in Source tab",
    },
  },
  fileView: {
    viewTitle: "FastViz view",
    canvasMode: "Canvas",
    sourceMode: "Source",
    save: "Save",
    revert: "Revert",
    copyEmbed: "Copy embed",
    copiedEmbed: "Embed link copied",
    copyEmbedFailed: "Failed to copy embed link",
    saved: "Saved .fastviz file",
    dirtyBadge: "Unsaved",
    validYaml: "Valid FastViz YAML",
    invalidYaml: (message) => `Validation error: ${message}`,
    sourcePlaceholder: "Edit .fastviz YAML configuration...",
  },
  embed: {
    edit: "Edit",
    editAria: (path) => `Open and edit ${path}`,
    missing: (linkpath) => `FastViz file not found: ${linkpath}`,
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
