import { describe, expect, it, vi } from "vitest";
import { buildSrcdoc } from "../../src/sandbox/buildSrcdoc";
import { buildCsp } from "../../src/sandbox/csp";
import { SDK_SOURCE } from "../../src/sandbox/sdkSource";
import { createSandboxIframe } from "../../src/sandbox/sandboxView";

describe("sandbox srcdoc", () => {
  it("builds a quote-free CSP and fully disables network connections in none mode", () => {
    const csp = buildCsp("none");

    expect(csp).not.toContain('"');
    expect(csp).toContain("connect-src 'none'");
  });

  it("prepends standards mode, CSP, and SDK before the original HTML", () => {
    const html = "<!doctype html><html><head><title>Cube</title></head><body>demo</body></html>";
    const srcdoc = buildSrcdoc(html, { network: "none", sdk: SDK_SOURCE });

    expect(srcdoc.startsWith("<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\"")).toBe(true);
    expect(SDK_SOURCE).not.toContain("</script>");
    expect(SDK_SOURCE).toContain('"require", "process", "module"');
    expect(srcdoc.endsWith(html)).toBe(true);
  });

  it("creates an iframe with the sole allow-scripts sandbox permission", () => {
    const attributes = new Map<string, string>();
    const iframe = {
      setAttribute: vi.fn((name: string, value: string) => attributes.set(name, value)),
      srcdoc: "",
    } as unknown as HTMLIFrameElement;
    const doc = { createElement: vi.fn(() => iframe) } as unknown as Document;

    const created = createSandboxIframe(doc, "srcdoc", "demo");

    expect(created).toBe(iframe);
    expect(attributes.get("sandbox")).toBe("allow-scripts");
    expect(attributes.get("referrerpolicy")).toBe("no-referrer");
    expect(attributes.get("title")).toBe("demo");
    expect(iframe.srcdoc).toBe("srcdoc");
    expect([...attributes.keys()]).toEqual(["sandbox", "referrerpolicy", "title"]);
  });
});
