import { FastVizError } from "../../core/errors";
import type {
  BitfieldFieldSpec,
  BitfieldPresetId,
  BitfieldSpec,
  BitOrder,
  Ieee754Format,
} from "./schema";

export interface BitfieldPresetDefinition {
  readonly id: BitfieldPresetId;
  readonly defaultTitle: string;
  readonly bits: number;
  readonly bitsPerRow: number;
  readonly bitOrder: BitOrder;
  readonly ieee754: Ieee754Format | null;
  readonly interactive: boolean;
  readonly defaultValue: bigint;
  readonly fields: ReadonlyArray<{
    readonly name: string;
    readonly bits: number;
    readonly description?: string;
    readonly color?: string;
  }>;
}

export interface Ieee754Decoded {
  readonly format: Ieee754Format;
  readonly totalBits: number;
  readonly signBit: 0 | 1;
  readonly signChar: "+" | "-";
  readonly expBits: number;
  readonly fracBits: number;
  readonly expWidth: number;
  readonly fracWidth: number;
  readonly bias: number;
  readonly classification: "Normalized" | "Subnormal" | "Zero" | "Infinity" | "NaN";
  readonly classificationLabel: string;
  readonly unbiasedExp: number | null;
  readonly numericValue: number;
  readonly formattedValue: string;
  readonly formula: string;
}

export interface BitfieldRowSegment {
  readonly fieldIndex: number;
  readonly field: BitfieldFieldSpec;
  readonly row: number;
  /** Column index within the row [0, bitsPerRow - 1] from left to right. */
  readonly startCol: number;
  readonly spanCols: number;
  /** Bit indices (matching getBit(value, bitIndex)) covered left-to-right in this segment. */
  readonly bitIndices: readonly number[];
  readonly label: string;
  readonly isContinuation: boolean;
  readonly continuesNext: boolean;
}

export interface Ieee754QuickPreset {
  readonly label: string;
  readonly input: number | string;
}

export const IEEE754_QUICK_PRESETS: readonly Ieee754QuickPreset[] = [
  { label: "1.0", input: 1.0 },
  { label: "-0.5", input: -0.5 },
  { label: "π", input: Math.PI },
  { label: "+0", input: 0 },
  { label: "-0", input: "-0" },
  { label: "+Inf", input: "Infinity" },
  { label: "NaN", input: "NaN" },
  { label: "Min Sub", input: "min-subnormal" },
];

export const BITFIELD_PRESETS: Readonly<Record<BitfieldPresetId, BitfieldPresetDefinition>> = {
  "ieee754-fp32": {
    id: "ieee754-fp32",
    defaultTitle: "IEEE 754 Single Precision (FP32)",
    bits: 32,
    bitsPerRow: 32,
    bitOrder: "msb",
    ieee754: "fp32",
    interactive: true,
    defaultValue: 0x40490fdbn, // ~3.1415927
    fields: [
      { name: "Sign", bits: 1, description: "Sign bit S (0 = +, 1 = -)" },
      { name: "Exponent", bits: 8, description: "Biased exponent E (bias = 127)" },
      { name: "Mantissa", bits: 23, description: "Fraction / significand M (23 bits)" },
    ],
  },
  "ieee754-fp16": {
    id: "ieee754-fp16",
    defaultTitle: "IEEE 754 Half Precision (FP16)",
    bits: 16,
    bitsPerRow: 16,
    bitOrder: "msb",
    ieee754: "fp16",
    interactive: true,
    defaultValue: 0x4248n, // ~3.140625
    fields: [
      { name: "Sign", bits: 1, description: "Sign bit S (0 = +, 1 = -)" },
      { name: "Exponent", bits: 5, description: "Biased exponent E (bias = 15)" },
      { name: "Mantissa", bits: 10, description: "Fraction / significand M (10 bits)" },
    ],
  },
  "ieee754-bf16": {
    id: "ieee754-bf16",
    defaultTitle: "Brain Floating Point (BF16)",
    bits: 16,
    bitsPerRow: 16,
    bitOrder: "msb",
    ieee754: "bf16",
    interactive: true,
    defaultValue: 0x4049n, // ~3.140625
    fields: [
      { name: "Sign", bits: 1, description: "Sign bit S (0 = +, 1 = -)" },
      { name: "Exponent", bits: 8, description: "Biased exponent E (bias = 127)" },
      { name: "Mantissa", bits: 7, description: "Fraction / significand M (7 bits)" },
    ],
  },
  "riscv-r": {
    id: "riscv-r",
    defaultTitle: "RISC-V RV32I R-Type Instruction",
    bits: 32,
    bitsPerRow: 32,
    bitOrder: "msb",
    ieee754: null,
    interactive: true,
    // add x1, x2, x3 => funct7=0, rs2=3, rs1=2, funct3=0, rd=1, opcode=0x33
    defaultValue: 0x003100b3n,
    fields: [
      { name: "funct7", bits: 7, description: "7-bit function code (e.g. 0x00 ADD, 0x20 SUB)" },
      { name: "rs2", bits: 5, description: "Source register 2 (x0..x31)" },
      { name: "rs1", bits: 5, description: "Source register 1 (x0..x31)" },
      { name: "funct3", bits: 3, description: "3-bit ALU operation selector" },
      { name: "rd", bits: 5, description: "Destination register (x0..x31)" },
      { name: "opcode", bits: 7, description: "Instruction opcode (R-type = 0110011 = 0x33)" },
    ],
  },
  ipv4: {
    id: "ipv4",
    defaultTitle: "IPv4 Packet Header (RFC 791)",
    bits: 160,
    bitsPerRow: 32,
    bitOrder: "lsb",
    ieee754: null,
    interactive: false,
    defaultValue: 0n,
    fields: [
      { name: "Version", bits: 4, description: "IP version (4)" },
      { name: "IHL", bits: 4, description: "Internet Header Length (32-bit words)" },
      { name: "DSCP / ECN", bits: 8, description: "Differentiated Services & Explicit Congestion" },
      { name: "Total Length", bits: 16, description: "Packet length in bytes (header + data)" },
      { name: "Identification", bits: 16, description: "Fragment group identifier" },
      { name: "Flags", bits: 3, description: "Reserved, DF (Don't Fragment), MF (More Fragments)" },
      { name: "Fragment Offset", bits: 13, description: "Offset in 8-byte blocks" },
      { name: "TTL", bits: 8, description: "Time To Live (hop limit)" },
      { name: "Protocol", bits: 8, description: "Payload protocol (6=TCP, 17=UDP, 1=ICMP)" },
      { name: "Header Checksum", bits: 16, description: "16-bit one's complement header checksum" },
      { name: "Source IP Address", bits: 32, description: "32-bit IPv4 sender address" },
      { name: "Destination IP Address", bits: 32, description: "32-bit IPv4 receiver address" },
    ],
  },
  tcp: {
    id: "tcp",
    defaultTitle: "TCP Segment Header (RFC 9293)",
    bits: 160,
    bitsPerRow: 32,
    bitOrder: "lsb",
    ieee754: null,
    interactive: false,
    defaultValue: 0n,
    fields: [
      { name: "Source Port", bits: 16, description: "Sending port number" },
      { name: "Destination Port", bits: 16, description: "Receiving port number" },
      { name: "Sequence Number", bits: 32, description: "Initial or accumulated sequence number" },
      { name: "Acknowledgment Number", bits: 32, description: "Next expected sequence number (if ACK set)" },
      { name: "Data Offset", bits: 4, description: "TCP header size in 32-bit words" },
      { name: "Rsrvd", bits: 4, description: "Reserved bits (0)" },
      { name: "CWR/ECE/URG/ACK/PSH/RST/SYN/FIN", bits: 8, description: "8 TCP control flags" },
      { name: "Window Size", bits: 16, description: "Receive window size for flow control" },
      { name: "Checksum", bits: 16, description: "Header + pseudo-header + payload checksum" },
      { name: "Urgent Pointer", bits: 16, description: "Offset from sequence number to urgent data" },
    ],
  },
};

export function maskForBits(bits: number): bigint {
  if (bits <= 0) return 0n;
  return (1n << BigInt(bits)) - 1n;
}

export function getBit(value: bigint, bitIndex: number): 0 | 1 {
  if (bitIndex < 0) return 0;
  return ((value >> BigInt(bitIndex)) & 1n) === 1n ? 1 : 0;
}

export function toggleBit(value: bigint, bitIndex: number, totalBits: number): bigint {
  if (bitIndex < 0 || bitIndex >= totalBits) return value & maskForBits(totalBits);
  const flipped = value ^ (1n << BigInt(bitIndex));
  return flipped & maskForBits(totalBits);
}

export function extractFieldBits(value: bigint, highBit: number, lowBit: number): bigint {
  const lo = Math.min(highBit, lowBit);
  const hi = Math.max(highBit, lowBit);
  const width = hi - lo + 1;
  return (value >> BigInt(lo)) & maskForBits(width);
}

export function toSignedTwosComplement(value: bigint, totalBits: number): bigint {
  const masked = value & maskForBits(totalBits);
  if (totalBits <= 0) return 0n;
  const signMask = 1n << BigInt(totalBits - 1);
  if ((masked & signMask) !== 0n) {
    return masked - (1n << BigInt(totalBits));
  }
  return masked;
}

export function formatHex(value: bigint, totalBits: number): string {
  const masked = value & maskForBits(totalBits);
  const hexDigits = Math.max(1, Math.ceil(totalBits / 4));
  return `0x${masked.toString(16).toUpperCase().padStart(hexDigits, "0")}`;
}

export function formatBinary(value: bigint, bits: number): string {
  const masked = value & maskForBits(bits);
  return masked.toString(2).padStart(bits, "0");
}

export function parseBigIntValue(raw: unknown, totalBits: number): bigint | null {
  const mask = maskForBits(totalBits);
  if (typeof raw === "bigint") {
    return raw & mask;
  }
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw)) return null;
    return BigInt(raw) & mask;
  }
  if (typeof raw === "string") {
    const cleaned = raw.trim().replace(/[_\s]/g, "");
    if (cleaned.length === 0) return null;
    try {
      if (/^[+-]?0x[0-9a-f]+$/i.test(cleaned)) {
        const negative = cleaned.startsWith("-");
        const digits = cleaned.replace(/^[+-]?0x/i, "");
        const parsed = BigInt(`0x${digits}`);
        return (negative ? -parsed : parsed) & mask;
      }
      if (/^[+-]?0b[01]+$/i.test(cleaned)) {
        const negative = cleaned.startsWith("-");
        const digits = cleaned.replace(/^[+-]?0b/i, "");
        const parsed = BigInt(`0b${digits}`);
        return (negative ? -parsed : parsed) & mask;
      }
      if (/^[+-]?\d+$/.test(cleaned)) {
        return BigInt(cleaned) & mask;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function parseBitfieldValueStrict(raw: unknown, totalBits: number, fieldPath = "value"): bigint {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `${fieldPath} 必须是有限安全整数或带引号的整数字符串（如 "0xffffffffffffffff"）。`,
        { field: fieldPath },
      );
    }
    if (!Number.isInteger(raw)) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `${fieldPath} 不能是小数（${raw}）；位域整数值请填写整数，IEEE 754 浮点数请使用 floatValue。`,
        { field: fieldPath },
      );
    }
    if (!Number.isSafeInteger(raw)) {
      throw new FastVizError(
        "CONFIG_INVALID",
        `${fieldPath} 超出 JavaScript 安全整数范围（±(2^53−1)），YAML 解析为数字会丢失精度；请改用引号字符串（如 value: "0xffffffffffffffff"）。`,
        { field: fieldPath },
      );
    }
    return BigInt(raw) & maskForBits(totalBits);
  }

  const parsed = parseBigIntValue(raw, totalBits);
  if (parsed === null) {
    const repr = typeof raw === "string" ? raw : String(raw);
    throw new FastVizError(
      "CONFIG_INVALID",
      `${fieldPath} 无法解析为位域整数（“${repr}”）；请使用安全整数或十进制/0x 十六进制/0b 二进制整数字符串。`,
      { field: fieldPath },
    );
  }
  return parsed;
}

interface IeeeFormatParams {
  readonly totalBits: number;
  readonly expWidth: number;
  readonly fracWidth: number;
  readonly bias: number;
}

function getIeeeFormatParams(format: Ieee754Format): IeeeFormatParams {
  switch (format) {
    case "fp32":
      return { totalBits: 32, expWidth: 8, fracWidth: 23, bias: 127 };
    case "fp16":
      return { totalBits: 16, expWidth: 5, fracWidth: 10, bias: 15 };
    case "bf16":
      return { totalBits: 16, expWidth: 8, fracWidth: 7, bias: 127 };
  }
}

function float32ToBits(num: number): number {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setFloat32(0, num, false);
  return view.getUint32(0, false);
}

function bitsToFloat32(bits: number): number {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint32(0, bits >>> 0, false);
  return view.getFloat32(0, false);
}

function float32BitsToFloat16Bits(f32Bits: number): number {
  const sign = (f32Bits >>> 31) & 1;
  const exp = (f32Bits >>> 23) & 0xff;
  const frac = f32Bits & 0x7fffff;

  // NaN / Inf
  if (exp === 0xff) {
    if (frac === 0) {
      return (sign << 15) | 0x7c00;
    }
    const payload = (frac >>> 13) | 0x0200; // quiet NaN
    return (sign << 15) | 0x7c00 | (payload & 0x03ff);
  }

  // Unbiased exponent in fp32
  const unbiased = exp - 127;
  const fp16Exp = unbiased + 15;

  // Overflow -> Infinity
  if (fp16Exp >= 31) {
    return (sign << 15) | 0x7c00;
  }

  // Subnormal or underflow
  if (fp16Exp <= 0) {
    if (fp16Exp < -10) {
      return sign << 15;
    }
    // Hidden leading 1 plus 23-bit fraction -> shift right by (14 - fp16Exp)
    const mantissa = 0x800000 | frac;
    const shift = 14 - fp16Exp;
    const halfWay = 1 << (shift - 1);
    const lsb = (mantissa >>> shift) & 1;
    const remainder = mantissa & ((1 << shift) - 1);
    let rounded = mantissa >>> shift;
    if (remainder > halfWay || (remainder === halfWay && lsb === 1)) {
      rounded += 1;
    }
    return (sign << 15) | rounded;
  }

  // Normal fp16 with round-to-nearest-even
  const lsb = (frac >>> 13) & 1;
  const remainder = frac & 0x1fff;
  let roundedFrac = frac >>> 13;
  let outExp = fp16Exp;
  if (remainder > 0x1000 || (remainder === 0x1000 && lsb === 1)) {
    roundedFrac += 1;
    if (roundedFrac === 0x400) {
      roundedFrac = 0;
      outExp += 1;
      if (outExp >= 31) {
        return (sign << 15) | 0x7c00;
      }
    }
  }
  return (sign << 15) | (outExp << 10) | roundedFrac;
}

function float32BitsToBf16Bits(f32Bits: number): number {
  const exp = (f32Bits >>> 23) & 0xff;
  const frac = f32Bits & 0x7fffff;
  if (exp === 0xff && frac !== 0) {
    // Preserve NaN as quiet NaN
    return ((f32Bits >>> 16) | 0x0040) & 0xffff;
  }
  // Round-to-nearest-even on top 16 bits
  const lsb = (f32Bits >>> 16) & 1;
  const roundingBias = 0x7fff + lsb;
  return ((f32Bits + roundingBias) >>> 16) & 0xffff;
}

export function encodeIeee754(format: Ieee754Format, input: number | string): bigint {
  if (typeof input === "string") {
    const trimmed = input.trim().toLowerCase();
    if (trimmed === "min-subnormal" || trimmed === "min subnormal") {
      return 1n;
    }
    if (trimmed === "-0" || trimmed === "-0.0") {
      const { totalBits } = getIeeeFormatParams(format);
      return 1n << BigInt(totalBits - 1);
    }
    if (trimmed === "+0" || trimmed === "0" || trimmed === "0.0") {
      return 0n;
    }
    if (trimmed === "inf" || trimmed === "+inf" || trimmed === "infinity" || trimmed === "+infinity") {
      return encodeIeee754(format, Number.POSITIVE_INFINITY);
    }
    if (trimmed === "-inf" || trimmed === "-infinity") {
      return encodeIeee754(format, Number.NEGATIVE_INFINITY);
    }
    if (trimmed === "nan") {
      return encodeIeee754(format, Number.NaN);
    }
    if (trimmed === "pi" || trimmed === "π") {
      return encodeIeee754(format, Math.PI);
    }
    if (trimmed === "-pi" || trimmed === "-π") {
      return encodeIeee754(format, -Math.PI);
    }
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) {
      return encodeIeee754(format, Number.NaN);
    }
    return encodeIeee754(format, parsed);
  }

  const f32Bits = float32ToBits(input);
  if (format === "fp32") {
    return BigInt(f32Bits >>> 0);
  }
  if (format === "fp16") {
    return BigInt(float32BitsToFloat16Bits(f32Bits));
  }
  return BigInt(float32BitsToBf16Bits(f32Bits));
}

function formatFloatDecimal(value: number, signBit: 0 | 1): string {
  if (Number.isNaN(value)) return "NaN";
  if (!Number.isFinite(value)) return signBit === 1 ? "-Infinity" : "+Infinity";
  if (value === 0) return signBit === 1 ? "-0" : "+0";
  const abs = Math.abs(value);
  if (abs >= 1e6 || abs < 1e-4) {
    return value.toExponential(6).replace(/\.?0+e/, "e");
  }
  return Number(value.toPrecision(7)).toString();
}

export function decodeIeee754(format: Ieee754Format, rawBits: bigint): Ieee754Decoded {
  const { totalBits, expWidth, fracWidth, bias } = getIeeeFormatParams(format);
  const masked = rawBits & maskForBits(totalBits);
  const signBit = getBit(masked, totalBits - 1);
  const signChar: "+" | "-" = signBit === 1 ? "-" : "+";
  const expMask = (1 << expWidth) - 1;
  const expBits = Number((masked >> BigInt(fracWidth)) & BigInt(expMask));
  const fracMask = (1 << fracWidth) - 1;
  const fracBits = Number(masked & BigInt(fracMask));
  const allOnesExp = expMask;

  if (expBits === allOnesExp) {
    if (fracBits === 0) {
      const value = signBit === 1 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
      return {
        format,
        totalBits,
        signBit,
        signChar,
        expBits,
        fracBits,
        expWidth,
        fracWidth,
        bias,
        classification: "Infinity",
        classificationLabel: signBit === 1 ? "-Infinity" : "+Infinity",
        unbiasedExp: null,
        numericValue: value,
        formattedValue: signBit === 1 ? "-Infinity" : "+Infinity",
        formula: `E = ${allOnesExp} (all 1s), M = 0 ⇒ ${signChar}∞`,
      };
    }
    return {
      format,
      totalBits,
      signBit,
      signChar,
      expBits,
      fracBits,
      expWidth,
      fracWidth,
      bias,
      classification: "NaN",
      classificationLabel: "NaN",
      unbiasedExp: null,
      numericValue: Number.NaN,
      formattedValue: "NaN",
      formula: `E = ${allOnesExp} (all 1s), M = 0x${fracBits.toString(16).toUpperCase()} ≠ 0 ⇒ NaN`,
    };
  }

  if (expBits === 0) {
    if (fracBits === 0) {
      const value = signBit === 1 ? -0 : 0;
      return {
        format,
        totalBits,
        signBit,
        signChar,
        expBits,
        fracBits,
        expWidth,
        fracWidth,
        bias,
        classification: "Zero",
        classificationLabel: signBit === 1 ? "-0 (Zero)" : "+0 (Zero)",
        unbiasedExp: 1 - bias,
        numericValue: value,
        formattedValue: signBit === 1 ? "-0" : "+0",
        formula: `(-1)^${signBit} × 0.0 × 2^(${1 - bias}) = ${signChar}0`,
      };
    }
    const fracRatio = fracBits / Math.pow(2, fracWidth);
    const subnormalExp = 1 - bias;
    const magnitude = fracRatio * Math.pow(2, subnormalExp);
    const value = signBit === 1 ? -magnitude : magnitude;
    const formattedValue = formatFloatDecimal(value, signBit);
    const fracStr = fracRatio.toPrecision(6).replace(/0+$/, "").replace(/\.$/, ".0");
    return {
      format,
      totalBits,
      signBit,
      signChar,
      expBits,
      fracBits,
      expWidth,
      fracWidth,
      bias,
      classification: "Subnormal",
      classificationLabel: "Subnormal",
      unbiasedExp: subnormalExp,
      numericValue: value,
      formattedValue,
      formula: `(-1)^${signBit} × ${fracStr} × 2^(${subnormalExp}) = ${formattedValue}`,
    };
  }

  const unbiasedExp = expBits - bias;
  const significand = 1 + fracBits / Math.pow(2, fracWidth);
  let numericValue: number;
  if (format === "fp32") {
    numericValue = bitsToFloat32(Number(masked));
  } else {
    const magnitude = significand * Math.pow(2, unbiasedExp);
    numericValue = signBit === 1 ? -magnitude : magnitude;
  }
  const formattedValue = formatFloatDecimal(numericValue, signBit);
  const sigStr = significand.toFixed(Math.min(7, Math.ceil(fracWidth * 0.31))).replace(/0+$/, "").replace(/\.$/, ".0");
  return {
    format,
    totalBits,
    signBit,
    signChar,
    expBits,
    fracBits,
    expWidth,
    fracWidth,
    bias,
    classification: "Normalized",
    classificationLabel: "Normalized",
    unbiasedExp,
    numericValue,
    formattedValue,
    formula: `(-1)^${signBit} × ${sigStr} × 2^(${expBits} - ${bias} = ${unbiasedExp}) = ${formattedValue}`,
  };
}

/** Maps a 0-based visual slot (left-to-right, top-to-bottom) to its real bit index. */
export function visualSlotToBitIndex(visualSlot: number, totalBits: number, bitOrder: BitOrder): number {
  return bitOrder === "msb" ? totalBits - 1 - visualSlot : visualSlot;
}

/** Maps a 0-based visual slot to its owning field index in spec.fields (or -1 if out of range). */
export function visualSlotToFieldIndex(visualSlot: number, spec: BitfieldSpec): number {
  let cursor = 0;
  for (let i = 0; i < spec.fields.length; i += 1) {
    const end = cursor + spec.fields[i].bits;
    if (visualSlot >= cursor && visualSlot < end) return i;
    cursor = end;
  }
  return -1;
}

/**
 * Picks responsive bits-per-row from [32, 16, 8] when bitsPerRow was not explicitly authored.
 * Explicit user bitsPerRow is always preserved unmodified.
 */
export function chooseResponsiveBitsPerRow(spec: BitfieldSpec, availableWidthPx: number): number {
  if (spec.bitsPerRowExplicit) return spec.bitsPerRow;
  if (!(availableWidthPx > 0)) return spec.bitsPerRow;
  const minCellW = spec.interactive ? 32 : 20;
  const tiers = [32, 16, 8];
  for (const tier of tiers) {
    const effective = Math.min(tier, spec.bitsPerRow);
    const multiRow = spec.bits > effective;
    const chromeW = (multiRow && effective % 8 === 0 ? 56 : 16) + 16;
    if (effective * minCellW + chromeW <= availableWidthPx) {
      return effective;
    }
  }
  return Math.min(8, spec.bitsPerRow);
}

/**
 * Slices bitfields into visual rows of `effectiveBitsPerRow` (defaults to `spec.bitsPerRow`).
 * Fields are assumed to be ordered from the visual start (leftmost bit in row 0) to the visual end.
 */
export function buildBitfieldRowSegments(
  spec: BitfieldSpec,
  effectiveBitsPerRow?: number,
): BitfieldRowSegment[] {
  const segments: BitfieldRowSegment[] = [];
  const rowWidth = Math.max(1, effectiveBitsPerRow ?? spec.bitsPerRow);
  let cursor = 0;

  spec.fields.forEach((field, fieldIndex) => {
    let remaining = field.bits;
    let firstPart = true;
    while (remaining > 0) {
      const row = Math.floor(cursor / rowWidth);
      const startCol = cursor % rowWidth;
      const room = rowWidth - startCol;
      const spanCols = Math.min(remaining, room);
      const continuesNext = remaining > spanCols;
      const bitIndices: number[] = [];
      for (let i = 0; i < spanCols; i += 1) {
        bitIndices.push(visualSlotToBitIndex(cursor + i, spec.bits, spec.bitOrder));
      }
      const isCont = !firstPart;
      const baseLabel = isCont ? `← ${field.name}` : field.name;
      segments.push({
        fieldIndex,
        field,
        row,
        startCol,
        spanCols,
        bitIndices,
        label: continuesNext ? `${baseLabel} →` : baseLabel,
        isContinuation: isCont,
        continuesNext,
      });
      cursor += spanCols;
      remaining -= spanCols;
      firstPart = false;
    }
  });

  return segments;
}

export function assignFieldBitRanges(
  rawFields: ReadonlyArray<{ name: string; bits: number; color?: string; description?: string; note?: string }>,
  bitOrder: BitOrder,
): { totalBits: number; fields: BitfieldFieldSpec[] } {
  const totalBits = rawFields.reduce((acc, f) => acc + f.bits, 0);
  if (totalBits <= 0) {
    throw new FastVizError("CONFIG_INVALID", "位域定义必须至少包含 1 个有效位。");
  }
  const fields: BitfieldFieldSpec[] = [];
  let cursor = 0;
  for (const raw of rawFields) {
    if (bitOrder === "msb") {
      const highBit = totalBits - 1 - cursor;
      const lowBit = totalBits - cursor - raw.bits;
      fields.push({
        name: raw.name,
        bits: raw.bits,
        highBit,
        lowBit,
        color: raw.color,
        description: raw.description,
        note: raw.note,
      });
    } else {
      const lowBit = cursor;
      const highBit = cursor + raw.bits - 1;
      fields.push({
        name: raw.name,
        bits: raw.bits,
        highBit,
        lowBit,
        color: raw.color,
        description: raw.description,
        note: raw.note,
      });
    }
    cursor += raw.bits;
  }
  return { totalBits, fields };
}
