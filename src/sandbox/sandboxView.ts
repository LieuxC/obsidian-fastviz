import { ResourceBag } from "../core/runtime/resourceBag";
import type { PlotStyle, SandboxParamPresetSpec, SandboxParamSpec, ThemeInfo } from "../core/types";
import type { Services } from "../main";
import { getSandboxStylePalette } from "../render/styles";
import { createSandboxParamControls, type SandboxParamControlsHandle } from "../render/ui/paramControls";

export interface SandboxModel {
  key: string;
  srcdoc: string;
  htmlHash: string;
  snapshotUrl: string | null;
  height: number;
  paramValues: Record<string, number | boolean>;
}

export type SandboxState = "STATIC" | "LOADED" | "DISPOSED";

export interface SandboxViewOptions {
  host: HTMLElement;
  model: SandboxModel;
  title: string;
  autoHeight: boolean;
  params?: SandboxParamSpec[];
  paramPresets?: SandboxParamPresetSpec[];
  style?: PlotStyle | null;
  ui?: boolean;
  printMode?: boolean;
  themeOverride?: ThemeInfo;
  services: Services;
}

export function createSandboxIframe(
  doc: Document,
  srcdoc: string,
  title: string,
): HTMLIFrameElement {
  const iframe = doc.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.setAttribute("title", title);
  iframe.srcdoc = srcdoc;
  return iframe;
}

function clampHeight(value: number): number {
  return Math.max(120, Math.min(2400, Math.trunc(value)));
}

export class SandboxView {
  readonly id = `fastviz-sandbox-${Math.random().toString(36).slice(2)}`;
  readonly root: HTMLDivElement;
  readonly stage: HTMLDivElement;
  readonly paramsBar: HTMLDivElement;
  private readonly staticLayer: HTMLDivElement;
  private readonly badge: HTMLSpanElement;
  private readonly reloadButton: HTMLButtonElement;
  private readonly resources: ResourceBag;
  private paramControlsHandle: SandboxParamControlsHandle | null = null;
  private state: SandboxState = "STATIC";
  private iframe: HTMLIFrameElement | null = null;
  private lease: ReturnType<Services["sandboxPool"]["request"]> = null;
  private hiddenTimer: number | null = null;
  private visible = false;
  private unloadPromise: Promise<void> | null = null;
  private srcdocEpoch = 0;
  private pendingReactivate = false;
  private nextSnapshotId = 1;
  private pendingSnapshot: { id: number; resolve: (url: string | null) => void; timer: number } | null = null;
  private pendingHeight: number | null = null;
  private removeMessageListener: (() => void) | null = null;
  private printReadyPromise: Promise<void> | null = null;
  private resolvePrintReady: (() => void) | null = null;
  private printSettleTimer: number | null = null;
  private printTimeoutTimer: number | null = null;
  private printSettled = false;

  constructor(private readonly options: SandboxViewOptions) {
    const { host, model, services } = options;
    const doc = host.ownerDocument;
    this.resources = new ResourceBag(services.diagnostics);

    this.root = doc.createElement("div");
    this.root.className = "fastviz fastviz-sandbox";
    this.root.dataset.plotStyle = this.resolvedStyle();

    const header = doc.createElement("div");
    header.className = "fastviz-header";
    const headerLeft = doc.createElement("div");
    headerLeft.className = "fastviz-header-meta";
    const title = doc.createElement("span");
    title.className = "fastviz-title";
    title.textContent = options.title;
    headerLeft.append(title);

    const toolbar = doc.createElement("div");
    toolbar.className = "fastviz-toolbar";
    const reloadButton = doc.createElement("button");
    reloadButton.type = "button";
    reloadButton.className = "fastviz-tool-button";
    reloadButton.textContent = "重新加载";
    reloadButton.setAttribute("aria-label", `重新加载 ${options.title}`);
    toolbar.append(reloadButton);
    this.reloadButton = reloadButton;
    header.append(headerLeft, toolbar);

    this.stage = doc.createElement("div");
    this.stage.className = "fastviz-sandbox-stage";
    this.stage.style.height = `${model.height}px`;
    this.staticLayer = doc.createElement("div");
    this.staticLayer.className = "fastviz-static";
    this.badge = doc.createElement("span");
    this.badge.className = "fastviz-badge";
    this.badge.hidden = true;
    this.stage.append(this.staticLayer, this.badge);

    this.paramsBar = doc.createElement("div");
    this.paramsBar.className = "fastviz-params";
    this.paramsBar.hidden = true;

    this.root.append(header, this.stage, this.paramsBar);
    host.replaceChildren(this.root);

    const params = options.params ?? [];
    const paramPresets = options.paramPresets ?? [];
    if (params.length > 0 || paramPresets.length > 0) {
      const handle = createSandboxParamControls(this.paramsBar, {
        params,
        presets: paramPresets,
        values: model.paramValues,
        diagnostics: services.diagnostics,
        scheduler: services.scheduler,
        onInput: (values) => this.applyParams(values),
        onChange: (values) => this.applyParams(values),
      });
      this.paramControlsHandle = handle;
      this.resources.add(handle);
    }

    this.resources.listen(this.staticLayer, "click", () => { void this.activate("user"); });
    this.resources.listen(this.reloadButton, "click", () => { void this.reload(); });
    this.renderStatic();
    this.syncBadge();

    if (options.printMode === true) {
      this.visible = true;
      this.activateForPrint();
      return;
    }

    const unobserve = services.visibility.observe(this.stage, (visible) => this.handleVisibility(visible));
    this.resources.add(unobserve);
    this.resources.add(services.theme.subscribe((theme) => this.sendTheme(theme)));
    if (services.onSettingsChange !== undefined) {
      this.resources.add(services.onSettingsChange(() => {
        this.syncBadge();
        this.root.dataset.plotStyle = this.resolvedStyle();
        this.sendTheme(services.theme.current);
      }));
    }
  }

  get currentState(): SandboxState {
    return this.state;
  }

  waitUntilReady(timeoutMs = 1500): Promise<void> {
    if (this.state === "DISPOSED" || this.printSettled) return Promise.resolve();
    if (this.printReadyPromise === null) {
      this.printReadyPromise = new Promise<void>((resolve) => {
        this.resolvePrintReady = resolve;
      });
    }
    if (this.printTimeoutTimer === null && timeoutMs >= 0) {
      this.printTimeoutTimer = this.resources.timeout(() => {
        this.printTimeoutTimer = null;
        this.completePrintReady();
      }, timeoutMs);
    }
    return this.printReadyPromise;
  }

  onRevoke(): void {
    this.paramControlsHandle?.stopAutoplay();
    this.srcdocEpoch += 1;
    this.pendingReactivate = false;
    this.abortSnapshotWait();
    if (this.unloadPromise === null) {
      void this.unload(false, false, false);
    }
  }

  renderFrame(): void {
    if (this.pendingHeight === null || !this.options.autoHeight || this.state === "DISPOSED") return;
    this.options.model.height = clampHeight(this.pendingHeight);
    this.stage.style.height = `${this.options.model.height}px`;
    this.pendingHeight = null;
  }

  async updateSrcdoc(nextSrcdoc: string, nextHtmlHash?: string): Promise<void> {
    if (this.state === "DISPOSED") return;
    const epoch = ++this.srcdocEpoch;
    if (this.state === "LOADED") {
      this.pendingReactivate = true;
    }
    this.clearHiddenTimer();
    this.options.model.srcdoc = nextSrcdoc;
    if (nextHtmlHash !== undefined) {
      this.options.model.htmlHash = nextHtmlHash;
    }
    this.options.model.snapshotUrl = null;

    if (this.unloadPromise !== null) {
      this.abortSnapshotWait();
      await this.unloadPromise;
    } else if (this.state === "LOADED") {
      await this.unload(false, false, false);
    }

    if (this.resources.disposed || this.srcdocEpoch !== epoch) return;
    const shouldReactivate = this.pendingReactivate;
    this.pendingReactivate = false;
    if (shouldReactivate) {
      await this.activate("user");
      return;
    }
    this.renderStatic();
  }

  dispose(): void {
    if (this.state === "DISPOSED") return;
    this.paramControlsHandle?.stopAutoplay();
    this.srcdocEpoch += 1;
    this.pendingReactivate = false;
    this.clearHiddenTimer();
    this.completePrintReady();
    this.state = "DISPOSED";
    this.abortSnapshotWait();
    this.unloadPromise = null;
    this.finishUnload(this.iframe);
    this.resources.dispose();
  }

  private resolvedStyle(): PlotStyle {
    return this.options.style ?? this.options.services.settings().defaultPlotStyle;
  }

  private applyParams(values: Record<string, number | boolean>): void {
    this.options.model.paramValues = { ...values };
    if (this.state === "LOADED") {
      this.post({ type: "fastviz:params", params: { ...this.options.model.paramValues } });
    }
  }

  private async reload(): Promise<void> {
    if (this.state === "DISPOSED") return;
    const epoch = ++this.srcdocEpoch;
    this.pendingReactivate = false;
    this.clearHiddenTimer();
    if (this.unloadPromise !== null) {
      this.abortSnapshotWait();
      await this.unloadPromise;
    } else if (this.state === "LOADED") {
      await this.unload(false, false, false);
    }
    if (this.resources.disposed || this.srcdocEpoch !== epoch) return;
    await this.activate("user");
  }

  private handleVisibility(visible: boolean): void {
    this.visible = visible;
    if (visible) {
      this.clearHiddenTimer();
      if (this.state === "LOADED") {
        this.post({ type: "fastviz:resume" });
      } else if (this.options.services.settings().autoActivate) {
        void this.activate("auto");
      }
      return;
    }
    this.paramControlsHandle?.stopAutoplay();
    if (this.state !== "LOADED") return;
    this.post({ type: "fastviz:suspend" });
    this.clearHiddenTimer();
    this.hiddenTimer = this.resources.timeout(() => {
      this.hiddenTimer = null;
      void this.unload(true, true, true);
    }, this.options.services.settings().sandboxHiddenUnloadMs);
  }

  private async activate(priority: "auto" | "user"): Promise<void> {
    if (this.state !== "STATIC" || this.resources.disposed) return;
    const lease = this.options.services.sandboxPool.request(this, priority);
    if (lease === null) return;
    this.lease = lease;
    this.options.services.diagnostics.inc("liveSandboxes");
    try {
      const iframe = createSandboxIframe(
        this.stage.ownerDocument,
        this.options.model.srcdoc,
        this.options.title,
      );
      iframe.className = "fastviz-sandbox-frame";
      this.iframe = iframe;
      const win = this.stage.ownerDocument.defaultView;
      if (win === null) throw new Error("沙箱没有所属窗口。");
      const listener = (event: MessageEvent): void => this.handleMessage(event);
      win.addEventListener("message", listener);
      this.options.services.diagnostics.inc("listeners");
      this.removeMessageListener = () => {
        win.removeEventListener("message", listener);
        this.options.services.diagnostics.dec("listeners");
      };
      this.stage.append(iframe);
      this.staticLayer.hidden = true;
      this.root.classList.add("is-loaded");
      this.state = "LOADED";
      this.syncBadge();
    } catch (error) {
      console.warn("[FastViz] sandbox activation failed", error);
      await this.unload(false, false, false);
    }
  }

  private activateForPrint(): void {
    if (this.state !== "STATIC" || this.resources.disposed) return;
    this.printReadyPromise = new Promise<void>((resolve) => {
      this.resolvePrintReady = resolve;
    });
    try {
      const iframe = createSandboxIframe(
        this.stage.ownerDocument,
        this.options.model.srcdoc,
        this.options.title,
      );
      iframe.className = "fastviz-sandbox-frame";
      this.iframe = iframe;
      const win = this.stage.ownerDocument.defaultView;
      if (win === null) throw new Error("沙箱没有所属窗口。");
      const listener = (event: MessageEvent): void => this.handleMessage(event);
      win.addEventListener("message", listener);
      this.options.services.diagnostics.inc("listeners");
      this.removeMessageListener = () => {
        win.removeEventListener("message", listener);
        this.options.services.diagnostics.dec("listeners");
      };
      this.resources.listen(iframe, "load", () => this.schedulePrintSettle(220));
      this.stage.append(iframe);
      this.staticLayer.hidden = true;
      this.root.classList.add("is-loaded");
      this.state = "LOADED";
      this.syncBadge();
    } catch (error) {
      console.warn("[FastViz] sandbox print activation failed", error);
      this.completePrintReady();
    }
  }

  private schedulePrintSettle(delayMs: number): void {
    if (this.printSettled || this.state === "DISPOSED") return;
    if (this.printSettleTimer !== null) {
      this.resources.clearTimeout(this.printSettleTimer);
    }
    this.printSettleTimer = this.resources.timeout(() => {
      this.printSettleTimer = null;
      this.completePrintReady();
    }, delayMs);
  }

  private completePrintReady(): void {
    if (this.printSettled) return;
    this.printSettled = true;
    if (this.printSettleTimer !== null) {
      this.resources.clearTimeout(this.printSettleTimer);
      this.printSettleTimer = null;
    }
    if (this.printTimeoutTimer !== null) {
      this.resources.clearTimeout(this.printTimeoutTimer);
      this.printTimeoutTimer = null;
    }
    const resolve = this.resolvePrintReady;
    this.resolvePrintReady = null;
    resolve?.();
  }

  private handleMessage(event: MessageEvent): void {
    const iframe = this.iframe;
    if (iframe === null || event.source !== iframe.contentWindow) return;
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    const message = data as Record<string, unknown>;
    if (typeof message.type !== "string") return;

    if (message.type === "fastviz:ready") {
      this.sendTheme(this.options.themeOverride ?? this.options.services.theme.current);
      this.post({ type: "fastviz:params", params: { ...this.options.model.paramValues } });
      if (!this.visible) this.post({ type: "fastviz:suspend" });
      if (this.options.printMode === true) this.schedulePrintSettle(260);
    } else if (message.type === "fastviz:resize") {
      if (!this.options.autoHeight || typeof message.height !== "number" || !Number.isFinite(message.height)) return;
      const clamped = clampHeight(message.height);
      if (this.options.printMode === true) {
        this.options.model.height = clamped;
        this.stage.style.height = `${clamped}px`;
      } else {
        this.pendingHeight = clamped;
        this.options.services.scheduler.request(this);
      }
    } else if (message.type === "fastviz:snapshot") {
      const pending = this.pendingSnapshot;
      if (pending === null || message.id !== pending.id) return;
      const url = typeof message.url === "string"
        && message.url.startsWith("data:image/png;base64,")
        && message.url.length <= 8 * 1024 * 1024
        ? message.url
        : null;
      this.resources.clearTimeout(pending.timer);
      this.pendingSnapshot = null;
      pending.resolve(url);
    }
  }

  private sendTheme(theme: ThemeInfo): void {
    if (this.state !== "LOADED") return;
    const style = this.resolvedStyle();
    const useThemeAccent = (this.options.style ?? null) === null;
    const palette = getSandboxStylePalette(style, theme, useThemeAccent);
    this.post({ type: "fastviz:theme", theme, palette });
  }

  private post(message: unknown): void {
    try {
      this.iframe?.contentWindow?.postMessage(message, "*");
    } catch {
      // An iframe may be navigating while it is being released.
    }
  }

  private unload(
    captureSnapshot: boolean,
    waitForSnapshot: boolean,
    allowAutoReactivate: boolean,
  ): Promise<void> {
    if (this.unloadPromise !== null) return this.unloadPromise;
    if (this.state === "STATIC" && this.iframe === null && this.lease === null) {
      return Promise.resolve();
    }
    const run = async (): Promise<void> => {
      this.paramControlsHandle?.stopAutoplay();
      this.clearHiddenTimer();
      const startIframe = this.iframe;
      const startEpoch = this.srcdocEpoch;
      if (captureSnapshot && startIframe !== null) {
        const snapshot = await this.requestSnapshot(waitForSnapshot ? 500 : 0);
        if (
          snapshot !== null
          && this.state !== "DISPOSED"
          && this.iframe === startIframe
          && this.srcdocEpoch === startEpoch
        ) {
          this.options.model.snapshotUrl = snapshot;
        }
        if (this.state === "DISPOSED" || this.iframe !== startIframe) {
          return;
        }
      }

      this.abortSnapshotWait();
      this.finishUnload(startIframe);
      if (this.state !== "DISPOSED") {
        this.state = "STATIC";
        this.staticLayer.hidden = false;
        this.renderStatic();
        this.syncBadge();
        if (
          allowAutoReactivate
          && this.srcdocEpoch === startEpoch
          && this.visible
          && this.options.services.settings().autoActivate
        ) {
          void this.activate("auto");
        }
      }
    };
    const promise = run().finally(() => {
      if (this.unloadPromise === promise) {
        this.unloadPromise = null;
      }
    });
    this.unloadPromise = promise;
    return promise;
  }

  private finishUnload(iframe: HTMLIFrameElement | null): void {
    this.removeMessageListener?.();
    this.removeMessageListener = null;
    this.root.classList.remove("is-loaded");
    if (iframe !== null) {
      try { iframe.src = "about:blank"; } catch { /* Ignore navigation errors during release. */ }
      iframe.remove();
    }
    this.iframe = null;
    this.options.services.scheduler.cancel(this);
    const lease = this.lease;
    this.lease = null;
    if (lease !== null) {
      this.options.services.sandboxPool.release(lease);
      this.options.services.diagnostics.dec("liveSandboxes");
    }
  }

  private abortSnapshotWait(): void {
    const pending = this.pendingSnapshot;
    if (pending === null) return;
    this.resources.clearTimeout(pending.timer);
    this.pendingSnapshot = null;
    pending.resolve(null);
  }

  private requestSnapshot(waitMs: number): Promise<string | null> {
    if (this.iframe === null) return Promise.resolve(null);
    const id = this.nextSnapshotId++;
    return new Promise((resolve) => {
      const timer = this.resources.timeout(() => {
        if (this.pendingSnapshot?.id !== id) return;
        this.pendingSnapshot = null;
        resolve(null);
      }, waitMs);
      this.pendingSnapshot = { id, resolve, timer };
      this.post({ type: "fastviz:snapshot-request", id });
    });
  }

  private renderStatic(): void {
    const doc = this.staticLayer.ownerDocument;
    this.staticLayer.replaceChildren();
    this.staticLayer.removeAttribute("tabindex");

    const snapshot = this.options.model.snapshotUrl;
    if (snapshot !== null) {
      const trigger = doc.createElement("button");
      trigger.type = "button";
      trigger.className = "fastviz-sandbox-snapshot-btn";
      trigger.setAttribute("aria-label", `${this.options.title}，点击恢复交互式演示`);
      const image = doc.createElement("img");
      image.className = "fastviz-sandbox-snapshot";
      image.src = snapshot;
      image.alt = this.options.title;
      const pill = doc.createElement("span");
      pill.className = "fastviz-sandbox-resume-pill";
      pill.textContent = "▶ 点击继续交互";
      trigger.append(image, pill);
      this.staticLayer.append(trigger);
      return;
    }

    const button = doc.createElement("button");
    button.type = "button";
    button.className = "fastviz-sandbox-placeholder";
    button.setAttribute("aria-label", `${this.options.title}，点击加载交互式演示`);
    const heading = doc.createElement("strong");
    heading.textContent = this.options.title;
    const sub = doc.createElement("span");
    sub.textContent = "交互式 HTML 演示（点击加载）";
    button.append(heading, sub);
    this.staticLayer.append(button);
  }

  private syncBadge(): void {
    if (this.options.services.settings().showDiagnosticsBadge) {
      this.badge.textContent = this.state;
      this.badge.hidden = false;
    } else {
      this.badge.hidden = true;
    }
  }

  private clearHiddenTimer(): void {
    if (this.hiddenTimer === null) return;
    this.resources.clearTimeout(this.hiddenTimer);
    this.hiddenTimer = null;
  }
}
