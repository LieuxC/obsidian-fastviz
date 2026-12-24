import { Modal, type App } from "obsidian";

export abstract class ResultModal<T> extends Modal {
  private settled = false;
  private resolveFn: ((value: T) => void) | null = null;

  constructor(app: App, private readonly cancelValue: T) {
    super(app);
  }

  wait(): Promise<T> {
    return new Promise<T>((resolve) => {
      this.resolveFn = resolve;
      this.open();
    });
  }

  protected finish(value: T): void {
    if (this.settled) return;
    this.settled = true;
    const resolve = this.resolveFn;
    this.resolveFn = null;
    this.close();
    resolve?.(value);
  }

  override onClose(): void {
    this.contentEl.replaceChildren();
    if (!this.settled) {
      this.settled = true;
      this.resolveFn?.(this.cancelValue);
      this.resolveFn = null;
    }
  }
}
