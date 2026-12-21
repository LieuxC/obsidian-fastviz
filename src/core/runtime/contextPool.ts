import { FastVizError } from "../errors";
import type { Diagnostics } from "./diagnostics";

export type LeasePriority = "auto" | "user";

export interface LeaseHolder {
  readonly id: string;
  onRevoke(): void;
}

export interface Lease {
  readonly holderId: string;
  readonly poolName: string;
}

interface LeaseRecord {
  holder: LeaseHolder;
  lease: Lease;
  lastTouched: number;
}

function normalizeMax(value: number): number {
  if (!Number.isFinite(value)) throw new FastVizError("CONFIG_INVALID", "上下文池上限必须是有限数值。");
  return Math.max(1, Math.floor(value));
}

export class ContextPool {
  private readonly _a = new Map<string, LeaseRecord>();
  private max: number;
  private _b = false;

  constructor(
    public readonly name: string,
    max: number,
    private readonly now: () => number = () => performance.now(),
    private readonly diagnostics?: Diagnostics,
  ) {
    this.max = normalizeMax(max);
  }

  get liveCount(): number {
    return this._a.size;
  }

  request(holder: LeaseHolder, priority: LeasePriority): Lease | null {
    if (this._b) return null;
    if (priority !== "auto" && priority !== "user") {
      throw new FastVizError("CONFIG_INVALID", "租约优先级无效。");
    }

    const existing = this._a.get(holder.id);
    if (existing !== undefined) {
      this.touch(existing.lease);
      this.diagnostics?.inc("leaseHits");
      return existing.lease;
    }

    if (priority === "auto" && this.liveCount >= this.max) return null;
    while (this.liveCount >= this.max) {
      const victim = this._d(holder.id);
      if (victim === undefined) return null;
      this._e(victim);
    }

    const lease: Lease = Object.freeze({ holderId: holder.id, poolName: this.name });
    this._a.set(holder.id, { holder, lease, lastTouched: this._f() });
    this.diagnostics?.inc("activeLeases");
    return lease;
  }

  touch(lease: Lease): void {
    const record = this._c(lease);
    if (record === undefined) return;
    record.lastTouched = this._f();
  }

  release(lease: Lease): void {
    const record = this._c(lease);
    if (record === undefined) return;
    this._a.delete(lease.holderId);
    this.diagnostics?.dec("activeLeases");
  }

  setMax(value: number): void {
    if (this._b) return;
    this.max = normalizeMax(value);
    while (this.liveCount > this.max) {
      const victim = this._d();
      if (victim === undefined) break;
      this._e(victim);
    }
  }

  dispose(): void {
    if (this._b) return;
    this._b = true;
    while (this.liveCount > 0) {
      const victim = this._d();
      if (victim === undefined) break;
      this._e(victim);
    }
  }

  private _c(lease: Lease): LeaseRecord | undefined {
    if (lease.poolName !== this.name) return undefined;
    const record = this._a.get(lease.holderId);
    return record?.lease === lease ? record : undefined;
  }

  private _d(exceptHolderId?: string): LeaseRecord | undefined {
    let oldest: LeaseRecord | undefined;
    for (const record of this._a.values()) {
      if (record.holder.id === exceptHolderId) continue;
      if (oldest === undefined || record.lastTouched < oldest.lastTouched) oldest = record;
    }
    return oldest;
  }

  private _e(record: LeaseRecord): void {
    this.diagnostics?.inc("leaseRevocations");
    try {
      record.holder.onRevoke();
    } catch (error) {
      console.error("[FastViz] lease holder revoke failed", error);
    }
    if (this._a.get(record.holder.id)?.lease !== record.lease) return;
    this._a.delete(record.holder.id);
    this.diagnostics?.dec("activeLeases");
    console.warn("[FastViz] lease holder did not release its lease; pool removed it", record.holder.id, this.name);
  }

  private _f(): number {
    const value = this.now();
    if (!Number.isFinite(value)) throw new FastVizError("CONFIG_INVALID", "上下文池时钟必须返回有限数值。");
    return value;
  }
}
