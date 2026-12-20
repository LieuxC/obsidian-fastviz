import type { Plugin } from "obsidian";
import type { ThemeInfo, ThemeSource } from "../src/core/types";
import { readThemeInfo, themeInfoEquals } from "../src/render/theme";

type ThemeReader = () => ThemeInfo;

export class ThemeWatcher implements ThemeSource {
  private theme: ThemeInfo;
  private readonly subscribers = new Set<(theme: ThemeInfo) => void>();
  private isDisposed = false;

  constructor(plugin: Plugin, private readonly readTheme: ThemeReader = () => readThemeInfo(activeDocument)) {
    this.theme = { ...this.readTheme() };
    const eventRef = plugin.app.workspace.on("css-change", this.handleCssChange);
    plugin.registerEvent(eventRef);
  }

  get current(): ThemeInfo {
    return this.theme;
  }

  subscribe(fn: (theme: ThemeInfo) => void): () => void {
    if (this.isDisposed) return () => undefined;
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.subscribers.clear();
  }

  private readonly handleCssChange = (): void => {
    if (this.isDisposed) return;
    let next: ThemeInfo;
    try {
      next = this.readTheme();
    } catch (error) {
      console.error("[FastViz] failed to read the Obsidian theme", error);
      return;
    }
    if (themeInfoEquals(this.theme, next)) return;

    this.theme = { ...next };
    for (const subscriber of [...this.subscribers]) {
      if (!this.subscribers.has(subscriber)) continue;
      try {
        subscriber(this.theme);
      } catch (error) {
        console.error("[FastViz] theme subscriber failed", error);
      }
    }
  };
}
