import { FastVizError } from "../../core/errors";
import type {
  MemoryArch,
  MemoryPointerSpec,
  MemoryRegionSpec,
  StructFieldSpec,
  StructPack,
} from "./schema";

export interface StructLayoutEntry {
  readonly kind: "field" | "padding";
  readonly fieldIndex: number;
  readonly name: string;
  readonly type: string;
  readonly offset: number;
  readonly size: number;
  readonly align: number;
  readonly color?: string;
  readonly note?: string;
}

export interface StructLayoutResult {
  readonly entries: readonly StructLayoutEntry[];
  readonly totalSize: number;
  readonly payloadBytes: number;
  readonly paddingBytes: number;
  readonly wastePercent: number;
  readonly structAlign: number;
  readonly wordSize: number;
}

export interface StructComparisonResult {
  readonly original: StructLayoutResult;
  readonly optimized: StructLayoutResult;
  readonly optimizedFields: readonly StructFieldSpec[];
  readonly bytesSaved: number;
  readonly percentSaved: number;
}

export interface TypeInfo {
  readonly size: number;
  readonly align: number;
}

export function resolvePrimitiveType(rawType: string, arch: MemoryArch): TypeInfo | null {
  const ptrSize = arch === "x64" ? 8 : 4;
  const cleaned = rawType
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^const\s+/i, "")
    .replace(/^volatile\s+/i, "")
    .trim();

  if (cleaned.length === 0) return null;

  // Pointer type: ends with * or contains *
  if (cleaned.includes("*") || cleaned.toLowerCase() === "ptr" || cleaned.toLowerCase() === "pointer") {
    return { size: ptrSize, align: ptrSize };
  }

  const lower = cleaned.toLowerCase();
  switch (lower) {
    case "char":
    case "signed char":
    case "unsigned char":
    case "bool":
    case "_bool":
    case "u8":
    case "i8":
    case "uint8_t":
    case "int8_t":
    case "byte":
      return { size: 1, align: 1 };
    case "short":
    case "short int":
    case "signed short":
    case "unsigned short":
    case "u16":
    case "i16":
    case "uint16_t":
    case "int16_t":
      return { size: 2, align: 2 };
    case "int":
    case "signed":
    case "signed int":
    case "unsigned":
    case "unsigned int":
    case "float":
    case "f32":
    case "u32":
    case "i32":
    case "uint32_t":
    case "int32_t":
    case "wchar_t":
      return { size: 4, align: 4 };
    case "long":
    case "long int":
    case "signed long":
    case "unsigned long":
    case "size_t":
    case "ssize_t":
    case "usize":
    case "isize":
    case "uintptr_t":
    case "intptr_t":
    case "ptrdiff_t":
      return { size: ptrSize, align: ptrSize };
    case "double":
    case "f64":
    case "long long":
    case "long long int":
    case "unsigned long long":
    case "u64":
    case "i64":
    case "uint64_t":
    case "int64_t":
      // On x86 SysV ABI, 64-bit scalars occupy 8 bytes with 4-byte alignment; on x64, 8-byte alignment.
      return { size: 8, align: arch === "x64" ? 8 : 4 };
    case "u128":
    case "i128":
    case "__int128":
      return { size: 16, align: arch === "x64" ? 16 : 8 };
    default:
      return null;
  }
}

/**
 * Parses a C/Rust-style field declaration line, e.g.:
 * - `char tag;`
 * - `unsigned long *next;`
 * - `char name[5];`
 * - `id: u32,`
 * - `flag: bool`
 */
export function parseStructFieldLine(rawLine: string, arch: MemoryArch): StructFieldSpec | null {
  const withoutComment = rawLine.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "").trim();
  const cleaned = withoutComment.replace(/[;,]$/, "").trim();
  if (cleaned.length === 0) return null;
  if (/^(struct|class|pub\s+struct)\b/i.test(cleaned) || cleaned === "{" || cleaned === "}") {
    return null;
  }

  // Rust-style: `name: Type` or `name: [Type; N]`
  const rustMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(.+)$/.exec(cleaned);
  if (rustMatch !== null && rustMatch[1] !== undefined && rustMatch[2] !== undefined) {
    const fieldName = rustMatch[1];
    const typeExpr = rustMatch[2].trim();
    const rustArrayMatch = /^\[\s*([^;\]]+?)\s*;\s*(\d+)\s*\]$/.exec(typeExpr);
    if (rustArrayMatch !== null && rustArrayMatch[1] !== undefined && rustArrayMatch[2] !== undefined) {
      const elemType = rustArrayMatch[1].trim();
      const count = Number.parseInt(rustArrayMatch[2], 10);
      const info = resolvePrimitiveType(elemType, arch);
      if (info !== null && count > 0) {
        return {
          name: fieldName,
          type: `[${elemType}; ${count}]`,
          size: info.size * count,
          align: info.align,
        };
      }
    }
    const info = resolvePrimitiveType(typeExpr, arch);
    if (info !== null) {
      return {
        name: fieldName,
        type: typeExpr,
        size: info.size,
        align: info.align,
      };
    }
  }

  // C-style: `<type...> <*...><name>[<count>]`
  const cMatch = /^(.+?)\s*(\*+)?\s*([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*\[\s*(\d+)\s*\])?$/.exec(cleaned);
  if (cMatch !== null && cMatch[1] !== undefined && cMatch[3] !== undefined) {
    const baseType = cMatch[1].trim();
    const stars = cMatch[2] ?? "";
    const fieldName = cMatch[3];
    const count = cMatch[4] !== undefined ? Number.parseInt(cMatch[4], 10) : 1;
    const fullType = stars.length > 0 ? `${baseType}${stars}` : baseType;
    const info = resolvePrimitiveType(fullType, arch);
    if (info !== null && count > 0) {
      return {
        name: fieldName,
        type: count > 1 ? `${fullType}[${count}]` : fullType,
        size: info.size * count,
        align: info.align,
      };
    }
  }

  return null;
}

export function resolveFieldMetricsForArch(
  field: StructFieldSpec,
  arch: MemoryArch,
): { size: number; align: number } {
  if (field.explicitSize && field.explicitAlign) {
    return { size: field.size, align: field.align };
  }
  const typeExpr = field.type.trim();
  let resolved: TypeInfo | null = null;
  let count = 1;

  const cArr = /^(.+?)\s*\[\s*(\d+)\s*\]$/.exec(typeExpr);
  const rustArr = /^\[\s*([^;\]]+?)\s*;\s*(\d+)\s*\]$/.exec(typeExpr);
  if (rustArr !== null && rustArr[1] !== undefined && rustArr[2] !== undefined) {
    resolved = resolvePrimitiveType(rustArr[1], arch);
    count = Number.parseInt(rustArr[2], 10);
  } else if (cArr !== null && cArr[1] !== undefined && cArr[2] !== undefined) {
    resolved = resolvePrimitiveType(cArr[1], arch);
    count = Number.parseInt(cArr[2], 10);
  } else {
    resolved = resolvePrimitiveType(typeExpr, arch);
  }

  const size = field.explicitSize ? field.size : (resolved !== null ? resolved.size * count : field.size);
  const align = field.explicitAlign ? field.align : (resolved !== null ? resolved.align : field.align);
  return { size, align };
}

export function effectiveAlignment(naturalAlign: number, pack: StructPack): number {
  const safeNatural = Math.max(1, Math.trunc(naturalAlign));
  if (pack === "auto") return safeNatural;
  return Math.max(1, Math.min(safeNatural, pack));
}

export function computeStructLayout(
  fields: readonly StructFieldSpec[],
  options: { arch: MemoryArch; pack: StructPack },
): StructLayoutResult {
  if (fields.length === 0) {
    throw new FastVizError("CONFIG_INVALID", "结构体内存布局至少需要 1 个字段。");
  }
  const entries: StructLayoutEntry[] = [];
  let offset = 0;
  let payloadBytes = 0;
  let paddingBytes = 0;
  let maxAlign = 1;

  fields.forEach((field, fieldIndex) => {
    const metrics = resolveFieldMetricsForArch(field, options.arch);
    const align = effectiveAlignment(metrics.align, options.pack);
    if (align > maxAlign) maxAlign = align;
    const pad = (align - (offset % align)) % align;
    if (pad > 0) {
      entries.push({
        kind: "padding",
        fieldIndex: -1,
        name: "padding",
        type: "pad",
        offset,
        size: pad,
        align: 1,
      });
      offset += pad;
      paddingBytes += pad;
    }
    entries.push({
      kind: "field",
      fieldIndex,
      name: field.name,
      type: field.type,
      offset,
      size: metrics.size,
      align,
      color: field.color,
      note: field.note,
    });
    offset += metrics.size;
    payloadBytes += metrics.size;
  });

  const tailPad = (maxAlign - (offset % maxAlign)) % maxAlign;
  if (tailPad > 0) {
    entries.push({
      kind: "padding",
      fieldIndex: -1,
      name: "tail padding",
      type: "pad",
      offset,
      size: tailPad,
      align: 1,
    });
    offset += tailPad;
    paddingBytes += tailPad;
  }

  const totalSize = offset;
  const wastePercent = totalSize > 0 ? (paddingBytes / totalSize) * 100 : 0;
  return {
    entries,
    totalSize,
    payloadBytes,
    paddingBytes,
    wastePercent,
    structAlign: maxAlign,
    wordSize: options.arch === "x64" ? 8 : 4,
  };
}

export function computeOptimalStructLayout(
  fields: readonly StructFieldSpec[],
  options: { arch: MemoryArch; pack: StructPack },
): StructComparisonResult {
  const original = computeStructLayout(fields, options);
  const indexed = fields.map((field, index) => {
    const metrics = resolveFieldMetricsForArch(field, options.arch);
    return {
      field,
      index,
      size: metrics.size,
      effAlign: effectiveAlignment(metrics.align, options.pack),
    };
  });
  indexed.sort((a, b) => {
    if (b.effAlign !== a.effAlign) return b.effAlign - a.effAlign;
    if (b.size !== a.size) return b.size - a.size;
    return a.index - b.index;
  });
  const optimizedFields = indexed.map((item) => item.field);
  const optimized = computeStructLayout(optimizedFields, options);
  const bytesSaved = Math.max(0, original.totalSize - optimized.totalSize);
  const percentSaved = original.totalSize > 0 ? (bytesSaved / original.totalSize) * 100 : 0;
  return {
    original,
    optimized,
    optimizedFields,
    bytesSaved,
    percentSaved,
  };
}

export interface SlotGeometry {
  readonly regionId: string;
  readonly slotId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly leftAnchor: readonly [number, number];
  readonly rightAnchor: readonly [number, number];
}

export interface RegionGeometry {
  readonly region: MemoryRegionSpec;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly headerHeight: number;
  readonly slots: readonly SlotGeometry[];
}

export interface PointerCurve {
  readonly pointer: MemoryPointerSpec;
  readonly source: SlotGeometry;
  readonly target: SlotGeometry;
  readonly pathD: string;
  readonly labelX: number;
  readonly labelY: number;
}

export interface RegionsDiagramLayout {
  readonly width: number;
  readonly height: number;
  readonly regions: readonly RegionGeometry[];
  readonly curves: readonly PointerCurve[];
}

export function computeRegionsLayout(
  regions: readonly MemoryRegionSpec[],
  pointers: readonly MemoryPointerSpec[],
): RegionsDiagramLayout {
  const padX = 28;
  const padY = 22;
  const colGap = 96;
  const colWidth = 228;
  const headerH = 34;
  const slotH = 36;
  const slotGap = 6;
  const innerPad = 10;

  const regionGeoms: RegionGeometry[] = [];
  const slotMap = new Map<string, SlotGeometry>();
  let maxBottom = 0;

  regions.forEach((region, colIdx) => {
    const x = padX + colIdx * (colWidth + colGap);
    const y = padY;
    const slotGeoms: SlotGeometry[] = [];
    let curY = y + headerH + innerPad;

    for (const slot of region.slots) {
      const sx = x + innerPad;
      const sw = colWidth - innerPad * 2;
      const geom: SlotGeometry = {
        regionId: region.id,
        slotId: slot.id,
        x: sx,
        y: curY,
        width: sw,
        height: slotH,
        leftAnchor: [sx, curY + slotH / 2],
        rightAnchor: [sx + sw, curY + slotH / 2],
      };
      slotGeoms.push(geom);
      slotMap.set(slot.id, geom);
      slotMap.set(`${region.id}.${slot.id}`, geom);
      if (slot.address !== undefined && slot.address.length > 0) {
        slotMap.set(slot.address, geom);
      }
      curY += slotH + slotGap;
    }

    const bodyH = Math.max(slotH, region.slots.length * (slotH + slotGap) - slotGap);
    const totalH = headerH + innerPad * 2 + bodyH;
    if (y + totalH > maxBottom) maxBottom = y + totalH;

    regionGeoms.push({
      region,
      x,
      y,
      width: colWidth,
      height: totalH,
      headerHeight: headerH,
      slots: slotGeoms,
    });
  });

  const curves: PointerCurve[] = [];
  let sameColCount = 0;

  for (const ptr of pointers) {
    const source = slotMap.get(ptr.from);
    const target = slotMap.get(ptr.to);
    if (source === undefined || target === undefined) continue;

    let pathD: string;
    let labelX: number;
    let labelY: number;

    if (source.regionId === target.regionId) {
      // Self-column arc routed gracefully on the right side
      const arcOffset = 34 + sameColCount * 16;
      sameColCount += 1;
      const [x1, y1] = source.rightAnchor;
      const [x2, y2] = target.rightAnchor;
      const cx = Math.max(x1, x2) + arcOffset;
      pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx.toFixed(1)} ${y1.toFixed(1)}, ${cx.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      labelX = cx - 4;
      labelY = (y1 + y2) / 2 - 4;
    } else if (source.x < target.x) {
      const [x1, y1] = source.rightAnchor;
      const [x2, y2] = target.leftAnchor;
      const dx = Math.max(36, (x2 - x1) * 0.45);
      pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      labelX = (x1 + x2) / 2;
      labelY = (y1 + y2) / 2 - 8;
    } else {
      const [x1, y1] = source.leftAnchor;
      const [x2, y2] = target.rightAnchor;
      const dx = Math.max(36, (x1 - x2) * 0.45);
      pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 - dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 + dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      labelX = (x1 + x2) / 2;
      labelY = (y1 + y2) / 2 - 8;
    }

    curves.push({ pointer: ptr, source, target, pathD, labelX, labelY });
  }

  const totalWidth = Math.max(360, padX * 2 + regions.length * colWidth + Math.max(0, regions.length - 1) * colGap + (sameColCount > 0 ? 48 : 0));
  const totalHeight = Math.max(180, maxBottom + padY);
  return {
    width: totalWidth,
    height: totalHeight,
    regions: regionGeoms,
    curves,
  };
}
