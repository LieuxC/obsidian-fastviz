import { FastVizError } from "../../core/errors";
import type { TemplateLoadContext } from "../index";
import {
  assignFieldBitRanges,
  BITFIELD_PRESETS,
  encodeIeee754,
  maskForBits,
  parseBigIntValue,
} from "./bitfield";
import { parseStructFieldLine, resolvePrimitiveType } from "./memoryLayout";
import {
  isPlainRecord,
  parseOptionalHeight,
  parseOptionalString,
  parseStyleOption,
  type BitfieldFieldSpec,
  type BitfieldPresetId,
  type BitfieldSpec,
  type BitOrder,
  type Ieee754Format,
  type MemMode,
  type MemoryArch,
  type MemoryPointerSpec,
  type MemoryRegionSpec,
  type MemorySlotSpec,
  type MemSpec,
  type RegionsMemorySpec,
  type StructFieldSpec,
  type StructMemorySpec,
  type StructPack,
} from "./schema";

const RESERVED_KEYS = new Set([
  "template",
  "mode",
  "title",
  "subtitle",
  "style",
  "height",
  "preset",
  "bits",
  "bitsPerRow",
  "bitOrder",
  "order",
  "fields",
  "value",
  "floatValue",
  "float",
  "interactive",
  "ieee754",
  "arch",
  "pack",
  "bytesPerRow",
  "struct",
  "name",
  "compareOptimal",
  "compare",
  "regions",
  "pointers",
]);

function normalizePresetId(raw: unknown): BitfieldPresetId | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "fp32" || cleaned === "float32" || cleaned === "ieee754" || cleaned === "ieee754-fp32") {
    return "ieee754-fp32";
  }
  if (cleaned === "fp16" || cleaned === "float16" || cleaned === "ieee754-fp16") {
    return "ieee754-fp16";
  }
  if (cleaned === "bf16" || cleaned === "bfloat16" || cleaned === "ieee754-bf16") {
    return "ieee754-bf16";
  }
  if (cleaned === "riscv" || cleaned === "riscv-r" || cleaned === "rv32i-r") {
    return "riscv-r";
  }
  if (cleaned === "ipv4" || cleaned === "ip") {
    return "ipv4";
  }
  if (cleaned === "tcp") {
    return "tcp";
  }
  return null;
}

function parseIeeeFormat(raw: unknown): Ieee754Format | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "fp32" || cleaned === "float32" || cleaned === "ieee754-fp32") return "fp32";
  if (cleaned === "fp16" || cleaned === "float16" || cleaned === "ieee754-fp16") return "fp16";
  if (cleaned === "bf16" || cleaned === "bfloat16" || cleaned === "ieee754-bf16") return "bf16";
  return null;
}

function parseBitOrder(raw: unknown, fallback: BitOrder): BitOrder {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "msb" || cleaned === "big" || cleaned === "be") return "msb";
  if (cleaned === "lsb" || cleaned === "little" || cleaned === "le" || cleaned === "rfc") return "lsb";
  return fallback;
}

function parseArch(raw: unknown): MemoryArch {
  if (typeof raw !== "string") return "x64";
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "x86" || cleaned === "32" || cleaned === "32bit" || cleaned === "i386") return "x86";
  return "x64";
}

function parsePack(raw: unknown): StructPack {
  if (raw === undefined || raw === null || raw === "auto") return "auto";
  const num = typeof raw === "number" ? raw : Number(raw);
  if (num === 1 || num === 2 || num === 4 || num === 8) return num;
  throw new FastVizError("CONFIG_INVALID", "pack 必须是 auto、1、2、4 或 8。");
}

function splitStructStatements(body: string): { structName: string | null; lines: string[] } {
  const nameMatch = /(?:pub\s+)?struct\s+([a-zA-Z_][a-zA-Z0-9_]*)/.exec(body);
  const structName = nameMatch?.[1] ?? null;
  const stripped = body
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(?:pub\s+)?struct\s+[a-zA-Z_][a-zA-Z0-9_]*\s*\{?/, "")
    .replace(/[{}]/g, "\n");
  const lines = stripped
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return { structName, lines };
}

interface ParsedRangeBitfield {
  name: string;
  highBit: number;
  lowBit: number;
  bits: number;
  description?: string;
}

function parseL1BitfieldLines(body: string): {
  bitOrder: BitOrder;
  fields: BitfieldFieldSpec[];
  totalBits: number;
} | null {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.replace(/\/\/.*$/, "").trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (lines.length === 0) return null;

  // Check bracket range syntax: `[31] sign` or `[30:23] exp` or `[0..3] version`
  const ranged: ParsedRangeBitfield[] = [];
  let allRanged = true;
  for (const line of lines) {
    const match = /^\[\s*(\d+)(?:\s*(?::|\.\.)\s*(\d+))?\s*\]\s*([^#]+)$/.exec(line);
    if (match === null || match[1] === undefined || match[3] === undefined) {
      allRanged = false;
      break;
    }
    const a = Number.parseInt(match[1], 10);
    const b = match[2] !== undefined ? Number.parseInt(match[2], 10) : a;
    const highBit = Math.max(a, b);
    const lowBit = Math.min(a, b);
    const rest = match[3].trim();
    const colonIdx = rest.indexOf(":");
    const name = colonIdx >= 0 ? rest.slice(0, colonIdx).trim() : rest;
    const description = colonIdx >= 0 ? rest.slice(colonIdx + 1).trim() : undefined;
    ranged.push({
      name: name.length > 0 ? name : `bits[${highBit}:${lowBit}]`,
      highBit,
      lowBit,
      bits: highBit - lowBit + 1,
      description: description && description.length > 0 ? description : undefined,
    });
  }

  if (allRanged && ranged.length > 0) {
    const maxBit = Math.max(...ranged.map((r) => r.highBit));
    const totalBits = maxBit + 1;
    // Detect bit order from order of first vs last range
    const first = ranged[0];
    const last = ranged[ranged.length - 1];
    const bitOrder: BitOrder = first.highBit >= last.highBit ? "msb" : "lsb";
    const sorted = [...ranged].sort((u, v) => (bitOrder === "msb" ? v.highBit - u.highBit : u.lowBit - v.lowBit));
    const fields: BitfieldFieldSpec[] = sorted.map((r) => ({
      name: r.name,
      bits: r.bits,
      highBit: r.highBit,
      lowBit: r.lowBit,
      description: r.description,
    }));
    return { bitOrder, fields, totalBits };
  }

  // Check simple `name: width` lines (or comma-separated `sign: 1, exp: 8, frac: 23`)
  const expandedLines = lines.flatMap((line) =>
    line.includes(",") ? line.split(",").map((p) => p.trim()).filter(Boolean) : [line],
  );
  const simpleFields: Array<{ name: string; bits: number }> = [];
  for (const line of expandedLines) {
    const m = /^([^:]+?)\s*:\s*(\d+)\s*$/.exec(line);
    if (m === null || m[1] === undefined || m[2] === undefined) return null;
    const width = Number.parseInt(m[2], 10);
    if (!Number.isInteger(width) || width <= 0 || width > 256) return null;
    simpleFields.push({ name: m[1].trim(), bits: width });
  }
  if (simpleFields.length === 0) return null;
  const assigned = assignFieldBitRanges(simpleFields, "msb");
  return { bitOrder: "msb", fields: assigned.fields, totalBits: assigned.totalBits };
}

function isPureNumericMap(obj: Record<string, unknown>): boolean {
  const entries = Object.entries(obj);
  if (entries.length === 0) return false;
  if (entries.some(([k]) => RESERVED_KEYS.has(k))) return false;
  return entries.every(([, v]) => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 256);
}

function isPureStructTypeMap(obj: Record<string, unknown>, arch: MemoryArch): boolean {
  const entries = Object.entries(obj);
  if (entries.length === 0) return false;
  if (entries.some(([k]) => RESERVED_KEYS.has(k))) return false;
  return entries.every(([, v]) => typeof v === "string" && parseStructFieldLine(`_f: ${v}`, arch) !== null);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function formatUnknownValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function inferMemMode(ctx: TemplateLoadContext): MemMode {
  const yaml = ctx.parsedYaml;
  if (yaml !== null && typeof yaml.mode === "string") {
    const m = yaml.mode.trim().toLowerCase();
    if (m === "bitfield" || m === "register" || m === "packet") return "bitfield";
    if (m === "memory" || m === "struct" || m === "layout" || m === "heap" || m === "stack") return "memory";
  }

  if (ctx.directive === "bitfield") return "bitfield";
  if (ctx.directive === "memory" || ctx.directive === "struct") return "memory";

  if (yaml !== null) {
    if (normalizePresetId(yaml.preset) !== null) return "bitfield";
    if (yaml.regions !== undefined) return "memory";
    if (yaml.arch !== undefined || yaml.pack !== undefined || yaml.struct !== undefined || yaml.bytesPerRow !== undefined) {
      return "memory";
    }
    if (
      yaml.bits !== undefined ||
      yaml.bitsPerRow !== undefined ||
      yaml.bitOrder !== undefined ||
      yaml.value !== undefined ||
      yaml.floatValue !== undefined ||
      yaml.ieee754 !== undefined
    ) {
      return "bitfield";
    }
    if (isUnknownArray(yaml.fields) && yaml.fields.length > 0) {
      const first = yaml.fields[0];
      if (isPlainRecord(first)) {
        if (first.size !== undefined || first.type !== undefined) return "memory";
        if (first.bits !== undefined || first.width !== undefined || first.range !== undefined) return "bitfield";
      }
      if (typeof first === "string" && parseStructFieldLine(first, "x64") !== null) {
        return "memory";
      }
    }
    if (isPureNumericMap(yaml)) return "bitfield";
    if (isPureStructTypeMap(yaml, "x64")) return "memory";
  }

  const trimmed = ctx.bodySource.trim();
  if (normalizePresetId(trimmed) !== null) return "bitfield";
  if (parseL1BitfieldLines(trimmed) !== null) return "bitfield";

  const { lines } = splitStructStatements(trimmed);
  if (lines.length > 0 && lines.every((line) => parseStructFieldLine(line, "x64") !== null)) {
    return "memory";
  }

  return "bitfield";
}

function parseBitfieldFieldsFromYaml(
  rawFields: unknown,
  bitOrder: BitOrder,
): { totalBits: number; fields: BitfieldFieldSpec[] } {
  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "bitfield.fields 必须是非空数组。");
  }

  const rawList: Array<{
    name: string;
    bits: number;
    highBit?: number;
    lowBit?: number;
    color?: string;
    description?: string;
    note?: string;
  }> = [];

  for (const item of rawFields) {
    if (isPlainRecord(item)) {
      const name = typeof item.name === "string" && item.name.trim().length > 0
        ? item.name.trim()
        : (typeof item.label === "string" && item.label.trim().length > 0 ? item.label.trim() : "field");
      let bits: number | null = null;
      let highBit: number | undefined;
      let lowBit: number | undefined;

      if (typeof item.bits === "number" && Number.isInteger(item.bits) && item.bits > 0) {
        bits = item.bits;
      } else if (typeof item.width === "number" && Number.isInteger(item.width) && item.width > 0) {
        bits = item.width;
      } else if (typeof item.range === "string") {
        const m = /^(\d+)(?:\s*(?::|\.\.)\s*(\d+))?$/.exec(item.range.trim());
        if (m !== null && m[1] !== undefined) {
          const a = Number.parseInt(m[1], 10);
          const b = m[2] !== undefined ? Number.parseInt(m[2], 10) : a;
          highBit = Math.max(a, b);
          lowBit = Math.min(a, b);
          bits = highBit - lowBit + 1;
        }
      } else if (Array.isArray(item.range) && item.range.length === 2) {
        const a = Number(item.range[0]);
        const b = Number(item.range[1]);
        if (Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0) {
          highBit = Math.max(a, b);
          lowBit = Math.min(a, b);
          bits = highBit - lowBit + 1;
        }
      }

      if (bits === null || bits <= 0 || bits > 512) {
        throw new FastVizError("CONFIG_INVALID", `位域字段“${name}”缺少有效的正整数 bits 宽度。`);
      }

      rawList.push({
        name,
        bits,
        highBit,
        lowBit,
        color: typeof item.color === "string" ? item.color.trim() : undefined,
        description: typeof item.description === "string" ? item.description.trim()
          : (typeof item.desc === "string" ? item.desc.trim() : undefined),
        note: typeof item.note === "string" ? item.note.trim() : undefined,
      });
    } else if (typeof item === "string") {
      const parsed = parseL1BitfieldLines(item);
      if (parsed !== null && parsed.fields[0] !== undefined) {
        const f = parsed.fields[0];
        rawList.push({ name: f.name, bits: f.bits, description: f.description });
      }
    }
  }

  if (rawList.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "未解析到有效的位域字段。");
  }

  const hasExplicitRanges = rawList.every((r) => r.highBit !== undefined && r.lowBit !== undefined);
  if (hasExplicitRanges) {
    const maxBit = Math.max(...rawList.map((r) => r.highBit ?? 0));
    const sorted = [...rawList].sort((u, v) =>
      bitOrder === "msb" ? (v.highBit ?? 0) - (u.highBit ?? 0) : (u.lowBit ?? 0) - (v.lowBit ?? 0),
    );
    return {
      totalBits: maxBit + 1,
      fields: sorted.map((r) => ({
        name: r.name,
        bits: r.bits,
        highBit: r.highBit!,
        lowBit: r.lowBit!,
        color: r.color,
        description: r.description,
        note: r.note,
      })),
    };
  }

  return assignFieldBitRanges(rawList, bitOrder);
}

function parseBitfieldSpec(ctx: TemplateLoadContext): BitfieldSpec {
  const yaml = ctx.parsedYaml;
  const trimmedBody = ctx.bodySource.trim();

  // Check preset (from YAML or bare single-token L1 body)
  const presetId = (yaml !== null ? normalizePresetId(yaml.preset) : null) ?? normalizePresetId(trimmedBody);
  const presetDef = presetId !== null ? BITFIELD_PRESETS[presetId] : null;

  let bitOrder: BitOrder = presetDef?.bitOrder ?? "msb";
  if (yaml !== null && (yaml.bitOrder !== undefined || yaml.order !== undefined)) {
    bitOrder = parseBitOrder(yaml.bitOrder ?? yaml.order, bitOrder);
  }

  let fields: BitfieldFieldSpec[];
  let totalBits: number;

  if (yaml !== null && yaml.fields !== undefined) {
    const parsed = parseBitfieldFieldsFromYaml(yaml.fields, bitOrder);
    fields = parsed.fields;
    totalBits = parsed.totalBits;
  } else if (presetDef !== null) {
    const assigned = assignFieldBitRanges(presetDef.fields, bitOrder);
    fields = assigned.fields;
    totalBits = assigned.totalBits;
  } else if (yaml !== null && isPureNumericMap(yaml)) {
    const rawFields = Object.entries(yaml).map(([name, bits]) => ({ name, bits: Number(bits) }));
    const assigned = assignFieldBitRanges(rawFields, bitOrder);
    fields = assigned.fields;
    totalBits = assigned.totalBits;
  } else {
    const l1 = parseL1BitfieldLines(trimmedBody);
    if (l1 !== null) {
      fields = l1.fields;
      totalBits = l1.totalBits;
      if (yaml === null || (yaml.bitOrder === undefined && yaml.order === undefined)) {
        bitOrder = l1.bitOrder;
      }
    } else {
      throw new FastVizError(
        "CONFIG_INVALID",
        "bitfield 需要指定 preset（如 ieee754-fp32 / ipv4 / tcp / riscv-r）、fields 数组或简写位宽行（如 sign: 1）。",
      );
    }
  }

  if (yaml !== null && typeof yaml.bits === "number" && Number.isInteger(yaml.bits) && yaml.bits >= totalBits) {
    totalBits = yaml.bits;
  }
  if (totalBits > 1024) {
    throw new FastVizError("CONFIG_LIMIT", "位域总宽度不得超过 1024 位。");
  }

  const defaultBitsPerRow = presetDef?.bitsPerRow ?? (totalBits <= 32 ? totalBits : 32);
  let bitsPerRow = defaultBitsPerRow;
  if (yaml !== null && typeof yaml.bitsPerRow === "number" && Number.isInteger(yaml.bitsPerRow)) {
    if (yaml.bitsPerRow < 4 || yaml.bitsPerRow > 64) {
      throw new FastVizError("CONFIG_LIMIT", "bitsPerRow 必须在 4 到 64 之间。");
    }
    bitsPerRow = yaml.bitsPerRow;
  }

  const ieee754: Ieee754Format | null =
    (yaml !== null ? parseIeeeFormat(yaml.ieee754) : null) ?? presetDef?.ieee754 ?? null;

  const hasExplicitValue = yaml !== null && (yaml.value !== undefined || yaml.floatValue !== undefined || yaml.float !== undefined);
  const canBeInteractive = totalBits <= 64;
  let interactive = canBeInteractive && (
    hasExplicitValue ||
    ieee754 !== null ||
    (presetDef?.interactive ?? false) ||
    (yaml !== null && yaml.interactive === true) ||
    (presetDef === null && totalBits <= 32)
  );
  if (yaml !== null && yaml.interactive === false) {
    interactive = false;
  }

  let initialValue: bigint = presetDef?.defaultValue ?? 0n;
  if (yaml !== null) {
    const rawFloat = yaml.floatValue ?? yaml.float;
    if (rawFloat !== undefined && rawFloat !== null) {
      const fmt: Ieee754Format = ieee754 ?? (totalBits === 16 ? "fp16" : "fp32");
      if (typeof rawFloat === "number" || typeof rawFloat === "string") {
        initialValue = encodeIeee754(fmt, rawFloat);
      }
    } else if (yaml.value !== undefined && yaml.value !== null) {
      const parsedVal = parseBigIntValue(yaml.value, totalBits);
      if (parsedVal === null) {
        throw new FastVizError("CONFIG_INVALID", `无法解析初始位值 “${formatUnknownValue(yaml.value)}”。`);
      }
      initialValue = parsedVal;
    }
  }
  initialValue = initialValue & maskForBits(totalBits);

  return {
    mode: "bitfield",
    title: (yaml !== null ? parseOptionalString(yaml.title) : null) ?? presetDef?.defaultTitle ?? null,
    subtitle: yaml !== null ? parseOptionalString(yaml.subtitle) : null,
    style: yaml !== null ? parseStyleOption(yaml.style) : undefined,
    height: yaml !== null ? parseOptionalHeight(yaml.height) : undefined,
    preset: presetId,
    ieee754,
    bits: totalBits,
    bitsPerRow,
    bitOrder,
    fields,
    interactive,
    initialValue,
  };
}

function parseRegionsSpec(yaml: Record<string, unknown>): RegionsMemorySpec {
  if (!Array.isArray(yaml.regions) || yaml.regions.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "memory.regions 必须是非空数组。");
  }

  const regions: MemoryRegionSpec[] = [];
  const pointers: MemoryPointerSpec[] = [];

  yaml.regions.forEach((rawRegion, rIdx) => {
    if (!isPlainRecord(rawRegion)) {
      throw new FastVizError("CONFIG_INVALID", `regions[${rIdx}] 必须是对象。`);
    }
    const id = typeof rawRegion.id === "string" && rawRegion.id.trim().length > 0
      ? rawRegion.id.trim()
      : (typeof rawRegion.name === "string" && rawRegion.name.trim().length > 0
        ? rawRegion.name.trim()
        : `region-${rIdx + 1}`);
    const title = typeof rawRegion.title === "string" && rawRegion.title.trim().length > 0
      ? rawRegion.title.trim()
      : (typeof rawRegion.label === "string" && rawRegion.label.trim().length > 0 ? rawRegion.label.trim() : id);
    const rawKind = typeof rawRegion.kind === "string" ? rawRegion.kind.trim().toLowerCase() : id.toLowerCase();
    let kind: "stack" | "heap" | "static" | "code" = "heap";
    if (rawKind.includes("stack")) kind = "stack";
    else if (rawKind.includes("static") || rawKind.includes("data") || rawKind.includes("bss")) kind = "static";
    else if (rawKind.includes("code") || rawKind.includes("text")) kind = "code";

    const rawSlots = Array.isArray(rawRegion.slots)
      ? rawRegion.slots
      : (Array.isArray(rawRegion.cells) ? rawRegion.cells : (Array.isArray(rawRegion.items) ? rawRegion.items : []));
    const slots: MemorySlotSpec[] = [];

    rawSlots.forEach((rawSlot, sIdx) => {
      if (!isPlainRecord(rawSlot)) return;
      const slotId = typeof rawSlot.id === "string" && rawSlot.id.trim().length > 0
        ? rawSlot.id.trim()
        : `${id}-${sIdx}`;
      const label = typeof rawSlot.label === "string"
        ? rawSlot.label.trim()
        : (typeof rawSlot.name === "string" ? rawSlot.name.trim() : slotId);
      const value = rawSlot.value !== undefined && rawSlot.value !== null ? formatUnknownValue(rawSlot.value) : "";
      const address = typeof rawSlot.address === "string"
        ? rawSlot.address.trim()
        : (typeof rawSlot.addr === "string" ? rawSlot.addr.trim() : undefined);
      const tag = typeof rawSlot.tag === "string" ? rawSlot.tag.trim() : undefined;
      const color = typeof rawSlot.color === "string" ? rawSlot.color.trim() : undefined;
      const ref = typeof rawSlot.ref === "string"
        ? rawSlot.ref.trim()
        : (typeof rawSlot.target === "string" ? rawSlot.target.trim() : undefined);

      slots.push({ id: slotId, label, value, address, tag, color, ref });
      if (ref !== undefined && ref.length > 0) {
        pointers.push({ from: slotId, to: ref, color });
      }
    });

    regions.push({ id, title, kind, slots });
  });

  if (Array.isArray(yaml.pointers)) {
    for (const rawPtr of yaml.pointers) {
      if (!isPlainRecord(rawPtr)) continue;
      const from = typeof rawPtr.from === "string" ? rawPtr.from.trim() : "";
      const to = typeof rawPtr.to === "string" ? rawPtr.to.trim() : "";
      if (from.length > 0 && to.length > 0) {
        pointers.push({
          from,
          to,
          label: typeof rawPtr.label === "string" ? rawPtr.label.trim() : undefined,
          color: typeof rawPtr.color === "string" ? rawPtr.color.trim() : undefined,
        });
      }
    }
  }

  return {
    mode: "memory",
    submode: "regions",
    title: parseOptionalString(yaml.title),
    subtitle: parseOptionalString(yaml.subtitle),
    style: parseStyleOption(yaml.style),
    height: parseOptionalHeight(yaml.height),
    regions,
    pointers,
  };
}

function parseStructSpec(ctx: TemplateLoadContext): StructMemorySpec {
  const yaml = ctx.parsedYaml;
  const arch: MemoryArch = yaml !== null ? parseArch(yaml.arch) : "x64";
  const pack: StructPack = yaml !== null ? parsePack(yaml.pack) : "auto";
  const fields: StructFieldSpec[] = [];
  let structName: string | null = yaml !== null ? parseOptionalString(yaml.name ?? yaml.struct) : null;

  if (yaml !== null && Array.isArray(yaml.fields)) {
    for (const item of yaml.fields) {
      if (typeof item === "string") {
        const parsed = parseStructFieldLine(item, arch);
        if (parsed === null) {
          throw new FastVizError("CONFIG_INVALID", `无法解析结构体字段声明：“${item}”。`);
        }
        fields.push(parsed);
      } else if (isPlainRecord(item)) {
        const name = typeof item.name === "string" && item.name.trim().length > 0
          ? item.name.trim()
          : `field_${fields.length}`;
        const rawType = typeof item.type === "string" ? item.type.trim() : "";
        const typeInfo = rawType.length > 0 ? resolvePrimitiveType(rawType, arch) : null;
        const hasExplicitSize = typeof item.size === "number" && Number.isInteger(item.size) && item.size > 0;
        const size = hasExplicitSize ? (item.size as number) : (typeInfo?.size ?? null);
        if (size === null) {
          throw new FastVizError("CONFIG_INVALID", `结构体字段“${name}”需要有效的 type 或正整数 size。`);
        }
        const hasExplicitAlign = typeof item.align === "number" && Number.isInteger(item.align) && item.align > 0;
        const align = hasExplicitAlign
          ? (item.align as number)
          : (typeInfo?.align ?? Math.min(size, arch === "x64" ? 8 : 4));
        fields.push({
          name,
          type: rawType.length > 0 ? rawType : `${size}B`,
          size,
          align,
          explicitSize: hasExplicitSize,
          explicitAlign: hasExplicitAlign,
          color: typeof item.color === "string" ? item.color.trim() : undefined,
          note: typeof item.note === "string" ? item.note.trim() : undefined,
        });
      }
    }
  } else if (yaml !== null && typeof yaml.struct === "string" && yaml.struct.includes(";")) {
    const parsed = splitStructStatements(yaml.struct);
    if (parsed.structName !== null) structName = parsed.structName;
    for (const line of parsed.lines) {
      const f = parseStructFieldLine(line, arch);
      if (f !== null) fields.push(f);
    }
  } else if (yaml !== null && isPureStructTypeMap(yaml, arch)) {
    for (const [name, rawType] of Object.entries(yaml)) {
      const f = parseStructFieldLine(`${name}: ${String(rawType)}`, arch);
      if (f !== null) fields.push(f);
    }
  } else {
    const parsed = splitStructStatements(ctx.bodySource);
    if (parsed.structName !== null && structName === null) structName = parsed.structName;
    for (const line of parsed.lines) {
      const f = parseStructFieldLine(line, arch);
      if (f === null) {
        throw new FastVizError("CONFIG_INVALID", `无法解析结构体字段声明：“${line}”。`);
      }
      fields.push(f);
    }
  }

  if (fields.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "结构体内存布局至少需要 1 个有效字段。");
  }

  let bytesPerRow: number | null = null;
  if (yaml !== null && typeof yaml.bytesPerRow === "number" && Number.isInteger(yaml.bytesPerRow)) {
    if (yaml.bytesPerRow < 1 || yaml.bytesPerRow > 16) {
      throw new FastVizError("CONFIG_LIMIT", "bytesPerRow 必须在 1 到 16 之间。");
    }
    bytesPerRow = yaml.bytesPerRow;
  }

  const compareOptimal = yaml !== null && (yaml.compareOptimal === true || yaml.compare === true);

  return {
    mode: "memory",
    submode: "struct",
    title: (yaml !== null ? parseOptionalString(yaml.title) : null) ?? (structName !== null ? `struct ${structName}` : null),
    subtitle: yaml !== null ? parseOptionalString(yaml.subtitle) : null,
    style: yaml !== null ? parseStyleOption(yaml.style) : undefined,
    height: yaml !== null ? parseOptionalHeight(yaml.height) : undefined,
    structName,
    arch,
    pack,
    bytesPerRow,
    fields,
    compareOptimal,
  };
}

export function parseMemSpec(ctx: TemplateLoadContext): MemSpec {
  const mode = inferMemMode(ctx);
  if (mode === "bitfield") {
    return parseBitfieldSpec(ctx);
  }
  if (ctx.parsedYaml !== null && ctx.parsedYaml.regions !== undefined) {
    return parseRegionsSpec(ctx.parsedYaml);
  }
  return parseStructSpec(ctx);
}
