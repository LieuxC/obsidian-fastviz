import { FastVizError } from "../../core/errors";
import { PLOT_STYLES, type PlotStyle } from "../../core/types";

export type MemMode = "bitfield" | "memory";
export type BitOrder = "msb" | "lsb";
export type MemoryArch = "x64" | "x86";
export type StructPack = "auto" | 1 | 2 | 4 | 8;

export type BitfieldPresetId =
  | "ieee754-fp32"
  | "ieee754-fp16"
  | "ieee754-bf16"
  | "riscv-r"
  | "ipv4"
  | "tcp";

export type Ieee754Format = "fp32" | "fp16" | "bf16";

export interface BitfieldFieldSpec {
  name: string;
  /** Bit width (1..bits). */
  bits: number;
  /** Explicit bit position (high bit, inclusive) when derived from bit-range syntax or sequential assignment. */
  highBit: number;
  /** Explicit bit position (low bit, inclusive). */
  lowBit: number;
  /** Optional custom fill color (CSS hex/color). */
  color?: string;
  /** Optional description shown in readout/tooltip. */
  description?: string;
  /** Optional static display text for protocol headers without interactive bit value. */
  note?: string;
}

export interface BitfieldSpec {
  mode: "bitfield";
  title: string | null;
  subtitle: string | null;
  style?: PlotStyle;
  height?: number;
  preset: BitfieldPresetId | null;
  ieee754: Ieee754Format | null;
  /** Total bit width of the diagram. */
  bits: number;
  /** Bits per visual row (defaults to bits when <= 32, or 32 for multi-row / 64-bit). */
  bitsPerRow: number;
  /** True only when user explicitly authored bitsPerRow in source config. */
  bitsPerRowExplicit?: boolean;
  bitOrder: BitOrder;
  fields: BitfieldFieldSpec[];
  /** Whether individual clickable 0/1 bit boxes are shown (only supported when bits <= 64). */
  interactive: boolean;
  /** Initial integer bit pattern for interactive mode (unsigned masked to `bits`). */
  initialValue: bigint;
}

export interface StructFieldSpec {
  name: string;
  type: string;
  size: number;
  align: number;
  explicitSize?: boolean;
  explicitAlign?: boolean;
  color?: string;
  note?: string;
}

export interface StructMemorySpec {
  mode: "memory";
  submode: "struct";
  title: string | null;
  subtitle: string | null;
  style?: PlotStyle;
  height?: number;
  structName: string | null;
  arch: MemoryArch;
  pack: StructPack;
  bytesPerRow: number | null;
  fields: StructFieldSpec[];
  compareOptimal: boolean;
}

export interface MemorySlotSpec {
  id: string;
  label: string;
  value: string;
  address?: string;
  tag?: string;
  color?: string;
  ref?: string;
}

export interface MemoryRegionSpec {
  id: string;
  title: string;
  kind: "stack" | "heap" | "static" | "code";
  slots: MemorySlotSpec[];
}

export interface MemoryPointerSpec {
  from: string;
  to: string;
  label?: string;
  color?: string;
}

export interface RegionsMemorySpec {
  mode: "memory";
  submode: "regions";
  title: string | null;
  subtitle: string | null;
  style?: PlotStyle;
  height?: number;
  regions: MemoryRegionSpec[];
  pointers: MemoryPointerSpec[];
}

export type MemorySpec = StructMemorySpec | RegionsMemorySpec;
export type MemSpec = BitfieldSpec | MemorySpec;

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseStyleOption(raw: unknown): PlotStyle | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if ((PLOT_STYLES as readonly string[]).includes(trimmed)) {
    return trimmed as PlotStyle;
  }
  return undefined;
}

export function parseOptionalHeight(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    throw new FastVizError("CONFIG_INVALID", "height 必须是有限整数。");
  }
  if (raw < 120 || raw > 2400) {
    throw new FastVizError("CONFIG_LIMIT", "height 必须在 120 到 2400 像素之间。");
  }
  return raw;
}

export function parseOptionalString(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}
