import type { Diagnostics } from "../src/core/runtime/diagnostics";
import {
  clearLiveSnapshot,
  sameParamValues,
  type Plot2DModel,
  type Plot3DModel,
} from "../src/core/runtime/plotModel";
import { normalizeSource } from "../src/core/config/normalizeSource";
export { normalizeSource };

export interface CacheWeightEstimate {
  readonly buffers: readonly ArrayBufferLike[];
  readonly snapshotBytes: number;
  readonly lightBytes: number;
  readonly gpuBytes?: number;
  readonly source: string;
}

export interface CacheWeightSummary {
  readonly totalEstimatedBytes: number;
  readonly bufferBytes: number;
  readonly snapshotBytes: number;
  readonly lightBytes: number;
  readonly gpuBytes: number;
  readonly peakEstimatedBytes: number;
  readonly peakBufferBytes: number;
  readonly peakSnapshotBytes: number;
  readonly peakGpuBytes: number;
  readonly distinctBufferCount: number;
  readonly sources: readonly string[];
  readonly maxTotalBytes: number;
  readonly maxEntryBytes: number;
}

export const DEFAULT_SHARED_CACHE_MAX_BYTES = 24 * 1024 * 1024;
export const DEFAULT_SINGLE_ENTRY_MAX_BYTES = 6 * 1024 * 1024;

function collectViewBuffer(set: Set<ArrayBufferLike>, view: ArrayBufferView | undefined): void {
  if (view === undefined || isDetachedTypedArray(view)) return;
  if (view.buffer.byteLength > 0) set.add(view.buffer);
}

export function estimatePlot3DWeight(model: Plot3DModel): CacheWeightEstimate {
  const buffers = new Set<ArrayBufferLike>();
  for (const s of model.data) {
    collectViewBuffer(buffers, s.positions);
    collectViewBuffer(buffers, s.valid);
    collectViewBuffer(buffers, s.indices);
    collectViewBuffer(buffers, s.normals);
  }
  for (const c of model.curvesData) {
    collectViewBuffer(buffers, c.positions);
    collectViewBuffer(buffers, c.valid);
  }
  const snap = model.liveSnapshot;
  return {
    buffers: [...buffers],
    snapshotBytes: snap !== null ? Math.max(Math.max(0, snap.width) * Math.max(0, snap.height) * 4, snap.url.length * 2) : 0,
    lightBytes: 1024 + model.paramValues.length * 8 + model.pointsData.length * 64 + model.vectorsData.length * 96,
    gpuBytes: 0,
    source: "plot3d",
  };
}

export function estimatePlot2DWeight(model: Plot2DModel): CacheWeightEstimate {
  const buffers = new Set<ArrayBufferLike>();
  for (const c of model.data) collectViewBuffer(buffers, c.points);
  for (const f of model.fillsData) for (const p of f.polygons) collectViewBuffer(buffers, p.points);
  const vf = model.vectorFieldData;
  return {
    buffers: [...buffers],
    snapshotBytes: 0,
    lightBytes: 768 + model.paramValues.length * 8 + model.pointsData.length * 48 + model.vectorsData.length * 64
      + (model.riemannData?.cells.length ?? 0) * 48 + (vf?.arrows.length ?? 0) * 48 + (vf?.streamlines?.length ?? 0) * 256,
    gpuBytes: 0,
    source: "plot2d",
  };
}

export function estimateSandboxWeight(model: { snapshotUrl?: string | null }): CacheWeightEstimate {
  return { buffers: [], snapshotBytes: typeof model.snapshotUrl === "string" ? model.snapshotUrl.length * 2 : 0, lightBytes: 1024, gpuBytes: 0, source: "sandbox" };
}

export function estimateGenericWeight(model: unknown, source = "template"): CacheWeightEstimate {
  const buffers = new Set<ArrayBufferLike>();
  let lightBytes = 512;
  const visit = (val: unknown, depth: number): void => {
    if (val === null || val === undefined || depth > 2) return;
    if (typeof val === "string") { lightBytes += val.length * 2; return; }
    if (ArrayBuffer.isView(val)) { collectViewBuffer(buffers, val); return; }
    if (val instanceof ArrayBuffer) { if (val.byteLength > 0) buffers.add(val); return; }
    if (Array.isArray(val)) {
      lightBytes += val.length * 8;
      for (let i = 0; i < Math.min(val.length, 64); i += 1) visit(val[i], depth + 1);
    } else if (typeof val === "object") {
      const vals = Object.values(val as Record<string, unknown>);
      lightBytes += vals.length * 24;
      for (let i = 0; i < Math.min(vals.length, 32); i += 1) visit(vals[i], depth + 1);
    }
  };
  visit(model, 0);
  return { buffers: [...buffers], snapshotBytes: 0, lightBytes, gpuBytes: 0, source };
}

export function trimPlot3DGeometry(model: Plot3DModel): boolean {
  if (model.data.length === 0 && model.curvesData.length === 0 && model.pointsData.length === 0 && model.vectorsData.length === 0) return false;
  model.data = [];
  model.curvesData = [];
  model.pointsData = [];
  model.vectorsData = [];
  model.dataResolution = 0;
  model.presentedQuality = "preview";
  model.needsRecompute = true;
  return true;
}

export function trimPlot2DGeometry(model: Plot2DModel): boolean {
  if (model.data.length === 0 && model.fillsData.length === 0 && model.riemannData === null && model.vectorFieldData === null && model.vectorsData.length === 0 && model.pointsData.length === 0) return false;
  model.data = [];
  model.vectorsData = [];
  model.pointsData = [];
  model.fillsData = [];
  model.riemannData = null;
  model.vectorFieldData = null;
  model.presentedQuality = "preview";
  model.needsRecompute = true;
  return true;
}

interface LedgerRecord {
  readonly q: number;
  b: ArrayBufferLike[];
  s: number;
  l: number;
  g: number;
  r: string;
  ts: () => boolean;
  tg: () => boolean;
  ev: () => void;
}

export interface SharedCacheLedgerOptions {
  maxTotalBytes?: number;
  maxEntryBytes?: number;
  diagnostics?: Diagnostics;
}

/**
 * S9.5a & S9.5b: Shared cross-cache byte estimator and tiered eviction coordinator.
 * Deduplicates shared ArrayBuffers via ref-counting and enforces tiered eviction:
 * 1) offscreen snapshots -> 2) recomputable geometry -> 3) lightweight entries (FIFO).
 */
function dedupNonEmpty(buffers: readonly ArrayBufferLike[]): ArrayBufferLike[] {
  if (buffers.length === 0) return [];
  const seen = new Set<ArrayBufferLike>();
  for (const b of buffers) if (b.byteLength > 0) seen.add(b);
  return [...seen];
}

function posFloor(v: number | undefined): number {
  return Math.max(0, Math.floor(v ?? 0));
}

export class SharedCacheLedger {
  private readonly _a = new Map<number, LedgerRecord>();
  private readonly _b = new Map<ArrayBufferLike, { n: number; b: number }>();
  private readonly _c = new Set<string>();
  private readonly _d?: Diagnostics;
  private _e: number;
  private _f: number;
  private seq = 1;
  private _g = 0;
  private _h = 0;
  private _i = 0;
  private _j = 0;
  private _k = 0;
  private _l = 0;
  private _m = 0;
  private _n = 0;

  constructor(options: SharedCacheLedgerOptions = {}) {
    this._e = posFloor(options.maxTotalBytes ?? DEFAULT_SHARED_CACHE_MAX_BYTES);
    this._f = posFloor(options.maxEntryBytes ?? DEFAULT_SINGLE_ENTRY_MAX_BYTES);
    this._d = options.diagnostics;
  }

  get totalEstimatedBytes(): number {
    return this._g + this._h + this._i;
  }

  getSummary(): CacheWeightSummary {
    return {
      totalEstimatedBytes: this.totalEstimatedBytes,
      bufferBytes: this._g,
      snapshotBytes: this._h,
      lightBytes: this._i,
      gpuBytes: this._j,
      peakEstimatedBytes: this._k,
      peakBufferBytes: this._l,
      peakSnapshotBytes: this._m,
      peakGpuBytes: this._n,
      distinctBufferCount: this._b.size,
      sources: [...this._c],
      maxTotalBytes: this._e,
      maxEntryBytes: this._f,
    };
  }

  setBudgets(maxTotalBytes: number, maxEntryBytes?: number): void {
    this._e = posFloor(maxTotalBytes);
    if (maxEntryBytes !== undefined) this._f = posFloor(maxEntryBytes);
    this.enforceBudget();
  }

  register(
    w: CacheWeightEstimate,
    hooks: { trimSnapshot: () => boolean; trimGeometry: () => boolean; evict: () => void },
  ): number {
    const id = this.seq++;
    const rec: LedgerRecord = {
      q: id,
      b: dedupNonEmpty(w.buffers),
      s: posFloor(w.snapshotBytes),
      l: posFloor(w.lightBytes),
      g: posFloor(w.gpuBytes),
      r: w.source,
      ts: hooks.trimSnapshot,
      tg: hooks.trimGeometry,
      ev: hooks.evict,
    };
    this._a.set(id, rec);
    this._c.add(rec.r);
    this._o(rec, 1);
    return id;
  }

  update(id: number, w: CacheWeightEstimate): void {
    const rec = this._a.get(id);
    if (rec === undefined) return;
    this._o(rec, -1);
    rec.b = dedupNonEmpty(w.buffers);
    rec.s = posFloor(w.snapshotBytes);
    rec.l = posFloor(w.lightBytes);
    rec.g = posFloor(w.gpuBytes);
    rec.r = w.source;
    this._c.add(rec.r);
    this._o(rec, 1);
  }

  unregister(id: number): void {
    const rec = this._a.get(id);
    if (rec === undefined) return;
    this._a.delete(id);
    this._o(rec, -1);
  }

  entryWeightBytes(w: CacheWeightEstimate): number {
    let sum = posFloor(w.snapshotBytes) + posFloor(w.lightBytes);
    for (const b of dedupNonEmpty(w.buffers)) sum += b.byteLength;
    return sum;
  }

  exceedsSingleEntryCap(w: CacheWeightEstimate): boolean {
    return this._f > 0 && this.entryWeightBytes(w) > this._f;
  }

  enforceBudget(): void {
    if (this._e <= 0 || this.totalEstimatedBytes <= this._e) return;
    const tiers: Array<(r: LedgerRecord) => void> = [
      (r) => { if (r.s > 0) r.ts(); },
      (r) => { if (r.b.length > 0) r.tg(); },
      (r) => { r.ev(); },
    ];
    for (const fn of tiers) {
      for (const r of [...this._a.values()]) {
        if (this.totalEstimatedBytes <= this._e) return;
        fn(r);
      }
    }
  }

  private _o(rec: LedgerRecord, sign: 1 | -1): void {
    for (const buf of rec.b) {
      const cur = this._b.get(buf);
      if (sign === 1) {
        if (cur === undefined) {
          const b = buf.byteLength;
          this._b.set(buf, { n: 1, b });
          this._g += b;
        } else cur.n += 1;
      } else if (cur !== undefined) {
        cur.n -= 1;
        if (cur.n <= 0) {
          this._b.delete(buf);
          this._g = Math.max(0, this._g - cur.b);
        }
      }
    }
    this._h = Math.max(0, this._h + sign * rec.s);
    this._i = Math.max(0, this._i + sign * rec.l);
    this._j = Math.max(0, this._j + sign * rec.g);
    const tot = this.totalEstimatedBytes;
    if (tot > this._k) this._k = tot;
    if (this._g > this._l) this._l = this._g;
    if (this._h > this._m) this._m = this._h;
    if (this._j > this._n) this._n = this._j;
    const d = this._d;
    if (d !== undefined) {
      d.set("cacheEstimatedBytes", tot);
      d.set("cacheBufferBytes", this._g);
      d.set("cacheSnapshotBytes", this._h);
      d.set("cacheGpuBytes", this._j);
    }
  }
}

export function isDetachedTypedArray(view: ArrayBufferView | undefined): boolean {
  if (view === undefined) return false;
  const buffer = view.buffer as ArrayBuffer & { detached?: boolean };
  if (buffer.detached === true) return true;
  if (view.byteOffset > 0 && buffer.byteLength === 0) return true;
  return false;
}

export function hasDetachedPlot3DBuffers(model: Plot3DModel): boolean {
  for (const surface of model.data) {
    if (
      isDetachedTypedArray(surface.positions)
      || isDetachedTypedArray(surface.valid)
      || isDetachedTypedArray(surface.indices)
      || isDetachedTypedArray(surface.normals)
    ) {
      return true;
    }
    if (surface.nu > 0 && surface.nv > 0 && surface.positions.length < surface.nu * surface.nv * 3) {
      return true;
    }
  }
  for (const curve of model.curvesData) {
    if (isDetachedTypedArray(curve.positions) || isDetachedTypedArray(curve.valid)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true only if the 3D model holds complete, non-detached final-quality geometry
 * matching its latest target parameters.
 */
export function isPlot3DModelComplete(model: Plot3DModel): boolean {
  if (model.needsRecompute === true) return false;
  if (model.presentedQuality !== undefined && model.presentedQuality !== "final") return false;
  if (model.targetRevision !== undefined && model.frameRevision !== undefined && model.frameRevision < model.targetRevision) {
    return false;
  }
  if (model.targetParamValues !== undefined && !sameParamValues(model.paramValues, model.targetParamValues)) {
    return false;
  }
  if (model.dataResolution < model.compiled.spec.resolution) return false;
  if (model.data.length !== model.compiled.surfaces.length) return false;
  if (hasDetachedPlot3DBuffers(model)) return false;
  return true;
}

/**
 * Prepares a 3D model for short-lived caching on unload.
 * Incomplete or detached-buffer models keep only lightweight state (view, target params, toggles)
 * and drop stale geometry and snapshot URLs so recovery recomputes cleanly.
 */
export function preparePlot3DModelForCache(model: Plot3DModel): Plot3DModel {
  if (isPlot3DModelComplete(model)) {
    return model;
  }
  clearLiveSnapshot(model);
  model.data = [];
  model.curvesData = [];
  model.pointsData = [];
  model.vectorsData = [];
  model.dataResolution = 0;
  model.presentedQuality = "preview";
  model.needsRecompute = true;
  return model;
}

/**
 * Returns true only if the 2D model holds complete geometry matching its latest target parameters.
 */
export function isPlot2DModelComplete(model: Plot2DModel): boolean {
  if (model.needsRecompute === true) return false;
  if (model.presentedQuality !== undefined && model.presentedQuality !== "final") return false;
  if (model.targetRevision !== undefined && model.frameRevision !== undefined && model.frameRevision < model.targetRevision) {
    return false;
  }
  if (model.targetParamValues !== undefined && !sameParamValues(model.paramValues, model.targetParamValues)) {
    return false;
  }
  if (model.data.length !== model.compiled.curves.length) return false;
  if (model.compiled.riemann !== null && model.riemannData === null) return false;
  if (model.compiled.vectorField !== null && model.vectorFieldData === null) return false;
  return true;
}

/**
 * Prepares a 2D model for short-lived caching on unload.
 * Incomplete models drop stale curves/fills/riemann/vectorField and keep lightweight viewport & target params.
 */
export function preparePlot2DModelForCache(model: Plot2DModel): Plot2DModel {
  if (isPlot2DModelComplete(model)) {
    return model;
  }
  model.data = [];
  model.vectorsData = [];
  model.pointsData = [];
  model.fillsData = [];
  model.riemannData = null;
  model.vectorFieldData = null;
  model.presentedQuality = "preview";
  model.needsRecompute = true;
  return model;
}

export interface VerifiedSectionAnchor {
  lineStart: number;
  lineEnd: number;
  occurrenceIndex: number;
  totalOccurrences: number;
}

export interface RecoveryIdentity {
  /** Base scope key: `${windowId}::${sourcePath}::${sourceHash}`. */
  scopeKey: string;
  windowId: string;
  sourcePath: string;
  sourceHash: string;
  stableBlockId: string | null;
  section: VerifiedSectionAnchor | null;
  /** True only when a stableBlockId or verified section anchor uniquely identifies the block. */
  reliable: boolean;
}

export interface RecoveryIdentityInput {
  containerEl: {
    ownerDocument?: { defaultView?: unknown } | null;
    getAttribute?: (name: string) => string | null;
  } | null | undefined;
  sourcePath: string;
  source: string;
  sourceHash: string;
  sectionInfo: { text: string; lineStart: number; lineEnd: number } | null | undefined;
  stableBlockId?: string | null;
}

const windowScopeIds = new WeakMap<object, string>();
let nextWindowScopeSeq = 0;

function resolveScopeObject(
  element: { ownerDocument?: { defaultView?: unknown } | null } | null | undefined,
): object | null {
  const win = element?.ownerDocument?.defaultView;
  if (win !== null && win !== undefined && typeof win === "object") return win;
  const doc = element?.ownerDocument;
  if (doc !== null && doc !== undefined && typeof doc === "object") return doc;
  return null;
}

export function resolveWindowScopeId(
  element: { ownerDocument?: { defaultView?: unknown } | null } | null | undefined,
): string {
  const scopeObj = resolveScopeObject(element);
  if (scopeObj === null) return "win-unknown";
  let id = windowScopeIds.get(scopeObj);
  if (id === undefined) {
    nextWindowScopeSeq += 1;
    id = `win-${nextWindowScopeSeq}`;
    windowScopeIds.set(scopeObj, id);
  }
  return id;
}

export function lookupWindowScopeId(win: unknown): string | null {
  if (win === null || win === undefined || typeof win !== "object") return null;
  return windowScopeIds.get(win) ?? null;
}

const FENCE_OPEN_RE = /^([ \t]*)(`{3,}|~{3,})[ \t]*(\S*)/;

interface ParsedFenceBlock {
  lineStart: number;
  lineEnd: number;
  lang: string;
  normalizedBody: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseFencedBlocks(text: string): ParsedFenceBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: ParsedFenceBlock[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = FENCE_OPEN_RE.exec(lines[i] ?? "");
    if (open === null) continue;
    const indent = open[1] ?? "";
    const fence = open[2] ?? "";
    const fenceChar = fence[0];
    if (fenceChar !== "`" && fenceChar !== "~") continue;
    const lang = (open[3] ?? "").toLowerCase();
    const closeRe = new RegExp(`^${escapeRegExp(indent)}${escapeRegExp(fenceChar)}{${fence.length},}[ \\t]*$`);
    let closeLine = -1;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (closeRe.test(lines[j] ?? "")) {
        closeLine = j;
        break;
      }
    }
    if (closeLine === -1) break;
    const bodyLines = lines.slice(i + 1, closeLine).map((line) => (
      indent.length > 0 && line.startsWith(indent) ? line.slice(indent.length) : line
    ));
    blocks.push({
      lineStart: i,
      lineEnd: closeLine,
      lang,
      normalizedBody: normalizeSource(bodyLines.join("\n")),
    });
    i = closeLine;
  }
  return blocks;
}

export function verifyBlockSectionAnchor(
  sectionInfo: { text: string; lineStart: number; lineEnd: number } | null | undefined,
  normalizedSource: string,
): VerifiedSectionAnchor | null {
  if (
    sectionInfo === null
    || sectionInfo === undefined
    || typeof sectionInfo.text !== "string"
    || sectionInfo.text.length === 0
    || !Number.isInteger(sectionInfo.lineStart)
    || !Number.isInteger(sectionInfo.lineEnd)
    || sectionInfo.lineStart < 0
    || sectionInfo.lineEnd <= sectionInfo.lineStart
  ) {
    return null;
  }

  const blocks = parseFencedBlocks(sectionInfo.text);
  const target = blocks.find(
    (block) => block.lineStart === sectionInfo.lineStart && block.lineEnd === sectionInfo.lineEnd,
  );
  if (target === undefined || target.normalizedBody !== normalizedSource) {
    return null;
  }

  const sameContentBlocks = blocks.filter(
    (block) => block.lang === target.lang && block.normalizedBody === normalizedSource,
  );
  const occurrenceIndex = sameContentBlocks.findIndex(
    (block) => block.lineStart === target.lineStart && block.lineEnd === target.lineEnd,
  );
  if (occurrenceIndex < 0) return null;

  return {
    lineStart: target.lineStart,
    lineEnd: target.lineEnd,
    occurrenceIndex,
    totalOccurrences: sameContentBlocks.length,
  };
}

export function resolveRecoveryIdentity(input: RecoveryIdentityInput): RecoveryIdentity {
  const windowId = resolveWindowScopeId(input.containerEl);
  const normalizedSource = normalizeSource(input.source);
  const attrBlockId = input.containerEl?.getAttribute?.("data-fastviz-block-id") ?? null;
  const rawStableId = (input.stableBlockId ?? attrBlockId)?.trim() ?? "";
  const stableBlockId = rawStableId.length > 0 ? rawStableId : null;
  const section = verifyBlockSectionAnchor(input.sectionInfo, normalizedSource);
  const scopeKey = `${windowId}::${input.sourcePath}::${input.sourceHash}`;
  return {
    scopeKey,
    windowId,
    sourcePath: input.sourcePath,
    sourceHash: input.sourceHash,
    stableBlockId,
    section,
    reliable: stableBlockId !== null || section !== null,
  };
}

function identitiesMatch(stored: RecoveryIdentity | undefined, query: RecoveryIdentity): boolean {
  if (stored === undefined || !stored.reliable || !query.reliable) return false;
  if (
    stored.windowId !== query.windowId
    || stored.sourcePath !== query.sourcePath
    || stored.sourceHash !== query.sourceHash
  ) {
    return false;
  }
  if (query.stableBlockId !== null || stored.stableBlockId !== null) {
    return stored.stableBlockId !== null && stored.stableBlockId === query.stableBlockId;
  }
  if (stored.section === null || query.section === null) return false;
  return stored.section.totalOccurrences === query.section.totalOccurrences
    && stored.section.occurrenceIndex === query.section.occurrenceIndex;
}

interface CacheEntry<M> {
  a: number;
  b: string;
  c: M;
  d: RecoveryIdentity | undefined;
  e: number | null;
  f: boolean;
  g: number | null;
}

export interface InstanceCacheOptions<M> {
  ttlMs?: number;
  maxEntries?: number;
  onEvict: (model: M) => void;
  setTimeout?: typeof window.setTimeout;
  clearTimeout?: typeof window.clearTimeout;
  diagnostics?: Diagnostics;
  onSizeChange?: (size: number) => void;
  ledger?: SharedCacheLedger;
  estimateWeight?: (model: M) => CacheWeightEstimate;
  trimSnapshot?: (model: M) => boolean;
  trimGeometry?: (model: M) => boolean;
}

const DEFAULT_TTL_MS = 10_000;
const DEFAULT_MAX_ENTRIES = 50;

function assertTtl(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("InstanceCache ttlMs must be a non-negative safe integer.");
  }
}

function assertMaxEntries(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError("InstanceCache maxEntries must be a positive safe integer.");
  }
}

/**
 * A short-lived FIFO model cache. Repeated keys keep a FIFO queue so identical
 * code blocks in one note restore their own instances in render order.
 */
export class InstanceCache<M> {
  private readonly _a = new Map<number, CacheEntry<M>>();
  private readonly _b = new Map<string, CacheEntry<M>[]>();
  private readonly _c: typeof window.setTimeout;
  private readonly _d: typeof window.clearTimeout;
  private readonly _e: (model: M) => void;
  private readonly _f: Diagnostics | undefined;
  private readonly _g: ((size: number) => void) | undefined;
  private readonly _h: SharedCacheLedger;
  private readonly _i: (model: M) => CacheWeightEstimate;
  private readonly _j?: (model: M) => boolean;
  private readonly _k?: (model: M) => boolean;
  private _l: number;
  private _m: number;
  private _n = 1;
  private _o = false;

  constructor(options: InstanceCacheOptions<M>) {
    this._l = options.ttlMs ?? DEFAULT_TTL_MS;
    this._m = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    assertTtl(this._l);
    assertMaxEntries(this._m);
    this._e = options.onEvict;
    this._c = options.setTimeout ?? window.setTimeout.bind(window);
    this._d = options.clearTimeout ?? window.clearTimeout.bind(window);
    this._f = options.diagnostics;
    this._g = options.onSizeChange;
    this._h = options.ledger ?? new SharedCacheLedger({ diagnostics: options.diagnostics });
    this._i = options.estimateWeight ?? ((model: M) => estimateGenericWeight(model));
    this._j = options.trimSnapshot;
    this._k = options.trimGeometry;
    this._v();
  }

  get size(): number {
    return this._a.size;
  }

  getWeightSummary(): CacheWeightSummary {
    return this._h.getSummary();
  }

  put(key: string, model: M, identity?: RecoveryIdentity): void {
    if (this._o || this._l === 0) {
      this._u(model);
      return;
    }
    if (identity !== undefined && !identity.reliable) {
      this._u(model);
      return;
    }

    if (identity !== undefined) {
      const existingQueue = this._b.get(key);
      if (existingQueue !== undefined) {
        for (const dup of existingQueue.filter((item) => identitiesMatch(item.d, identity))) {
          this._s(dup, true);
        }
      }
    }

    let weight = this._i(model);
    if (this._h.exceedsSingleEntryCap(weight)) {
      if (this._j?.(model) === true) weight = this._i(model);
      if (this._h.exceedsSingleEntryCap(weight) && this._k?.(model) === true) weight = this._i(model);
    }

    const entry: CacheEntry<M> = {
      a: this._n++,
      b: key,
      c: model,
      d: identity,
      e: null,
      f: false,
      g: null,
    };
    this._a.set(entry.a, entry);
    const queue = this._b.get(key) ?? [];
    queue.push(entry);
    this._b.set(key, queue);
    const trim = (fn?: (m: M) => boolean): boolean => {
      if (this._a.get(entry.a) !== entry || fn === undefined) return false;
      const ok = fn(entry.c);
      if (ok && entry.g !== null) this._h.update(entry.g, this._i(entry.c));
      return ok;
    };
    entry.g = this._h.register(weight, {
      trimSnapshot: () => trim(this._j),
      trimGeometry: () => trim(this._k),
      evict: () => this._s(entry, true),
    });
    try {
      this._p(entry);
    } catch (error) {
      this._r(entry, false);
      this._v();
      this._t(entry);
      throw error;
    }

    while (this.size > this._m) {
      const oldest = this._a.values().next().value;
      if (oldest === undefined) break;
      this._s(oldest, true);
    }
    this._h.enforceBudget();
    this._v();
  }

  take(key: string, identity?: RecoveryIdentity): M | null {
    if (this._o) return null;
    const queue = this._b.get(key);
    if (queue === undefined || queue.length === 0) return null;

    if (identity === undefined) {
      const entry = queue[0];
      if (entry === undefined) return null;
      this._r(entry, true);
      this._v();
      return entry.c;
    }

    if (!identity.reliable) return null;
    const matches = queue.filter((item) => identitiesMatch(item.d, identity));
    if (matches.length !== 1) return null;
    const entry = matches[0];
    if (entry === undefined) return null;
    this._r(entry, true);
    this._v();
    return entry.c;
  }

  evictByWindow(windowId: string): void {
    if (this._o) return;
    for (const entry of [...this._a.values()].filter((e) => e.d?.windowId === windowId)) {
      this._s(entry, true);
    }
  }

  setTtlMs(ttlMs: number): void {
    assertTtl(ttlMs);
    this._l = ttlMs;
    if (this._o) return;

    for (const entry of [...this._a.values()]) {
      if (ttlMs === 0) {
        this._s(entry, true);
      } else {
        this._q(entry);
        this._p(entry);
      }
    }
    this._v();
  }

  clear(): void {
    const entries = [...this._a.values()];
    for (const entry of entries) this._r(entry, true);
    this._b.clear();
    this._v();
    for (const entry of entries) this._t(entry);
  }

  dispose(): void {
    if (this._o) return;
    this._o = true;
    this.clear();
  }

  private _p(entry: CacheEntry<M>): void {
    entry.e = this._c(() => {
      if (this._a.get(entry.a) !== entry) return;
      if (entry.e !== null) {
        entry.e = null;
        this._f?.dec("timers");
      }
      this._r(entry, false);
      this._v();
      this._t(entry);
    }, this._l);
    this._f?.inc("timers");
  }

  private _q(entry: CacheEntry<M>): void {
    if (entry.e === null) return;
    const timer = entry.e;
    entry.e = null;
    try {
      this._d(timer);
    } finally {
      this._f?.dec("timers");
    }
  }

  private _r(entry: CacheEntry<M>, cancelTimer: boolean): void {
    if (this._a.get(entry.a) !== entry) return;
    this._a.delete(entry.a);
    if (entry.g !== null) {
      const seq = entry.g;
      entry.g = null;
      this._h.unregister(seq);
    }
    if (cancelTimer) this._q(entry);

    const queue = this._b.get(entry.b);
    if (queue !== undefined) {
      const index = queue.indexOf(entry);
      if (index >= 0) queue.splice(index, 1);
      if (queue.length === 0) this._b.delete(entry.b);
    }
  }

  private _s(entry: CacheEntry<M>, cancelTimer: boolean): void {
    if (this._a.get(entry.a) !== entry) return;
    this._r(entry, cancelTimer);
    this._v();
    this._t(entry);
  }

  private _t(entry: CacheEntry<M>): void {
    if (entry.f) return;
    entry.f = true;
    this._u(entry.c);
  }

  private _u(model: M): void {
    try {
      this._e(model);
    } catch (error) {
      console.error("[FastViz] instance cache eviction cleanup failed", error);
    }
  }

  private _v(): void {
    if (this._g !== undefined) this._g(this.size);
    else this._f?.set("cachedModels", this.size);
  }
}

