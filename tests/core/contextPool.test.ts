import { describe, expect, it, vi } from "vitest";
import { ContextPool, type LeaseHolder } from "../../src/core/runtime/contextPool";
import { Diagnostics } from "../../src/core/runtime/diagnostics";

function holder(id: string, onRevoke: () => void = () => undefined): LeaseHolder {
  return { id, onRevoke };
}

describe("ContextPool", () => {
  it("grants auto leases until full and leaves automatic requests unqueued", () => {
    const pool = new ContextPool("webgl", 2);
    expect(pool.request(holder("A"), "auto")).not.toBeNull();
    expect(pool.request(holder("B"), "auto")).not.toBeNull();
    expect(pool.request(holder("C"), "auto")).toBeNull();
    expect(pool.liveCount).toBe(2);
  });

  it("revokes the least recently touched lease for a user request", () => {
    let time = 0;
    const pool = new ContextPool("webgl", 2, () => time++);
    const revokedA = vi.fn();
    const revokedB = vi.fn();
    const leaseA = pool.request(holder("A", revokedA), "auto");
    pool.request(holder("B", revokedB), "auto");
    if (leaseA === null) throw new Error("Expected lease A");
    pool.touch(leaseA);

    const leaseC = pool.request(holder("C"), "user");
    expect(leaseC?.holderId).toBe("C");
    expect(revokedA).not.toHaveBeenCalled();
    expect(revokedB).toHaveBeenCalledOnce();
    expect(pool.liveCount).toBe(2);
  });

  it("force-removes a lease when the holder does not release it", () => {
    const pool = new ContextPool("webgl", 2);
    pool.request(holder("A"), "auto");
    pool.request(holder("B"), "auto");
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const leaseC = pool.request(holder("C"), "user");
    expect(leaseC?.holderId).toBe("C");
    expect(pool.liveCount).toBe(2);
    expect(warning).toHaveBeenCalledOnce();
    warning.mockRestore();
  });

  it("releases idempotently and ignores stale or foreign leases", () => {
    const pool = new ContextPool("webgl", 1);
    const lease = pool.request(holder("A"), "auto");
    if (lease === null) throw new Error("Expected lease");
    pool.release(lease);
    pool.release(lease);
    pool.release({ holderId: "A", poolName: "another-pool" });
    expect(pool.liveCount).toBe(0);
  });

  it("shrinks by revoking the least recently used lease", () => {
    let time = 0;
    const pool = new ContextPool("webgl", 3, () => time++);
    const revoked = [vi.fn(), vi.fn(), vi.fn()];
    pool.request(holder("A", revoked[0]), "auto");
    pool.request(holder("B", revoked[1]), "auto");
    const leaseC = pool.request(holder("C", revoked[2]), "auto");
    if (leaseC === null) throw new Error("Expected lease C");
    pool.touch(leaseC);

    pool.setMax(1);
    expect(revoked[0]).toHaveBeenCalledOnce();
    expect(revoked[1]).toHaveBeenCalledOnce();
    expect(revoked[2]).not.toHaveBeenCalled();
    expect(pool.liveCount).toBe(1);
  });

  it("returns the existing holder lease and disposes all leases", () => {
    const pool = new ContextPool("webgl", 2);
    const owner = holder("A");
    const first = pool.request(owner, "auto");
    const again = pool.request(owner, "user");
    expect(again).toBe(first);
    pool.dispose();
    pool.dispose();
    expect(pool.liveCount).toBe(0);
    expect(pool.request(holder("B"), "user")).toBeNull();
  });

  it("S9.1a: tracks activeLeases peak, leaseHits, leaseRevocations, and zero underflows on repeated release/dispose", () => {
    let time = 0;
    const diag = new Diagnostics({ devMode: true });
    const pool = new ContextPool("webgl", 2, () => time++, diag);
    const leaseA = pool.request(holder("A"), "auto")!;
    const leaseB = pool.request(holder("B"), "auto")!;
    expect(pool.request(holder("A"), "auto")).toBe(leaseA);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const leaseC = pool.request(holder("C"), "user")!;
    expect(diag.peaksSnapshot().activeLeases).toBe(2);
    expect(diag.snapshot().leaseHits).toBe(1);
    expect(diag.snapshot().leaseRevocations).toBe(1);
    pool.release(leaseA);
    pool.release(leaseA);
    pool.release(leaseB);
    pool.release(leaseC);
    pool.dispose();
    expect(diag.snapshot().activeLeases).toBe(0);
    expect(diag.getUnderflows()).toHaveLength(0);
    warning.mockRestore();
  });
});
