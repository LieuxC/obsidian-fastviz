import { describe, expect, it } from "vitest";
import { FastVizError } from "../../src/core/errors";
import { parseSandboxConfig } from "../../src/sandbox/sandboxConfig";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";

const parseSimpleYaml = (source: string): unknown => {
  const trimmed = source.trim();
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed);
  }
  const result: Record<string, unknown> = {};
  for (const line of source.split("\n")) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    const raw = line.slice(separator + 1).trim();
    if (raw === "true") result[key] = true;
    else if (raw === "false") result[key] = false;
    else if (/^-?\d+(\.\d+)?$/.test(raw)) result[key] = Number(raw);
    else result[key] = raw;
  }
  return result;
};

describe("parseSandboxConfig", () => {
  it("accepts raw inline HTML and inherits defaults", () => {
    const config = parseSandboxConfig(" \n <html><body>demo</body></html>", parseSimpleYaml, "none");

    expect(config.html).toContain("<html>");
    expect(config.src).toBeNull();
    expect(config.network).toBe("none");
    expect(config.autoHeight).toBe(true);
    expect(config.props).toBeNull();
    expect(config.params).toEqual([]);
    expect(config.paramPresets).toEqual([]);
    expect(config.style).toBeNull();
    expect(config.ui).toBe(false);
  });

  it("parses a referenced HTML file, fixed height, style, and ui flag", () => {
    const config = parseSandboxConfig(
      "src: demos/cube.html\nheight: 520\nnetwork: cdn\nstyle: ocean\nui: true",
      parseSimpleYaml,
      "none",
    );

    expect(config).toMatchObject({
      src: "demos/cube.html",
      height: 520,
      autoHeight: false,
      network: "cdn",
      style: "ocean",
      ui: true,
    });
  });

  it("rejects unknown keys, invalid style/ui, and paths leaving the vault", () => {
    expect(() => parseSandboxConfig("src: demo.html\nextra: true", parseSimpleYaml, "cdn")).toThrow("未知键");
    expect(() => parseSandboxConfig("src: ../outside.html", parseSimpleYaml, "cdn")).toThrow("相对路径");
    expect(() => parseSandboxConfig("src: C:/outside.html", parseSimpleYaml, "cdn")).toThrow("相对路径");
    expect(() => parseSandboxConfig("src: demo\0.html", parseSimpleYaml, "cdn")).toThrow("相对路径");
    expect(() => parseSandboxConfig("src: demos//cube.html", parseSimpleYaml, "cdn")).toThrow("相对路径");
    expect(() => parseSandboxConfig("src: demo.html\nstyle: neon", parseSimpleYaml, "cdn")).toThrow(FastVizError);
    expect(() => parseSandboxConfig("src: demo.html\nui: yes", parseSimpleYaml, "cdn")).toThrow(FastVizError);
  });

  it("parses valid JSON props and enforces the 64 KB byte cap", () => {
    const ok = parseSandboxConfig(
      JSON.stringify({
        src: "demos/chart.html",
        props: { title: "Demo", layers: [1, 2, 3], nested: { flag: true, empty: null } },
      }),
      parseSimpleYaml,
      "none",
    );
    expect(ok.props).toEqual({
      title: "Demo",
      layers: [1, 2, 3],
      nested: { flag: true, empty: null },
    });

    const maxBytes = 65_536;
    const exactFiller = "a".repeat(maxBytes - '{"k":""}'.length);
    const exactConfig = parseSandboxConfig(
      "src: demos/chart.html",
      () => ({ src: "demos/chart.html", props: { k: exactFiller } }),
      "none",
    );
    expect((exactConfig.props?.k as string).length).toBe(exactFiller.length);

    const overFiller = "a".repeat(maxBytes - '{"k":""}'.length + 1);
    let limitError: unknown;
    try {
      parseSandboxConfig(
        "src: demos/chart.html",
        () => ({ src: "demos/chart.html", props: { k: overFiller } }),
        "none",
      );
    } catch (error) {
      limitError = error;
    }
    expect(limitError).toBeInstanceOf(FastVizError);
    expect((limitError as FastVizError).code).toBe("CONFIG_LIMIT");
  });

  it("rejects non-plain, non-JSON-serializable, and circular props", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const badPayloads: unknown[] = [
      [1, 2, 3],
      { fn: () => 1 },
      { sym: Symbol("x") },
      { big: 42n },
      { nan: Number.NaN },
      { inf: Number.POSITIVE_INFINITY },
      { date: new Date() },
      { undef: undefined },
      circular,
    ];

    for (const bad of badPayloads) {
      let caught: unknown;
      try {
        parseSandboxConfig("src: demo.html", () => ({ src: "demo.html", props: bad }), "none");
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(FastVizError);
      expect((caught as FastVizError).code).toBe("CONFIG_INVALID");
    }
  });

  it("parses numeric sliders, boolean toggles, and presets in array and record forms", () => {
    const arrayPresetsConfig = parseSandboxConfig(
      "src: demos/sim.html",
      () => ({
        src: "demos/sim.html",
        params: {
          freq: [1, 10, 4],
          amp: { min: 0, max: 2, value: 5, step: 0.25 },
          damping: { type: "number", min: 0, max: 1 },
          showGrid: { type: "boolean", value: true },
          showVector: { type: "boolean" },
          presets: [
            { label: "共振", values: { freq: 20, showGrid: false } },
            { label: "默认", values: { amp: 1, showVector: true } },
          ],
        },
      }),
      "none",
    );

    expect(arrayPresetsConfig.params).toEqual([
      { type: "number", name: "freq", min: 1, max: 10, value: 4, step: 0.09 },
      { type: "number", name: "amp", min: 0, max: 2, value: 2, step: 0.25 },
      { type: "number", name: "damping", min: 0, max: 1, value: 0.5, step: 0.01 },
      { type: "boolean", name: "showGrid", value: true },
      { type: "boolean", name: "showVector", value: false },
    ]);
    expect(arrayPresetsConfig.paramPresets).toEqual([
      { label: "共振", values: { freq: 10, showGrid: false } },
      { label: "默认", values: { amp: 1, showVector: true } },
    ]);

    const recordPresetsConfig = parseSandboxConfig(
      "src: demos/sim.html",
      () => ({
        src: "demos/sim.html",
        params: {
          k: [0, 5, 1],
          paused: { type: "boolean", value: false },
          presets: {
            "静态": { k: 0, paused: true },
          },
        },
      }),
      "none",
    );
    expect(recordPresetsConfig.paramPresets).toEqual([
      { label: "静态", values: { k: 0, paused: true } },
    ]);
  });

  it("validates sandbox param limits, types, unknown keys, and preset value types", () => {
    const tooManyParams: Record<string, unknown> = {};
    for (let i = 0; i < 13; i += 1) {
      tooManyParams[`p${i}`] = [0, 1, 0.5];
    }
    expect(() => parseSandboxConfig("src: d.html", () => ({ src: "d.html", params: tooManyParams }), "none"))
      .toThrow(FastVizError);

    const tooManyPresets: Record<string, Record<string, number>> = {};
    for (let i = 0; i < 13; i += 1) {
      tooManyPresets[`preset-${i}`] = { a: 0.5 };
    }
    expect(() => parseSandboxConfig(
      "src: d.html",
      () => ({ src: "d.html", params: { a: [0, 1, 0.5], presets: tooManyPresets } }),
      "none",
    )).toThrow(FastVizError);

    expect(() => parseSandboxConfig(
      "src: d.html",
      () => ({ src: "d.html", params: { a: { type: "string", value: "hi" } } }),
      "none",
    )).toThrow("不支持类型");

    expect(() => parseSandboxConfig(
      "src: d.html",
      () => ({ src: "d.html", params: { flag: { type: "boolean", min: 0 } } }),
      "none",
    )).toThrow("未知键");

    expect(() => parseSandboxConfig(
      "src: d.html",
      () => ({ src: "d.html", params: { flag: { type: "boolean", value: "true" } } }),
      "none",
    )).toThrow("布尔值");

    expect(() => parseSandboxConfig(
      "src: d.html",
      () => ({
        src: "d.html",
        params: {
          a: [0, 1, 0.5],
          flag: { type: "boolean", value: true },
          presets: [{ label: "bad", values: { a: true } }],
        },
      }),
      "none",
    )).toThrow("有限数字");

    expect(() => parseSandboxConfig(
      "src: d.html",
      () => ({
        src: "d.html",
        params: {
          flag: { type: "boolean", value: true },
          presets: [{ label: "bad", values: { flag: 1 } }],
        },
      }),
      "none",
    )).toThrow("布尔值");

    expect(() => parseSandboxConfig(
      "src: d.html",
      () => ({
        src: "d.html",
        params: {
          a: [0, 1, 0.5],
          presets: [{ label: "missing", values: { unknownParam: 1 } }],
        },
      }),
      "none",
    )).toThrow("未声明的参数");
  });

  it("enforces S1.5a default offline network policy, legacy cdn preservation, block overrides, and strict invalid value rejection", () => {
    // 1. Fresh/default ("none"): inline HTML and file block omitting network resolve to "none"
    expect(parseSandboxConfig("<div>hello</div>", parseSimpleYaml).network).toBe("none");
    expect(parseSandboxConfig("src: demos/app.html", parseSimpleYaml).network).toBe("none");
    expect(parseSandboxConfig("src: demos/app.html", parseSimpleYaml, "none").network).toBe("none");

    // 2. Default "none" with explicit legal block override "cdn"
    expect(parseSandboxConfig("src: demos/app.html\nnetwork: cdn", parseSimpleYaml, "none").network).toBe("cdn");

    // 3. Legacy persisted "cdn": inline HTML & omitting file block inherit "cdn", while explicit block "none" overrides to "none"
    expect(parseSandboxConfig("<div>legacy</div>", parseSimpleYaml, "cdn").network).toBe("cdn");
    expect(parseSandboxConfig("src: demos/app.html", parseSimpleYaml, "cdn").network).toBe("cdn");
    expect(parseSandboxConfig("src: demos/app.html\nnetwork: none", parseSimpleYaml, "cdn").network).toBe("none");

    // 4. Invalid defaultNetwork falls back defensively to "none" (never widens)
    expect(
      parseSandboxConfig("<div>safe</div>", parseSimpleYaml, "invalid" as unknown as "none").network,
    ).toBe("none");

    // 5. Invalid block-level network values throw CONFIG_INVALID naming network
    for (const bad of ["all", "https://cdn.jsdelivr.net", "", true, 123]) {
      expect(() => parseSandboxConfig("src: demos/app.html", () => ({ src: "demos/app.html", network: bad }), "none"))
        .toThrowError(expect.objectContaining({ code: "CONFIG_INVALID", message: expect.stringContaining("network") }));
    }
  });

  it("parses both README.md and README.zh-CN.md fastviz-html examples with real YAML and still rejects 4-item array & bare boolean params", async () => {
    const { parseYaml } = await createRealYamlHelpers();
    const fsSpec = "node:fs";
    const pathSpec = "node:path";
    const fsMod = (await import(fsSpec)) as { readFileSync(p: string, enc: string): string };
    const pathMod = (await import(pathSpec)) as { resolve(...p: string[]): string };

    for (const fileName of ["README.md", "README.zh-CN.md"]) {
      const md = fsMod.readFileSync(pathMod.resolve(fileName), "utf8");
      const matches = [...md.matchAll(/```fastviz-html\r?\n([\s\S]*?)```/g)];
      expect(matches.length, `${fileName} should have a fastviz-html example`).toBeGreaterThanOrEqual(1);
      const blockBody = matches[0][1];
      const config = parseSandboxConfig(blockBody, parseYaml, "none");
      expect(config.src).toBe("demos/wave-lab.html");
      expect(config.network).toBe("none");
      expect(config.ui).toBe(true);
      expect(config.params).toEqual([
        { type: "number", name: "freq", min: 1, max: 8, value: 3, step: 0.5 },
        { type: "boolean", name: "damping", value: true },
      ]);
    }

    // Confirm legacy broken 4-element array and bare boolean remain rejected (no unintended syntax expansion)
    expect(() => parseSandboxConfig(
      "src: demos/wave-lab.html\nparams:\n  freq: [1, 8, 3, 0.5]",
      parseYaml,
      "none",
    )).toThrowError(expect.objectContaining({ code: "CONFIG_INVALID" }));

    expect(() => parseSandboxConfig(
      "src: demos/wave-lab.html\nparams:\n  damping: true",
      parseYaml,
      "none",
    )).toThrowError(expect.objectContaining({ code: "CONFIG_INVALID" }));
  });

  it("supports inline html field in YAML config and rejects missing or conflicting src/html", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const cfg = parseSandboxConfig(
      [
        "title: Inline Lab",
        "style: ocean",
        "height: auto",
        "network: none",
        "html: |",
        "  <div>hello</div>",
        "params:",
        "  k: [1, 5, 2]",
      ].join("\n"),
      parseYaml,
      "none",
    );
    expect(cfg.src).toBeNull();
    expect(cfg.html).toContain("<div>hello</div>");
    expect(cfg.title).toBe("Inline Lab");
    expect(cfg.style).toBe("ocean");
    expect(cfg.autoHeight).toBe(true);
    expect(cfg.params).toHaveLength(1);

    expect(() => parseSandboxConfig(
      "src: demos/a.html\nhtml: <div>conflict</div>",
      parseYaml,
      "none",
    )).toThrowError(expect.objectContaining({ code: "CONFIG_INVALID" }));

    expect(() => parseSandboxConfig(
      "title: Missing source",
      parseYaml,
      "none",
    )).toThrowError(expect.objectContaining({ code: "CONFIG_INVALID" }));

    expect(() => parseSandboxConfig(
      'html: "   "',
      parseYaml,
      "none",
    )).toThrowError(expect.objectContaining({ code: "CONFIG_INVALID" }));
  });
});
