import { describe, expect, it, vi } from "vitest";
import type { Plugin } from "obsidian";
import { sampleColormap } from "../../src/render/colormap";
import { readThemeInfo, themeInfoEquals } from "../../src/render/theme";
import { ThemeWatcher } from "../../obsidian/themeWatcher";
import type { ThemeInfo } from "../../src/core/types";

describe("sampleColormap", () => {
  it("writes the endpoint colors as normalized RGB values", () => {
    const out = new Float32Array(5);
    sampleColormap("viridis", 0, out, 1);
    expect(out[1]).toBeCloseTo(68 / 255, 6);
    expect(out[2]).toBeCloseTo(1 / 255, 6);
    expect(out[3]).toBeCloseTo(84 / 255, 6);

    sampleColormap("coolwarm", 1, out, 1);
    expect(out[1]).toBeCloseTo(180 / 255, 6);
    expect(out[2]).toBeCloseTo(4 / 255, 6);
    expect(out[3]).toBeCloseTo(38 / 255, 6);
  });

  it("clamps the sample position and validates the output buffer", () => {
    const out = new Float32Array(3);
    sampleColormap("viridis", -10, out, 0);
    expect(out[0]).toBeCloseTo(68 / 255, 6);
    sampleColormap("viridis", 10, out, 0);
    expect(out[0]).toBeCloseTo(253 / 255, 6);
    expect(() => sampleColormap("viridis", 0.5, out, 1)).toThrow();
  });
});

describe("theme reading and watching", () => {
  it("reads Obsidian theme variables from the owning document", () => {
    const variables: Record<string, string> = {
      "--text-normal": " #eeeeee ",
      "--text-muted": "#aaaaaa",
      "--background-modifier-border": "#444444",
      "--interactive-accent": "#8877ff",
      "--background-primary": "#222222",
      "--font-interface": "Inter, sans-serif",
    };
    const body = { classList: { contains: (name: string) => name === "theme-dark" } };
    const doc = {
      body,
      defaultView: {
        getComputedStyle: vi.fn(() => ({ getPropertyValue: (name: string) => variables[name] ?? "" })),
      },
    } as unknown as Document;

    expect(readThemeInfo(doc)).toEqual({
      mode: "dark",
      textColor: "#eeeeee",
      mutedColor: "#aaaaaa",
      gridColor: "#444444",
      accentColor: "#8877ff",
      backgroundColor: "#222222",
      fontFamily: "Inter, sans-serif",
    });
  });

  it("notifies once when a theme changes and ignores identical css-change events", () => {
    let theme: ThemeInfo = {
      mode: "light",
      textColor: "#222",
      mutedColor: "#666",
      gridColor: "#ddd",
      accentColor: "#70f",
      backgroundColor: "#fff",
      fontFamily: "sans-serif",
    };
    let onCssChange: (() => void) | undefined;
    const plugin = {
      app: {
        workspace: {
          on: vi.fn((_event: string, callback: () => void) => {
            onCssChange = callback;
            return {};
          }),
        },
      },
      registerEvent: vi.fn(),
    } as unknown as Plugin;
    const watcher = new ThemeWatcher(plugin, () => theme);
    const received: ThemeInfo[] = [];
    const unsubscribe = watcher.subscribe((next) => received.push(next));

    onCssChange?.();
    expect(received).toHaveLength(0);
    theme = { ...theme, mode: "dark", backgroundColor: "#222" };
    onCssChange?.();
    onCssChange?.();
    expect(received).toHaveLength(1);
    expect(received[0]?.mode).toBe("dark");
    expect(themeInfoEquals(watcher.current, theme)).toBe(true);

    unsubscribe();
    theme = { ...theme, accentColor: "#f00" };
    onCssChange?.();
    expect(received).toHaveLength(1);
    watcher.dispose();
  });
});
