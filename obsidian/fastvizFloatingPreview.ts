import type { App, EventRef } from "obsidian";
import type { FastVizDocument, YamlStringifier } from "../src/core/config/document";
import type { YamlParser } from "../src/core/config/plot3dConfig";
import { getUiStrings } from "../src/core/i18n";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { Services } from "../src/main";
import { applyCssProps } from "../src/render/svg/svgUtil";
import { FastVizRendererHost } from "./fastvizRendererHost";

export interface FloatingPreviewAnchorRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface FloatingPreviewRectInput {
  readonly anchorRect: FloatingPreviewAnchorRect;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly expanded: boolean;
  readonly dragOffset: { readonly dx: number; readonly dy: number };
}

export interface FloatingPreviewRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly stageHeight: number;
}

const SAFE_TOP = 46;
const SAFE_BOTTOM = 28;
const SAFE_LEFT = 16;
const SIDEBAR_GAP = 14;
const MIN_FLOATING_WIDTH = 320;
const MIN_VIEWPORT_WIDTH = 760;
const HEADER_CHROME_HEIGHT = 44;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeFloatingPreviewRect(input: FloatingPreviewRectInput): FloatingPreviewRect | null {
  const { anchorRect, viewportWidth, viewportHeight, expanded, dragOffset } = input;
  if (!(anchorRect.width > 0) || !(anchorRect.height > 0)) return null;
  if (!(viewportWidth >= MIN_VIEWPORT_WIDTH) || !(viewportHeight > 0)) return null;

  const availableLeft = anchorRect.left - SIDEBAR_GAP - SAFE_LEFT;
  if (availableLeft < MIN_FLOATING_WIDTH) return null;

  const desiredW = expanded ? 620 : 460;
  const desiredH = expanded ? 480 : 380;
  const width = Math.floor(Math.min(desiredW, availableLeft));
  const maxH = Math.max(240, viewportHeight - SAFE_TOP - SAFE_BOTTOM);
  const height = Math.floor(Math.min(desiredH, maxH));

  const maxLeft = Math.max(SAFE_LEFT, anchorRect.left - SIDEBAR_GAP - width);
  const maxTop = Math.max(SAFE_TOP, viewportHeight - height - SAFE_BOTTOM);

  const baseLeft = maxLeft;
  const baseTop = clamp(anchorRect.top + 12, SAFE_TOP, maxTop);

  const left = Math.round(clamp(baseLeft + dragOffset.dx, SAFE_LEFT, maxLeft));
  const top = Math.round(clamp(baseTop + dragOffset.dy, SAFE_TOP, maxTop));
  const stageHeight = Math.max(180, height - HEADER_CHROME_HEIGHT - 16);

  return { left, top, width, height, stageHeight };
}

type ObsidianBodyEl = {
  createDiv?: (opts?: { cls?: string }) => HTMLDivElement;
};

export function canMountFloatingPreview(anchorEl: HTMLElement | null, isMobile: boolean): boolean {
  if (isMobile || anchorEl === null) return false;
  const doc = anchorEl.ownerDocument;
  const body = doc?.body as ObsidianBodyEl | null | undefined;
  const win = doc?.defaultView;
  if (body === null || body === undefined || typeof body.createDiv !== "function") return false;
  if (win === null || win === undefined) return false;
  if (typeof anchorEl.getBoundingClientRect !== "function") return false;
  const rect = anchorEl.getBoundingClientRect();
  return computeFloatingPreviewRect({
    anchorRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    viewportWidth: win.innerWidth || 0,
    viewportHeight: win.innerHeight || 0,
    expanded: false,
    dragOffset: { dx: 0, dy: 0 },
  }) !== null;
}

export interface FastVizFloatingPreviewOptions {
  app: App;
  services: Services;
  anchorEl: HTMLElement;
  sourcePath: string;
  parseYaml: YamlParser;
  stringifyYaml: YamlStringifier;
  onHide?: () => void;
  onExpandedChange?: (expanded: boolean) => void;
}

export class FastVizFloatingPreview {
  private readonly resources: ResourceBag;
  private portalEl: HTMLDivElement | null = null;
  private dotEl: HTMLSpanElement | null = null;
  private badgeEl: HTMLSpanElement | null = null;
  private titleEl: HTMLSpanElement | null = null;
  private sizeBtnEl: HTMLButtonElement | null = null;
  private stageEl: HTMLDivElement | null = null;
  private errorEl: HTMLDivElement | null = null;
  private host: FastVizRendererHost | null = null;
  private lastDoc: FastVizDocument | null = null;
  private lastBuilder: ((doc: FastVizDocument, height: number) => FastVizDocument) | null = null;
  private expanded = false;
  private userHidden = false;
  private dragOffset = { dx: 0, dy: 0 };
  private currentStageHeight = 320;
  private disposed = false;

  constructor(private readonly options: FastVizFloatingPreviewOptions) {
    this.resources = new ResourceBag(options.services.diagnostics);
    this.mountPortal();
  }

  get element(): HTMLDivElement | null {
    return this.portalEl;
  }

  get isExpanded(): boolean {
    return this.expanded;
  }

  get isHidden(): boolean {
    return this.userHidden;
  }

  get stageHeight(): number {
    return this.currentStageHeight;
  }

  setDocument(
    doc: FastVizDocument,
    previewDocBuilder: (doc: FastVizDocument, height: number) => FastVizDocument,
  ): void {
    if (this.disposed || this.stageEl === null) return;
    this.lastDoc = doc;
    this.lastBuilder = previewDocBuilder;
    this.updateHeaderMeta(doc);
    this.reposition();

    const previewDoc = previewDocBuilder(doc, this.currentStageHeight);
    if (this.host !== null) {
      this.host.updateDocument(previewDoc);
      return;
    }
    const host = new FastVizRendererHost({
      containerEl: this.stageEl,
      app: this.options.app,
      services: this.options.services,
      sourcePath: this.options.sourcePath,
      mode: "preview",
      parseYaml: this.options.parseYaml,
      stringifyYaml: this.options.stringifyYaml,
    });
    this.host = host;
    host.mountDocument(previewDoc);
  }

  setError(message: string | null): void {
    if (this.disposed) return;
    const hasErr = message !== null && message.length > 0;
    this.dotEl?.classList.toggle("is-error", hasErr);
    if (this.errorEl !== null) {
      this.errorEl.hidden = !hasErr;
      this.errorEl.textContent = hasErr ? message : "";
    }
  }

  setHidden(hidden: boolean): void {
    if (this.disposed) return;
    this.userHidden = hidden;
    this.reposition();
  }

  setExpanded(expanded: boolean): void {
    if (this.disposed || this.expanded === expanded) return;
    this.expanded = expanded;
    const ins = getUiStrings().inspector;
    if (this.sizeBtnEl !== null) {
      this.sizeBtnEl.textContent = expanded ? ins.draftFloatingStandard : ins.draftFloatingLarge;
    }
    this.reposition();
    if (this.lastDoc !== null && this.lastBuilder !== null) {
      const previewDoc = this.lastBuilder(this.lastDoc, this.currentStageHeight);
      this.host?.updateDocument(previewDoc);
    }
    this.options.onExpandedChange?.(expanded);
  }

  reposition(): void {
    if (this.disposed || this.portalEl === null) return;
    const win = this.options.anchorEl.ownerDocument?.defaultView ?? null;
    if (win === null || typeof this.options.anchorEl.getBoundingClientRect !== "function") {
      this.portalEl.hidden = true;
      return;
    }
    const rect = this.options.anchorEl.getBoundingClientRect();
    const computed = computeFloatingPreviewRect({
      anchorRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      viewportWidth: win.innerWidth || 0,
      viewportHeight: win.innerHeight || 0,
      expanded: this.expanded,
      dragOffset: this.dragOffset,
    });
    if (computed === null) {
      this.portalEl.hidden = true;
      return;
    }
    this.currentStageHeight = computed.stageHeight;
    applyCssProps(this.portalEl, {
      "--fv-float-left": `${computed.left}px`,
      "--fv-float-top": `${computed.top}px`,
      "--fv-float-width": `${computed.width}px`,
      "--fv-float-height": `${computed.height}px`,
    });
    this.portalEl.hidden = this.userHidden;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const host = this.host;
    this.host = null;
    host?.dispose();
    this.resources.dispose();
    const portal = this.portalEl;
    this.portalEl = null;
    this.dotEl = null;
    this.badgeEl = null;
    this.titleEl = null;
    this.sizeBtnEl = null;
    this.stageEl = null;
    this.errorEl = null;
    this.lastDoc = null;
    this.lastBuilder = null;
    portal?.remove();
  }

  private updateHeaderMeta(doc: FastVizDocument): void {
    const ins = getUiStrings().inspector;
    if (this.badgeEl !== null) {
      this.badgeEl.textContent = doc.type.toUpperCase();
      this.badgeEl.setAttribute("data-fv-type", doc.type);
    }
    if (this.titleEl !== null) {
      const label = typeof doc.title === "string" && doc.title.trim().length > 0
        ? doc.title.trim()
        : ins.draftPreviewTitle;
      this.titleEl.textContent = label;
    }
  }

  private mountPortal(): void {
    const doc = this.options.anchorEl.ownerDocument;
    const body = doc?.body as ObsidianBodyEl | null | undefined;
    if (body === null || body === undefined || typeof body.createDiv !== "function") return;
    const ins = getUiStrings().inspector;

    const portal = body.createDiv({ cls: "fastviz-floating-preview" });
    portal.setAttribute("role", "region");
    portal.setAttribute("aria-label", ins.draftPreviewTitle);
    this.portalEl = portal;

    const header = portal.createDiv({
      cls: "fastviz-floating-preview-header",
      attr: { title: ins.draftFloatingDragHint },
    });
    const titleGroup = header.createDiv({ cls: "fastviz-floating-preview-title-group" });
    this.dotEl = titleGroup.createSpan({ cls: "fastviz-draft-preview-dot" });
    this.badgeEl = titleGroup.createSpan({
      cls: "fastviz-inspector-type-pill fastviz-draft-preview-badge",
      text: "PLOT",
    });
    this.titleEl = titleGroup.createSpan({
      cls: "fastviz-floating-preview-title",
      text: ins.draftPreviewTitle,
    });

    const controls = header.createDiv({ cls: "fastviz-draft-preview-controls" });
    const sizeBtn = controls.createEl("button", {
      cls: "fastviz-draft-preview-btn",
      text: ins.draftFloatingLarge,
      attr: { type: "button", "data-action": "toggle-floating-size" },
    });
    this.resources.listen(sizeBtn, "click", (event) => {
      event.stopPropagation();
      this.setExpanded(!this.expanded);
    });
    this.sizeBtnEl = sizeBtn;

    const hideBtn = controls.createEl("button", {
      cls: "fastviz-draft-preview-btn",
      text: "×",
      attr: {
        type: "button",
        "data-action": "hide-floating-preview",
        "aria-label": ins.draftFloatingHide,
        title: ins.draftFloatingHide,
      },
    });
    this.resources.listen(hideBtn, "click", (event) => {
      event.stopPropagation();
      this.setHidden(true);
      this.options.onHide?.();
    });

    this.stageEl = portal.createDiv({ cls: "fastviz-floating-preview-stage" });

    const errorBanner = portal.createDiv({
      cls: "fastviz-inspector-error-banner fastviz-draft-preview-error",
      attr: { role: "status" },
    });
    errorBanner.hidden = true;
    this.errorEl = errorBanner;

    this.attachDragHandlers(header);
    this.attachLayoutWatchers();
    this.reposition();
  }

  private attachDragHandlers(header: HTMLDivElement): void {
    const win = this.options.anchorEl.ownerDocument?.defaultView ?? null;
    if (win === null) return;

    this.resources.listen(header, "dblclick", (event) => {
      const target = event.target as HTMLElement | null;
      if (target !== null && typeof target.closest === "function" && target.closest("button") !== null) return;
      this.dragOffset = { dx: 0, dy: 0 };
      this.reposition();
    });

    this.resources.listen(header, "pointerdown", ((event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target !== null && typeof target.closest === "function" && target.closest("button") !== null) return;
      if (event.button !== 0 && event.pointerType === "mouse") return;
      const startX = event.clientX;
      const startY = event.clientY;
      const originDx = this.dragOffset.dx;
      const originDy = this.dragOffset.dy;

      const onMove = (moveEv: Event): void => {
        const ptr = moveEv as PointerEvent;
        this.dragOffset = {
          dx: originDx + (ptr.clientX - startX),
          dy: originDy + (ptr.clientY - startY),
        };
        this.reposition();
      };
      const onEnd = (): void => {
        win.removeEventListener("pointermove", onMove);
        win.removeEventListener("pointerup", onEnd);
        win.removeEventListener("pointercancel", onEnd);
      };
      win.addEventListener("pointermove", onMove);
      win.addEventListener("pointerup", onEnd);
      win.addEventListener("pointercancel", onEnd);
      this.resources.add(onEnd);
    }) as EventListener);
  }

  private attachLayoutWatchers(): void {
    const win = this.options.anchorEl.ownerDocument?.defaultView ?? null;
    if (win !== null && typeof win.addEventListener === "function") {
      this.resources.listen(win, "resize", () => this.reposition());
    }
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => this.reposition());
      ro.observe(this.options.anchorEl);
      this.resources.add(() => ro.disconnect());
    }
    const workspace = this.options.app.workspace;
    if (typeof workspace?.on === "function" && typeof workspace?.offref === "function") {
      const track = (ref: EventRef): void => {
        this.options.services.diagnostics.inc("listeners");
        this.resources.add(() => {
          try {
            workspace.offref(ref);
          } finally {
            this.options.services.diagnostics.dec("listeners");
          }
        });
      };
      track(workspace.on("layout-change", () => this.reposition()));
      track(workspace.on("active-leaf-change", () => this.reposition()));
    }
  }
}
