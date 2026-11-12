import { describe, expect, it } from "vitest";
import { parseSandboxConfig } from "../../src/sandbox/sandboxConfig";

const parseYaml = (source: string): unknown => {
  const result: Record<string, unknown> = {};
  for (const line of source.split("\n")) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    const raw = line.slice(separator + 1).trim();
    result[key] = /^\d+$/.test(raw) ? Number(raw) : raw;
  }
  return result;
};

describe("parseSandboxConfig", () => {
  it("accepts raw inline HTML and inherits the default network policy", () => {
    const config = parseSandboxConfig(" \n <html><body>demo</body></html>", parseYaml, "none");

    expect(config.html).toContain("<html>");
    expect(config.src).toBeNull();
    expect(config.network).toBe("none");
    expect(config.autoHeight).toBe(true);
  });

  it("parses a referenced HTML file and fixed height", () => {
    const config = parseSandboxConfig("src: demos/cube.html\nheight: 520\nnetwork: cdn", parseYaml, "none");

    expect(config).toMatchObject({ src: "demos/cube.html", height: 520, autoHeight: false, network: "cdn" });
  });

  it("rejects unknown keys and paths that leave the vault", () => {
    expect(() => parseSandboxConfig("src: demo.html\nextra: true", parseYaml, "cdn")).toThrow("未知键");
    expect(() => parseSandboxConfig("src: ../outside.html", parseYaml, "cdn")).toThrow("相对路径");
  });
});
