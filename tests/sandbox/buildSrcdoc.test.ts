import { describe, expect, it, vi } from "vitest";
import { PLOT_STYLES, type ThemeInfo } from "../../src/core/types";
import { getSandboxStylePalette } from "../../src/render/styles";
import { buildSrcdoc } from "../../src/sandbox/buildSrcdoc";
import { buildCsp } from "../../src/sandbox/csp";
import { SDK_SOURCE } from "../../src/sandbox/sdkSource";
import { createSandboxIframe } from "../../src/sandbox/sandboxView";
import { SANDBOX_UI_CSS } from "../../src/sandbox/uiStyles";

const LIGHT_THEME: ThemeInfo = {
  mode: "light",
  textColor: "#1f2937",
  mutedColor: "#6b7280",
  gridColor: "#e5e7eb",
  accentColor: "#7c6af7",
  backgroundColor: "#ffffff",
  fontFamily: "Inter, sans-serif",
};

const DARK_THEME: ThemeInfo = {
  mode: "dark",
  textColor: "#f3f4f6",
  mutedColor: "#9ca3af",
  gridColor: "#374151",
  accentColor: "#9d8cff",
  backgroundColor: "#1e1e1e",
  fontFamily: "Inter, sans-serif",
};

function extractBootstrapAndSdkScript(srcdoc: string): string {
  const start = srcdoc.indexOf("<script>");
  const end = srcdoc.lastIndexOf("</script>");
  if (start < 0 || end < 0) throw new Error("Missing <script> in srcdoc");
  return srcdoc.slice(start + "<script>".length, end);
}

function createSdkHarness(srcdoc: string) {
  const posted: unknown[] = [];
  const attrs = new Map<string, string>();
  const cssVars = new Map<string, string>();
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  const docListeners = new Map<string, Array<(ev: unknown) => void>>();
  const dispatchedEvents: Array<{ type: string; detail: unknown }> = [];

  const parentWin = {
    postMessage: vi.fn((msg: unknown) => {
      posted.push(msg);
    }),
  };

  const docEl = {
    scrollHeight: 320,
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    style: {
      setProperty: (name: string, value: string) => cssVars.set(name, value),
      getPropertyValue: (name: string) => cssVars.get(name) ?? "",
    },
  };

  class MockCustomEvent {
    readonly type: string;
    readonly detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  const fakeWin: Record<string, unknown> = {
    parent: parentWin,
    requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(0), 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      dispatchedEvents.push({ type: ev.type, detail: ev.detail });
      return true;
    },
    CustomEvent: MockCustomEvent,
  };
  fakeWin.window = fakeWin;

  const fakeDoc = {
    readyState: "complete",
    documentElement: docEl,
    body: { scrollHeight: 320 },
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    querySelectorAll: () => [],
  };

  function FakeCanvasElement() {}
  FakeCanvasElement.prototype.getContext = function () {
    return null;
  };

  const script = extractBootstrapAndSdkScript(srcdoc);
  const runSdk = new Function(
    "window",
    "document",
    "HTMLCanvasElement",
    "CustomEvent",
    script,
  ) as (
    win: unknown,
    doc: unknown,
    canvasCtor: unknown,
    customEventCtor: unknown,
  ) => void;
  runSdk(fakeWin, fakeDoc, FakeCanvasElement, MockCustomEvent);

  return {
    fakeWin,
    parentWin,
    posted,
    attrs,
    cssVars,
    dispatchedEvents,
    dispatchMessage: (data: unknown, source: unknown = parentWin) => {
      for (const fn of winListeners.get("message") ?? []) {
        fn({ data, source });
      }
    },
  };
}

describe("sandbox srcdoc & SDK", () => {
  it("builds a quote-free CSP and fully disables network connections in none mode", () => {
    const csp = buildCsp("none");

    expect(csp).not.toContain('"');
    expect(csp).toContain("connect-src 'none'");
    expect(csp).not.toContain("https://");
    expect(csp).not.toContain("cdn.jsdelivr.net");
    expect(csp).not.toContain("unpkg.com");

    const cdnCsp = buildCsp("cdn");
    expect(cdnCsp).toContain("https://cdn.jsdelivr.net");
    expect(cdnCsp).toContain("connect-src https://cdn.jsdelivr.net");

    const offlineSrcdoc = buildSrcdoc("<body>offline</body>", { network: "none", sdk: SDK_SOURCE });
    expect(offlineSrcdoc).toContain("connect-src 'none'");
    expect(offlineSrcdoc).not.toContain("https://cdn.jsdelivr.net");
  });

  it("prepends standards mode, CSP, and SDK before the original HTML", () => {
    const html = "<!doctype html><html><head><title>Cube</title></head><body>demo</body></html>";
    const srcdoc = buildSrcdoc(html, { network: "none", sdk: SDK_SOURCE });

    expect(srcdoc.startsWith("<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\"")).toBe(true);
    expect(SDK_SOURCE).not.toContain("</script>");
    expect(SDK_SOURCE).toContain('"require", "process", "module"');
    expect(srcdoc.endsWith(html)).toBe(true);
  });

  it("injects SANDBOX_UI_CSS only when ui === true and keeps styles free of closing style tags", () => {
    expect(SANDBOX_UI_CSS.toLowerCase()).not.toContain("</style>");
    expect(SANDBOX_UI_CSS).toContain(".fv-root");
    expect(SANDBOX_UI_CSS).toContain(".fv-btn-primary");

    const html = "<html><body>demo</body></html>";
    const withoutUi = buildSrcdoc(html, { network: "none", sdk: SDK_SOURCE, ui: false });
    const withUi = buildSrcdoc(html, { network: "none", sdk: SDK_SOURCE, ui: true });

    expect(withoutUi).not.toContain("<style>");
    expect(withUi).toContain("<style>");
    expect(withUi).toContain(".fv-root");
  });

  it("escapes HTML/script breakout sequences and keeps __proto__ harmless in embedded JSON", () => {
    const evilProps: Record<string, unknown> = {
      snippet: "</script><script>alert(1)</script>",
      sep: "a\u2028b\u2029c",
    };
    Object.defineProperty(evilProps, "__proto__", {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });

    const srcdoc = buildSrcdoc("<body>ok</body>", {
      network: "none",
      sdk: SDK_SOURCE,
      props: evilProps,
    });

    const scriptContent = extractBootstrapAndSdkScript(srcdoc);
    expect(scriptContent).not.toContain("</script>");
    expect(scriptContent).not.toContain("\u2028");
    expect(scriptContent).not.toContain("\u2029");

    const harness = createSdkHarness(srcdoc);
    const fastviz = harness.fakeWin.fastviz as { props: Record<string, unknown> };
    expect(fastviz.props.snippet).toBe("</script><script>alert(1)</script>");
    expect(fastviz.props.sep).toBe("a\u2028b\u2029c");
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(harness.fakeWin.__FASTVIZ_BOOTSTRAP__).toBeUndefined();
  });

  it("computes concrete hex/rgb SandboxPalette presets across all 5 styles and light/dark themes", () => {
    for (const style of PLOT_STYLES) {
      for (const theme of [LIGHT_THEME, DARK_THEME]) {
        const styled = getSandboxStylePalette(style, theme, false);
        expect(styled.style).toBe(style);
        expect(styled.mode).toBe(theme.mode);
        expect(styled.panel).toMatch(/^#[0-9a-f]{6}$/i);
        expect(styled.border).toMatch(/^#[0-9a-f]{6}$/i);
        expect(styled.panel).not.toContain("color-mix");
        expect(styled.c1).toBeTruthy();
        expect(styled.c6).toBeTruthy();

        const inherited = getSandboxStylePalette(style, theme, true);
        expect(inherited.accent).toBe(theme.accentColor);
      }
    }
  });

  it("applies initialTheme/initialPalette synchronously and preserves bidirectional SDK & CSS variable compatibility", () => {
    const initialPalette = getSandboxStylePalette("sunset", LIGHT_THEME, false);
    const srcdoc = buildSrcdoc("<body>demo</body>", {
      network: "none",
      sdk: SDK_SOURCE,
      props: { title: "Pendulum", steps: 120 },
      initialParams: { freq: 2.5, damped: true },
      style: "sunset",
      initialTheme: LIGHT_THEME,
      initialPalette,
    });

    const harness = createSdkHarness(srcdoc);
    expect(harness.posted).toContainEqual({ type: "fastviz:ready" });

    // Attributes & CSS variables (both --fv-* and short aliases) set synchronously
    expect(harness.attrs.get("data-fastviz-theme")).toBe("light");
    expect(harness.attrs.get("data-theme")).toBe("light");
    expect(harness.attrs.get("data-fastviz-style")).toBe("sunset");
    expect(harness.cssVars.get("--fv-bg")).toBe(LIGHT_THEME.backgroundColor);
    expect(harness.cssVars.get("--bg")).toBe(LIGHT_THEME.backgroundColor);
    expect(harness.cssVars.get("--fv-text")).toBe(LIGHT_THEME.textColor);
    expect(harness.cssVars.get("--fg")).toBe(LIGHT_THEME.textColor);
    expect(harness.cssVars.get("--fv-muted")).toBe(LIGHT_THEME.mutedColor);
    expect(harness.cssVars.get("--muted")).toBe(LIGHT_THEME.mutedColor);
    expect(harness.cssVars.get("--fv-grid")).toBe(LIGHT_THEME.gridColor);
    expect(harness.cssVars.get("--grid")).toBe(LIGHT_THEME.gridColor);
    expect(harness.cssVars.get("--fv-accent")).toBe(initialPalette.accent);
    expect(harness.cssVars.get("--accent")).toBe(initialPalette.accent);
    expect(harness.cssVars.get("--fv-font")).toBe(LIGHT_THEME.fontFamily);
    expect(harness.cssVars.get("--font")).toBe(LIGHT_THEME.fontFamily);
    expect(harness.cssVars.get("--fv-surface")).toBe(initialPalette.surface);
    expect(harness.cssVars.get("--fv-panel")).toBe(initialPalette.panel);
    expect(harness.cssVars.get("--fv-border")).toBe(initialPalette.border);
    expect(harness.cssVars.get("--fv-c1")).toBe(initialPalette.c1);
    expect(harness.cssVars.get("--fv-c6")).toBe(initialPalette.c6);

    const fastviz = harness.fakeWin.fastviz as {
      props: Record<string, unknown>;
      params: Record<string, number | boolean>;
      style: string;
      theme: ThemeInfo | null;
      suspended: boolean;
      onParams(cb: (p: Record<string, number | boolean>) => void): void;
      onTheme(cb: (t: ThemeInfo) => void): void;
      onVisibility(cb: (visible: boolean) => void): void;
      onSuspend(cb: () => void): void;
      onResume(cb: () => void): void;
      setHeight(px: number): void;
    };

    expect(fastviz.props).toEqual({ title: "Pendulum", steps: 120 });
    expect(fastviz.params).toEqual({ freq: 2.5, damped: true });
    expect(fastviz.style).toBe("sunset");
    expect(fastviz.theme).toEqual(LIGHT_THEME);
    expect(fastviz.suspended).toBe(false);

    // Replay behavior on onParams / onTheme
    const paramUpdates: Array<Record<string, number | boolean>> = [];
    const themeUpdates: ThemeInfo[] = [];
    const visibilityUpdates: boolean[] = [];
    const suspendCount = vi.fn();
    const resumeCount = vi.fn();
    fastviz.onParams((p) => paramUpdates.push(p));
    fastviz.onTheme((t) => themeUpdates.push(t));
    fastviz.onVisibility((v) => visibilityUpdates.push(v));
    fastviz.onSuspend(suspendCount);
    fastviz.onResume(resumeCount);

    expect(paramUpdates).toEqual([{ freq: 2.5, damped: true }]);
    expect(themeUpdates).toEqual([LIGHT_THEME]);

    // Ignore messages from non-parent origins
    harness.dispatchMessage({ type: "fastviz:params", params: { freq: 999 } }, { other: true });
    expect(fastviz.params).toEqual({ freq: 2.5, damped: true });

    // Valid postMessage updates
    harness.dispatchMessage({ type: "fastviz:params", params: { freq: 4.0, damped: false } });
    expect(fastviz.params).toEqual({ freq: 4.0, damped: false });
    expect(paramUpdates[1]).toEqual({ freq: 4.0, damped: false });

    const darkOcean = getSandboxStylePalette("ocean", DARK_THEME, false);
    harness.dispatchMessage({ type: "fastviz:theme", theme: DARK_THEME, palette: darkOcean });
    expect(fastviz.style).toBe("ocean");
    expect(harness.attrs.get("data-fastviz-theme")).toBe("dark");
    expect(harness.attrs.get("data-theme")).toBe("dark");
    expect(harness.attrs.get("data-fastviz-style")).toBe("ocean");
    expect(harness.cssVars.get("--fv-c1")).toBe(darkOcean.c1);
    expect(themeUpdates).toHaveLength(2);
    expect(harness.dispatchedEvents.some((e) => e.type === "fastviz:theme")).toBe(true);

    // Suspend / resume / visibility / setHeight
    harness.dispatchMessage({ type: "fastviz:suspend" });
    harness.dispatchMessage({ type: "fastviz:resume" });
    expect(suspendCount).toHaveBeenCalledTimes(1);
    expect(resumeCount).toHaveBeenCalledTimes(1);
    expect(visibilityUpdates).toEqual([false, true]);

    fastviz.setHeight(540);
    fastviz.setHeight(Number.NaN);
    expect(harness.posted).toContainEqual({ type: "fastviz:resize", height: 540 });
    expect(harness.posted.filter((m) => (m as { type?: string }).type === "fastviz:resize")).toHaveLength(1);
  });

  it("creates an iframe with the sole allow-scripts sandbox permission", () => {
    const doc = {} as unknown as Document;

    const created = createSandboxIframe(doc, "srcdoc", "demo");

    expect(created.tagName.toLowerCase()).toBe("iframe");
    expect(created.getAttribute("sandbox")).toBe("allow-scripts");
    expect(created.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(created.getAttribute("title")).toBe("demo");
    expect(created.srcdoc).toBe("srcdoc");
    const attrs = (created as unknown as { attributes: Map<string, string> }).attributes;
    expect([...attrs.keys()]).toEqual(["sandbox", "referrerpolicy", "title"]);
  });
});
