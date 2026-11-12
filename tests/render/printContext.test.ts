import { describe, expect, it, vi } from "vitest";
import { isPrintContext } from "../../src/render/ui/printContext";

describe("isPrintContext", () => {
  it("detects an ancestor print container", () => {
    const element = { closest: vi.fn(() => ({})) } as unknown as HTMLElement;

    expect(isPrintContext(element)).toBe(true);
    expect(element.closest).toHaveBeenCalledWith(".print");
  });

  it("returns false outside print export", () => {
    const element = { closest: vi.fn(() => null) } as unknown as HTMLElement;

    expect(isPrintContext(element)).toBe(false);
  });
});
