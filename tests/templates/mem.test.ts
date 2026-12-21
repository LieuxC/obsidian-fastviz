import { describe, expect, it } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { FastVizError } from "../../src/core/errors";
import { parseTemplateSource, type TemplateIO, type TemplateLoadContext } from "../../src/templates/index";
import {
  buildBitfieldRowSegments,
  chooseResponsiveBitsPerRow,
  computeOptimalStructLayout,
  computeRegionsLayout,
  computeStructLayout,
  decodeIeee754,
  encodeIeee754,
  extractFieldBits,
  formatHex,
  getBit,
  memTemplateFactory,
  parseBigIntValue,
  parseMemSpec,
  toggleBit,
  toSignedTwosComplement,
  visualSlotToBitIndex,
  visualSlotToFieldIndex,
  type BitfieldSpec,
  type RegionsMemorySpec,
  type StructMemorySpec,
} from "../../src/templates/mem/index";
import { createMockDom, createMockServices, type MockElement } from "../sandbox/domStub";

function createSvgMockDom(defaultClientWidth?: number) {
  const { doc, host } = createMockDom();
  if (defaultClientWidth !== undefined) (host as unknown as MockElement).clientWidth = defaultClientWidth;
  const patchEl = (el: MockElement): MockElement => {
    if (defaultClientWidth !== undefined) el.clientWidth = defaultClientWidth;
    (el.style as unknown as Record<string, unknown>).minHeight = "";
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      origSetAttr(name, value);
      if (name === "class") el.className = value;
    };
    return el;
  };
  const extendedDoc = doc as unknown as {
    createElementNS(ns: string, tagName: string): MockElement;
    createElement(tagName: string): MockElement;
  };
  const origCreate = doc.createElement.bind(doc);
  extendedDoc.createElement = (tagName: string) => patchEl(origCreate(tagName));
  extendedDoc.createElementNS = (_ns: string, tagName: string) => patchEl(origCreate(tagName));
  return { doc, host };
}

function makeIo(mockServices = createMockServices()): TemplateIO {
  return {
    readText: async () => "",
    services: mockServices.services,
  };
}

function makeCtx(
  overrides: Partial<TemplateLoadContext>,
  io: TemplateIO = makeIo(),
): TemplateLoadContext {
  return {
    rawSource: overrides.rawSource ?? "",
    bodySource: overrides.bodySource ?? "",
    directive: overrides.directive ?? null,
    parsedYaml: overrides.parsedYaml ?? null,
    defaultTemplateId: "mem",
    io,
  };
}

describe("fv-mem bitfield 64-bit BigInt math & IEEE 754 codec", () => {
  it("handles 64-bit unsigned and 2's complement operations without 32-bit overflow", () => {
    const val = parseBigIntValue("0x80000000_00000001", 64);
    expect(val).toBe(0x8000000000000001n);
    expect(getBit(val!, 63)).toBe(1);
    expect(getBit(val!, 32)).toBe(0);
    expect(getBit(val!, 0)).toBe(1);
    expect(formatHex(val!, 64)).toBe("0x8000000000000001");
    expect(toSignedTwosComplement(val!, 64)).toBe(-(1n << 63n) + 1n);

    // Toggle bit 63 and bit 31
    const flipped63 = toggleBit(val!, 63, 64);
    expect(flipped63).toBe(1n);
    const flipped31 = toggleBit(0n, 31, 32);
    expect(flipped31).toBe(0x80000000n);
    expect(toSignedTwosComplement(flipped31, 32)).toBe(-2147483648n);

    // Extract multi-bit slice above bit 32
    const slice = extractFieldBits(0x123456789abcdef0n, 63, 48);
    expect(slice).toBe(0x1234n);
  });

  it("encodes and decodes IEEE 754 FP32 normal, subnormal, ±0, ±Inf, and NaN", () => {
    // 3.1415926 -> 0x40490FDB
    const piBits = encodeIeee754("fp32", Math.PI);
    expect(piBits).toBe(0x40490fdbn);
    const piDec = decodeIeee754("fp32", piBits);
    expect(piDec.classification).toBe("Normalized");
    expect(piDec.signBit).toBe(0);
    expect(piDec.unbiasedExp).toBe(1);
    expect(Math.abs(piDec.numericValue - Math.PI)).toBeLessThan(1e-6);

    // -0.0
    const negZeroBits = encodeIeee754("fp32", "-0.0");
    expect(negZeroBits).toBe(0x80000000n);
    const negZeroDec = decodeIeee754("fp32", negZeroBits);
    expect(negZeroDec.classification).toBe("Zero");
    expect(negZeroDec.formattedValue).toBe("-0");

    // Min subnormal
    const minSubBits = encodeIeee754("fp32", "min-subnormal");
    expect(minSubBits).toBe(1n);
    const minSubDec = decodeIeee754("fp32", minSubBits);
    expect(minSubDec.classification).toBe("Subnormal");
    expect(minSubDec.unbiasedExp).toBe(-126);
    expect(minSubDec.numericValue).toBeCloseTo(Math.pow(2, -149), 50);

    // +Infinity & -Infinity
    const posInf = decodeIeee754("fp32", encodeIeee754("fp32", "Infinity"));
    expect(posInf.classification).toBe("Infinity");
    expect(posInf.formattedValue).toBe("+Infinity");
    const negInf = decodeIeee754("fp32", encodeIeee754("fp32", "-Infinity"));
    expect(negInf.classification).toBe("Infinity");
    expect(negInf.formattedValue).toBe("-Infinity");

    // NaN
    const nanDec = decodeIeee754("fp32", encodeIeee754("fp32", "NaN"));
    expect(nanDec.classification).toBe("NaN");
    expect(Number.isNaN(nanDec.numericValue)).toBe(true);
  });

  it("encodes and decodes IEEE 754 FP16 and BF16 accurately", () => {
    // FP16: 1.0 = 0x3C00, -0.5 = 0xB800, min subnormal = 0x0001 (2^-24)
    expect(encodeIeee754("fp16", 1.0)).toBe(0x3c00n);
    expect(encodeIeee754("fp16", -0.5)).toBe(0xb800n);
    const fp16Sub = decodeIeee754("fp16", 0x0001n);
    expect(fp16Sub.classification).toBe("Subnormal");
    expect(fp16Sub.numericValue).toBeCloseTo(Math.pow(2, -24), 12);

    const fp16Inf = decodeIeee754("fp16", 0x7c00n);
    expect(fp16Inf.classification).toBe("Infinity");
    const fp16Nan = decodeIeee754("fp16", 0x7e00n);
    expect(fp16Nan.classification).toBe("NaN");

    // BF16: 1.0 = 0x3F80, -2.0 = 0xC000
    expect(encodeIeee754("bf16", 1.0)).toBe(0x3f80n);
    expect(encodeIeee754("bf16", -2.0)).toBe(0xc000n);
    const bf16Dec = decodeIeee754("bf16", 0x4049n);
    expect(bf16Dec.classification).toBe("Normalized");
    expect(Math.abs(bf16Dec.numericValue - 3.140625)).toBeLessThan(1e-6);
  });

  it("parses L1 shorthand, bit ranges, and multi-row RFC IPv4/TCP presets", () => {
    const l1 = parseMemSpec(makeCtx({
      bodySource: "sign: 1\nexponent: 8\nmantissa: 23",
      parsedYaml: { sign: 1, exponent: 8, mantissa: 23 },
    })) as BitfieldSpec;
    expect(l1.mode).toBe("bitfield");
    expect(l1.bits).toBe(32);
    expect(l1.fields.map((f) => [f.name, f.highBit, f.lowBit])).toEqual([
      ["sign", 31, 31],
      ["exponent", 30, 23],
      ["mantissa", 22, 0],
    ]);

    const ranged = parseMemSpec(makeCtx({
      directive: "bitfield",
      bodySource: "[31] sign\n[30:23] exp\n[22:0] frac",
      parsedYaml: null,
    })) as BitfieldSpec;
    expect(ranged.bits).toBe(32);
    expect(ranged.fields[1]).toMatchObject({ name: "exp", highBit: 30, lowBit: 23, bits: 8 });

    const ipv4 = parseMemSpec(makeCtx({
      parsedYaml: { preset: "ipv4" },
    })) as BitfieldSpec;
    expect(ipv4.bits).toBe(160);
    expect(ipv4.bitsPerRow).toBe(32);
    expect(ipv4.bitOrder).toBe("lsb");
    const segs = buildBitfieldRowSegments(ipv4);
    expect(Math.max(...segs.map((s) => s.row))).toBe(4); // 5 rows of 32 bits
  });

  it("toggles bits and applies presets in-place without recreating the SVG DOM", async () => {
    const { host } = createSvgMockDom();
    const mockSvc = createMockServices();
    const io = makeIo(mockSvc);
    const instance = await memTemplateFactory.loadContext!(makeCtx({
      parsedYaml: { preset: "ieee754-fp32", floatValue: 1.0 },
    }, io));

    instance.mount(host);
    const mockHost = host as unknown as MockElement;
    const staticLayer = mockHost.querySelector(".fastviz-static");
    expect(staticLayer).not.toBeNull();
    const initialSvg = staticLayer!.querySelector("svg");
    expect(initialSvg).not.toBeNull();
    expect(initialSvg!.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    expect(initialSvg!.getAttribute("viewBox")).toMatch(/^-8 -8 /);

    const readoutsBefore = mockHost
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent);
    expect(readoutsBefore).toContain("0x3F800000");
    expect(readoutsBefore).toContain("1");

    // Click sign bit (bit 31) -> flips 1.0 to -1.0 (0xBF800000) IN-PLACE (zero SVG rebuild!)
    const signBitCell = mockHost.findAll((el) => el.getAttribute("data-bit-index") === "31")[0];
    expect(signBitCell).toBeDefined();
    const signBitText = signBitCell!.querySelector("text");
    expect(signBitText?.textContent).toBe("0");

    signBitCell!.dispatchEvent({ type: "click" });

    expect(staticLayer!.querySelector("svg")).toBe(initialSvg);
    expect(signBitCell!.getAttribute("data-bit-value")).toBe("1");
    expect(signBitText?.textContent).toBe("1");

    const readoutsAfter = mockHost
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent);
    expect(readoutsAfter).toContain("0xBF800000");
    expect(readoutsAfter).toContain("-1");

    // Click NaN preset chip -> also updates bits in-place without rebuilding <svg>
    const nanChip = mockHost.findAll((el) => el.getAttribute("data-mem-preset") === "NaN")[0];
    expect(nanChip).toBeDefined();
    nanChip!.dispatchEvent({ type: "click" });

    expect(staticLayer!.querySelector("svg")).toBe(initialSvg);
    const readoutsNan = mockHost
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent);
    expect(readoutsNan).toContain("NaN");

    // Drag-pan updates viewBox via SvgViewportController without rebuilding <svg>
    const stage = mockHost.querySelector(".fastviz-template-stage");
    expect(stage).not.toBeNull();
    const viewBoxBeforePan = initialSvg!.getAttribute("viewBox");
    stage!.dispatchEvent({ type: "pointerdown", pointerType: "mouse", button: 0, pointerId: 1, clientX: 120, clientY: 80 });
    stage!.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 180, clientY: 110 });
    stage!.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 180, clientY: 110 });
    mockSvc.flushRaf();
    expect(staticLayer!.querySelector("svg")).toBe(initialSvg);
    expect(initialSvg!.getAttribute("viewBox")).not.toBe(viewBoxBeforePan);

    instance.dispose();
  });
});

describe("fv-mem struct byte alignment, optimal reorder, and stack/heap pointers", () => {
  it("computes exact x64/x86 alignment, internal/tail padding, arrays, and optimal reorder savings", () => {
    const spec = parseMemSpec(makeCtx({
      directive: "struct",
      bodySource: "char tag; int id; short flags; double score;",
      parsedYaml: null,
    })) as StructMemorySpec;

    expect(spec.mode).toBe("memory");
    expect(spec.submode).toBe("struct");
    expect(spec.fields.length).toBe(4);

    // x64: char(1@0) + 3pad + int(4@4) + short(2@8) + 6pad + double(8@16) = 24B
    const cmp64 = computeOptimalStructLayout(spec.fields, { arch: "x64", pack: "auto" });
    expect(cmp64.original.totalSize).toBe(24);
    expect(cmp64.original.payloadBytes).toBe(15);
    expect(cmp64.original.paddingBytes).toBe(9);
    expect(cmp64.original.structAlign).toBe(8);
    // Reordered: double(8@0) + int(4@8) + short(2@12) + char(1@14) + 1 tail pad = 16B
    expect(cmp64.optimized.totalSize).toBe(16);
    expect(cmp64.optimized.paddingBytes).toBe(1);
    expect(cmp64.bytesSaved).toBe(8);

    // x86 (double align=4): char(1@0) + 3pad + int(4@4) + short(2@8) + 2pad + double(8@12) = 20B
    const x86 = computeStructLayout(spec.fields, { arch: "x86", pack: "auto" });
    expect(x86.totalSize).toBe(20);
    expect(x86.paddingBytes).toBe(5);

    // pack(1): zero padding = 15B
    const packed1 = computeStructLayout(spec.fields, { arch: "x64", pack: 1 });
    expect(packed1.totalSize).toBe(15);
    expect(packed1.paddingBytes).toBe(0);

    // Fixed array support: char name[5]; int count; -> 5 + 3pad + 4 = 12B
    const arrSpec = parseMemSpec(makeCtx({
      directive: "struct",
      bodySource: "char name[5]; int count;",
      parsedYaml: null,
    })) as StructMemorySpec;
    const arrLayout = computeStructLayout(arrSpec.fields, { arch: "x64", pack: "auto" });
    expect(arrLayout.totalSize).toBe(12);
    expect(arrLayout.payloadBytes).toBe(9);
    expect(arrLayout.paddingBytes).toBe(3);
  });

  it("mounts struct layout and toggles side-by-side optimal reorder comparison in DOM", async () => {
    const { host } = createSvgMockDom();
    const io = makeIo();
    const instance = await memTemplateFactory.loadContext!(makeCtx({
      directive: "struct",
      bodySource: "char tag; int id; short flags; double score;",
      parsedYaml: null,
    }, io));

    instance.mount(host);
    const mockHost = host as unknown as MockElement;
    expect(mockHost.findAll((el) => el.getAttribute("data-panel") === "original")).toHaveLength(1);
    expect(mockHost.findAll((el) => el.getAttribute("data-panel") === "optimized")).toHaveLength(0);

    // Click Compare Optimal Reorder toggle
    const compareBtn = mockHost.findAll((el) => el.getAttribute("data-mem-action") === "compare-optimal")[0];
    expect(compareBtn).toBeDefined();
    compareBtn!.dispatchEvent({ type: "click" });

    expect(mockHost.findAll((el) => el.getAttribute("data-panel") === "original")).toHaveLength(1);
    expect(mockHost.findAll((el) => el.getAttribute("data-panel") === "optimized")).toHaveLength(1);
    const readoutTexts = mockHost
      .findAll((el) => el.classList.contains("fastviz-readout-value"))
      .map((el) => el.textContent)
      .join(" | ");
    expect(readoutTexts).toContain("16 B");
    expect(readoutTexts).toContain("8 B");

    // Tap/click struct field highlights all occurrences in-place without rebuilding <svg>
    const staticLayer = mockHost.querySelector(".fastviz-static")!;
    const svgBeforeTap = staticLayer.querySelector("svg");
    const scoreCells = mockHost.findAll(
      (el) => el.classList.contains("fv-mem-struct-cell") && el.getAttribute("data-entry-name") === "score",
    );
    expect(scoreCells.length).toBeGreaterThanOrEqual(2);
    scoreCells[0]!.dispatchEvent({ type: "click" });
    expect(staticLayer.querySelector("svg")).toBe(svgBeforeTap);
    const highlightedRects = mockHost.findAll((el) => el.getAttribute("data-highlighted") === "true");
    expect(highlightedRects.length).toBeGreaterThanOrEqual(2);

    instance.dispose();
  });

  it("renders stack/heap regions and smooth cubic-Bezier pointer curves", async () => {
    const { host } = createSvgMockDom();
    const io = makeIo();
    const yaml = {
      mode: "memory",
      title: "Stack & Heap",
      regions: [
        {
          id: "stack",
          title: "Stack Frame",
          kind: "stack",
          slots: [
            { id: "ptr_a", label: "Node *head", value: "0x6000", address: "0x7ff8", tag: "rbp", ref: "node0" },
            { id: "count", label: "int n", value: "42", address: "0x7ff0", tag: "rsp" },
          ],
        },
        {
          id: "heap",
          title: "Heap",
          kind: "heap",
          slots: [
            { id: "node0", label: "Node[0]", value: "val=10", address: "0x6000", ref: "node1" },
            { id: "node1", label: "Node[1]", value: "val=20", address: "0x6020" },
          ],
        },
      ],
    };

    const spec = parseMemSpec(makeCtx({ parsedYaml: yaml }, io)) as RegionsMemorySpec;
    expect(spec.submode).toBe("regions");
    expect(spec.pointers).toHaveLength(2);
    const layout = computeRegionsLayout(spec.regions, spec.pointers);
    expect(layout.curves).toHaveLength(2);
    expect(layout.curves[0]!.pathD).toContain("C ");

    const instance = await memTemplateFactory.loadContext!(makeCtx({ parsedYaml: yaml }, io));
    instance.mount(host);
    const mockHost = host as unknown as MockElement;
    const ptrPaths = mockHost.findAll((el) => el.classList.contains("fv-mem-pointer-curve"));
    expect(ptrPaths).toHaveLength(2);

    // Safe padded viewBox & in-place tap highlight on slot
    const staticLayer = mockHost.querySelector(".fastviz-static")!;
    const initialSvg = staticLayer.querySelector("svg")!;
    expect(initialSvg.getAttribute("viewBox")).not.toBeNull();
    const slotEl = mockHost.findAll((el) => el.getAttribute("data-slot-id") === "ptr_a")[0];
    expect(slotEl).toBeDefined();
    slotEl!.dispatchEvent({ type: "click" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(slotEl!.querySelector("rect")?.getAttribute("data-highlighted")).toBe("true");
    instance.dispose();
  });

  it("S2.4: enforces safe integers for numbers, exact BigInt strings for 64-bit values, and rejects precision-lost/decimal inputs", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // Direct parseBigIntValue: 2^53-1 allowed; 2^53, -2^53, 1.5, NaN rejected
    expect(parseBigIntValue(Number.MAX_SAFE_INTEGER, 64)).toBe(9007199254740991n);
    expect(parseBigIntValue(Number.MIN_SAFE_INTEGER, 64)).toBe((-9007199254740991n) & ((1n << 64n) - 1n));
    expect(parseBigIntValue(9007199254740992, 64)).toBeNull();
    expect(parseBigIntValue(-9007199254740992, 64)).toBeNull();
    expect(parseBigIntValue(1.5, 64)).toBeNull();
    expect(parseBigIntValue(Number.NaN, 64)).toBeNull();
    expect(parseBigIntValue("0xffffffffffffffff", 64)).toBe(18446744073709551615n);
    expect(parseBigIntValue("0b1111_0000", 8)).toBe(0xf0n);

    // 1. Real js-yaml: quoted 64-bit all-ones yields exact 18446744073709551615n across row layouts
    const quotedSrc = [
      "@bitfield",
      "bits: 64",
      "bitsPerRow: 32",
      "value: \"0xffffffffffffffff\"",
      "fields:",
      "  - { name: hi, bits: 32 }",
      "  - { name: lo, bits: 32 }",
    ].join("\n");
    const parsedQuoted = parseTemplateSource(quotedSrc, parseYaml, "mem");
    const specQuoted = parseMemSpec(makeCtx({
      rawSource: parsedQuoted.rawSource,
      bodySource: parsedQuoted.bodySource,
      directive: parsedQuoted.directive,
      parsedYaml: parsedQuoted.parsedYaml,
    })) as BitfieldSpec;
    expect(specQuoted.initialValue).toBe(18446744073709551615n);
    expect(specQuoted.initialValue.toString(10)).toBe("18446744073709551615");
    expect(formatHex(specQuoted.initialValue, 64)).toBe("0xFFFFFFFFFFFFFFFF");
    expect(toSignedTwosComplement(specQuoted.initialValue, 64)).toBe(-1n);

    // Verify multi-row (bitsPerRow: 32 vs 16) maps all 64 bits to 1
    const segs32 = buildBitfieldRowSegments(specQuoted);
    const allBitIndices32 = segs32.flatMap((s) => s.bitIndices);
    expect(allBitIndices32).toHaveLength(64);
    expect(allBitIndices32.every((b) => getBit(specQuoted.initialValue, b) === 1)).toBe(true);
    const segs16 = buildBitfieldRowSegments({ ...specQuoted, bitsPerRow: 16 });
    const allBitIndices16 = segs16.flatMap((s) => s.bitIndices);
    expect(allBitIndices16).toEqual(allBitIndices32);

    // 2. Real js-yaml: unquoted 0xffffffffffffffff (parsed as unsafe float 2^64) MUST be rejected with field path & quote hint
    const unquotedSrc = [
      "@bitfield",
      "bits: 64",
      "value: 0xffffffffffffffff",
      "fields:",
      "  - { name: hi, bits: 32 }",
      "  - { name: lo, bits: 32 }",
    ].join("\n");
    const parsedUnquoted = parseTemplateSource(unquotedSrc, parseYaml, "mem");
    let unquotedErr: FastVizError | null = null;
    try {
      parseMemSpec(makeCtx({
        rawSource: parsedUnquoted.rawSource,
        bodySource: parsedUnquoted.bodySource,
        directive: parsedUnquoted.directive,
        parsedYaml: parsedUnquoted.parsedYaml,
      }));
    } catch (e) {
      unquotedErr = e as FastVizError;
    }
    expect(unquotedErr).toBeInstanceOf(FastVizError);
    expect(unquotedErr?.code).toBe("CONFIG_INVALID");
    expect(unquotedErr?.detail?.field).toBe("value");
    expect(unquotedErr?.message).toMatch(/引号|0xffffffffffffffff/);

    // 3. Mock/direct parsedYaml: 2^53-1 passes; 2^53, 1.5, invalid string, null fail at field "value"
    const baseFields = [{ name: "all", bits: 64 }];
    const okMaxSafe = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: { bits: 64, fields: baseFields, value: Number.MAX_SAFE_INTEGER },
    })) as BitfieldSpec;
    expect(okMaxSafe.initialValue).toBe(9007199254740991n);

    for (const badVal of [9007199254740992, 1.5, "1.5", "0x", "invalid", "", null]) {
      let err: FastVizError | null = null;
      try {
        parseMemSpec(makeCtx({
          directive: "bitfield",
          parsedYaml: { bits: 64, fields: baseFields, value: badVal },
        }));
      } catch (e) {
        err = e as FastVizError;
      }
      expect(err, `value=${String(badVal)}`).toBeInstanceOf(FastVizError);
      expect(err?.detail?.field, `value=${String(badVal)}`).toBe("value");
    }

    // 4. Highest bit, -1, and 0 map consistently to two's complement & mask rules
    const hiBit = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: { bits: 64, fields: baseFields, value: "0x8000_0000_0000_0000" },
    })) as BitfieldSpec;
    expect(getBit(hiBit.initialValue, 63)).toBe(1);
    expect(toSignedTwosComplement(hiBit.initialValue, 64)).toBe(-(1n << 63n));

    const negOneNum = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: { bits: 64, fields: baseFields, value: -1 },
    })) as BitfieldSpec;
    const negOneStr = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: { bits: 64, fields: baseFields, value: "-1" },
    })) as BitfieldSpec;
    expect(negOneNum.initialValue).toBe(18446744073709551615n);
    expect(negOneStr.initialValue).toBe(18446744073709551615n);

    const zeroSpec = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: { bits: 64, fields: baseFields, value: "0" },
    })) as BitfieldSpec;
    expect(zeroSpec.initialValue).toBe(0n);

    // 5. IEEE 754 floatValue path stays completely separate and accepts 1.5
    const fp32 = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: { preset: "ieee754-fp32", floatValue: 1.5 },
    })) as BitfieldSpec;
    expect(decodeIeee754("fp32", fp32.initialValue).numericValue).toBeCloseTo(1.5, 6);
  });

  it("S8.6a–S8.6c: responsive bitfield wrapping & BigInt bit mapping, narrow stacked struct comparison, and memory region kinds/long addresses", async () => {
    // S8.6a: 8/16/32/64-bit & MSB/LSB bit mapping + responsive wrapping (explicit bitsPerRow preserved)
    for (const totalBits of [8, 16, 32, 64]) {
      expect(visualSlotToBitIndex(0, totalBits, "msb")).toBe(totalBits - 1);
      expect(visualSlotToBitIndex(totalBits - 1, totalBits, "msb")).toBe(0);
      expect(visualSlotToBitIndex(0, totalBits, "lsb")).toBe(0);
      expect(visualSlotToBitIndex(totalBits - 1, totalBits, "lsb")).toBe(totalBits - 1);
    }

    const bf64 = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: {
        bits: 64,
        fields: [{ name: "HI", bits: 12 }, { name: "LO", bits: 52 }],
        value: "0x0",
      },
    })) as BitfieldSpec;
    expect(bf64.bitsPerRowExplicit).toBe(false);
    expect(chooseResponsiveBitsPerRow(bf64, 342)).toBe(8);
    expect(chooseResponsiveBitsPerRow(bf64, 600)).toBe(16);
    expect(visualSlotToFieldIndex(0, bf64)).toBe(0);
    expect(visualSlotToFieldIndex(12, bf64)).toBe(1);
    // Explicit bitsPerRow is never overwritten
    const explicitBf = parseMemSpec(makeCtx({
      directive: "bitfield",
      parsedYaml: { bits: 32, bitsPerRow: 16, fields: [{ name: "A", bits: 32 }], value: "0" },
    })) as BitfieldSpec;
    expect(explicitBf.bitsPerRowExplicit).toBe(true);
    expect(chooseResponsiveBitsPerRow(explicitBf, 342)).toBe(16);

    // Mount 64-bit bitfield at 342px -> wraps to 8 bits/row, clicking MSB (bit 63) & LSB (bit 0) yields exact BigInt!
    const { host: bfHost } = createSvgMockDom(342);
    const bfInst = await memTemplateFactory.loadContext!(makeCtx({
      directive: "bitfield",
      parsedYaml: {
        bits: 64,
        fields: [{ name: "HI", bits: 12 }, { name: "LO", bits: 52 }],
        value: "0x0",
      },
    }));
    bfInst.mount(bfHost);
    const bfh = bfHost as unknown as MockElement;
    expect(bfh.findAll((el) => el.classList.contains("fv-mem-bitfield-svg"))[0]?.getAttribute("data-effective-bits-per-row")).toBe("8");
    // Cross-row field "HI" has both initial & continuation bands pointing to fieldIndex 0
    const hiBands = bfh.findAll((el) => el.classList.contains("fv-mem-field-band") && el.getAttribute("data-field-index") === "0");
    expect(hiBands.length).toBeGreaterThanOrEqual(2);
    const bit63 = bfh.findAll((el) => el.classList.contains("fv-mem-bit-cell") && el.getAttribute("data-bit-index") === "63")[0]!;
    const bit0 = bfh.findAll((el) => el.classList.contains("fv-mem-bit-cell") && el.getAttribute("data-bit-index") === "0")[0]!;
    bit63.dispatchEvent({ type: "click" });
    bit0.dispatchEvent({ type: "click" });
    const hexOut = bfh.findAll((el) => el.classList.contains("fastviz-readout-value"))[0]?.textContent;
    expect(hexOut).toBe("0x8000000000000001");
    bfInst.dispose();

    // S8.6b: Narrow struct comparison stacks vertically, uses unique offset keys for duplicate field names
    const { host: stHost } = createSvgMockDom(342);
    const stInst = await memTemplateFactory.loadContext!(makeCtx({
      directive: "memory",
      parsedYaml: {
        compareOptimal: true,
        fields: [
          { name: "flag", type: "uint8_t" },
          { name: "ptr", type: "uint64_t" },
          { name: "flag", type: "uint8_t" },
        ],
      },
    }));
    stInst.mount(stHost);
    const sth = stHost as unknown as MockElement;
    expect(sth.findAll((el) => el.classList.contains("fv-mem-struct-svg"))[0]?.getAttribute("data-compare-layout")).toBe("stacked");
    const padCells = sth.findAll((el) => el.getAttribute("data-entry-kind") === "padding");
    expect(padCells.length).toBeGreaterThan(0);
    stInst.dispose();

    // S8.6c: Regions distinguish field/free/padding, expose full long address in readout, support keyboard & clearSelection
    const { host: regHost } = createSvgMockDom(342);
    const regInst = await memTemplateFactory.loadContext!(makeCtx({
      directive: "memory",
      parsedYaml: {
        regions: [
          {
            id: "stack",
            title: "Stack",
            kind: "stack",
            slots: [
              { id: "s0", label: "ret_addr", value: "0x401000", address: "0x00007ffeefbff5c0" },
              { id: "s1", label: "padding", value: "", address: "0x00007ffeefbff5b8" },
            ],
          },
          {
            id: "heap",
            title: "Heap",
            kind: "heap",
            slots: [
              { id: "h0", label: "free chunk", value: "64B", address: "0x0000600000012000" },
            ],
          },
        ],
        pointers: [{ from: "s0", to: "h0", label: "p" }],
      },
    }));
    regInst.mount(regHost);
    const rgh = regHost as unknown as MockElement;
    expect(rgh.findAll((el) => el.getAttribute("data-slot-id") === "s1")[0]?.getAttribute("data-slot-kind")).toBe("padding");
    const lastSlot = rgh.findAll((el) => el.getAttribute("data-slot-id") === "h0")[0]!;
    expect(lastSlot.getAttribute("data-slot-kind")).toBe("free");
    // Click first slot -> full long address readable in readout bar
    const firstSlot = rgh.findAll((el) => el.getAttribute("data-slot-id") === "s0")[0]!;
    firstSlot.dispatchEvent({ type: "click" });
    const regReadout = rgh.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" | ");
    expect(regReadout).toContain("0x00007ffeefbff5c0");
    // Keyboard toggle on last slot selects it cleanly
    lastSlot.dispatchEvent({ type: "keydown", key: "Enter", preventDefault: () => {} });
    const h0Readout = rgh.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent).join(" | ");
    expect(h0Readout).toContain("0x0000600000012000");
    regInst.dispose();
  });
});
