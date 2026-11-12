import { FastVizError } from "../errors";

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
  private readonly leases = new Map<string, LeaseRecord>();
  private max: number;
  private isDisposed = false;

  constructor(
    public readonly name: string,
    max: number,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.max = normalizeMax(max);
  }

  get liveCount(): number {
    return this.leases.size;
  }

  request(holder: LeaseHolder, priority: LeasePriority): Lease | null {
    if (this.isDisposed) return null;
    if (priority !== "auto" && priority !== "user") {
      throw new FastVizError("CONFIG_INVALID", "租约优先级无效。");
    }

    const existing = this.leases.get(holder.id);
    if (existing !== undefined) {
      this.touch(existing.lease);
      return existing.lease;
    }

    if (priority === "auto" && this.liveCount >= this.max) return null;
    while (this.liveCount >= this.max) {
      const victim = this.leastRecentlyTouched(holder.id);
      if (victim === undefined) return null;
      this.revoke(victim);
    }

    const lease: Lease = Object.freeze({ holderId: holder.id, poolName: this.name });
    this.leases.set(holder.id, { holder, lease, lastTouched: this.readNow() });
    return lease;
  }

  touch(lease: Lease): void {
    const record = this.getRecord(lease);
    if (record === undefined) return;
    record.lastTouched = this.readNow();
  }

  release(lease: Lease): void {
    const record = this.getRecord(lease);
    if (record === undefined) return;
    this.leases.delete(lease.holderId);
  }

  setMax(value: number): void {
    if (this.isDisposed) return;
    this.max = normalizeMax(value);
    while (this.liveCount > this.max) {
      const victim = this.leastRecentlyTouched();
      if (victim === undefined) break;
      this.revoke(victim);
    }
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    while (this.liveCount > 0) {
      const victim = this.leastRecentlyTouched();
      if (victim === undefined) break;
      this.revoke(victim);
    }
  }

  private getRecord(lease: Lease): LeaseRecord | undefined {
    if (lease.poolName !== this.name) return undefined;
    const record = this.leases.get(lease.holderId);
    return record?.lease === lease ? record : undefined;
  }

  private leastRecentlyTouched(exceptHolderId?: string): LeaseRecord | undefined {
    let oldest: LeaseRecord | undefined;
    for (const record of this.leases.values()) {
      if (record.holder.id === exceptHolderId) continue;
      if (oldest === undefined || record.lastTouched < oldest.lastTouched) oldest = record;
    }
    return oldest;
  }

  private revoke(record: LeaseRecord): void {
    try {
      record.holder.onRevoke();
    } catch (error) {
      console.error("[FastViz] lease holder revoke failed", error);
    }
    if (this.leases.get(record.holder.id)?.lease !== record.lease) return;
    this.leases.delete(record.holder.id);
    console.warn("[FastViz] lease holder did not release its lease; pool removed it", record.holder.id, this.name);
  }

  private readNow(): number {
    const value = this.now();
    if (!Number.isFinite(value)) throw new FastVizError("CONFIG_INVALID", "上下文池时钟必须返回有限数值。");
    return value;
  }
}
