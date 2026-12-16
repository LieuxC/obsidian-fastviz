import { applyCreateElOptions, createMockDom, type MockElement } from "./sandbox/domStub";

const g = globalThis as unknown as Record<string, unknown>;

if (typeof g.window === "undefined") {
  g.window = {
    setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (id: ReturnType<typeof globalThis.setTimeout> | number | undefined) => globalThis.clearTimeout(id),
    setInterval: (...args: Parameters<typeof globalThis.setInterval>) => globalThis.setInterval(...args),
    clearInterval: (id: ReturnType<typeof globalThis.setInterval> | number | undefined) => globalThis.clearInterval(id),
    requestAnimationFrame: (cb: FrameRequestCallback) =>
      globalThis.setTimeout(() => cb(performance.now()), 16) as unknown as number,
    cancelAnimationFrame: (id: number) => globalThis.clearTimeout(id),
  };
}

if (typeof g.createEl === "undefined") {
  g.createEl = (
    tag: string,
    o?: DomElementInfo | string,
    cb?: (el: MockElement) => void,
  ): MockElement => {
    const child = createMockDom().doc.createElement(tag);
    applyCreateElOptions(child, o);
    cb?.(child);
    return child;
  };
}
