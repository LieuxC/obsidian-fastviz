import { ResourceBag } from "../core/runtime/resourceBag";
import type { Services } from "../main";
import type { ThemeInfo } from "../core/types";

export interface SandboxModel {
  key: string;
  srcdoc: string;
  snapshotUrl: string | null;
  height: number;
}

export type SandboxState = "STATIC" | "LOADED" | "DISPOSED";

export interface SandboxViewOptions {
  host: HTMLElement;
  model: SandboxModel;
  title: string;
  autoHeight: boolean;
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
  private readonly staticLayer: HTMLDivElement;
  private readonly badge: HTMLSpanElement;
  private readonly reloadButton: HTMLButtonElement;
  private readonly resources: ResourceBag;
  private state: SandboxState = "STATIC";
  private iframe: HTMLIFrameElement | null = null;
  private lease: ReturnType<Services["sandboxPool"]["request"]> = null;
  private hiddenTimer: number | null = null;
  private visible = false;
  private unloading = false;
  private nextSnapshotId = 1;
  private pendingSnapshot: { id: number; resolve: (url: string | null) => void; timer: number } | null = null;
  private pendingHeight: number | null = null;
  private removeMessageListener: (() => void) | null = null;

  constructor(private readonly options: SandboxViewOptions) {
    const { host, model, services } = options;
    const doc = host.ownerDocument;
    this.resources = new ResourceBag(services.diagnostics);

    this.root = doc.createElement("div");
    this.root.className = "fastviz fastviz-sandbox";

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
    this.root.append(header, this.stage);
    host.replaceChildren(this.root);

    this.resources.listen(this.staticLayer, "click", () => { void this.activate("user"); });
    this.resources.listen(this.reloadButton, "click", () => { void this.reload(); });
    this.renderStatic();
    this.syncBadge();

    const unobserve = services.visibility.observe(this.stage, (visible) => this.handleVisibility(visible));
    this.resources.add(unobserve);
    this.resources.add(services.theme.subscribe((theme) => this.sendTheme(theme)));
    if (services.onSettingsChange !== undefined) {
      this.resources.add(services.onSettingsChange(() => this.syncBadge()));
    }
  }

  get currentState(): SandboxState {
    return this.state;
  }

  onRevoke(): void {
    this.abortSnapshotWait();
    this.unloading = false;
    void this.unload(false, false, false);
  }

  renderFrame(): void {
    if (this.pendingHeight === null || !this.options.autoHeight || this.state === "DISPOSED") return;
    this.options.model.height = clampHeight(this.pendingHeight);
    this.stage.style.height = `${this.options.model.height}px`;
    this.pendingHeight = null;
  }

  dispose(): void {
    if (this.state === "DISPOSED") return;
    this.clearHiddenTimer();
    this.state = "DISPOSED";
    this.abortSnapshotWait();
    this.unloading = false;
    this.finishUnload(this.iframe);
    this.resources.dispose();
  }

  private async reload(): Promise<void> {
    if (this.state === "DISPOSED") return;
    if (this.state === "LOADED") {
      await this.unload(false, false, false);
    }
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
      this.state = "LOADED";
      this.syncBadge();
    } catch (error) {
      console.warn("[FastViz] sandbox activation failed", error);
      await this.unload(false, false, false);
    }
  }

  private handleMessage(event: MessageEvent): void {
    const iframe = this.iframe;
    if (iframe === null || event.source !== iframe.contentWindow) return;
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null) return;
    const message = data as Record<string, unknown>;
    if (typeof message.type !== "string") return;

    if (message.type === "fastviz:ready") {
      this.sendTheme(this.options.services.theme.current);
      if (!this.visible) this.post({ type: "fastviz:suspend" });
    } else if (message.type === "fastviz:resize") {
      if (!this.options.autoHeight || typeof message.height !== "number" || !Number.isFinite(message.height)) return;
      this.pendingHeight = clampHeight(message.height);
      this.options.services.scheduler.request(this);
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
    this.post({ type: "fastviz:theme", theme });
  }

  private post(message: unknown): void {
    try {
      this.iframe?.contentWindow?.postMessage(message, "*");
    } catch {
      // An iframe may be navigating while it is being released.
    }
  }

  private async unload(
    captureSnapshot: boolean,
    waitForSnapshot: boolean,
    allowAutoReactivate: boolean,
  ): Promise<void> {
    if (this.unloading) return;
    if (this.state === "STATIC" && this.iframe === null && this.lease === null) return;
    this.unloading = true;
    this.clearHiddenTimer();
    const iframe = this.iframe;
    if (captureSnapshot && iframe !== null) {
      const snapshot = await this.requestSnapshot(waitForSnapshot ? 500 : 0);
      if (snapshot !== null) this.options.model.snapshotUrl = snapshot;
      if (this.state === "DISPOSED" || this.iframe !== iframe) {
        this.unloading = false;
        return;
      }
    }

    this.pendingSnapshot?.resolve(null);
    if (this.pendingSnapshot !== null) this.resources.clearTimeout(this.pendingSnapshot.timer);
    this.pendingSnapshot = null;
    this.finishUnload(iframe);
    if (this.state !== "DISPOSED") {
      this.state = "STATIC";
      this.staticLayer.hidden = false;
      this.renderStatic();
      this.syncBadge();
      if (allowAutoReactivate && this.visible && this.options.services.settings().autoActivate) {
        void this.activate("auto");
      }
    }
    this.unloading = false;
  }

  private finishUnload(iframe: HTMLIFrameElement | null): void {
    this.removeMessageListener?.();
    this.removeMessageListener = null;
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
