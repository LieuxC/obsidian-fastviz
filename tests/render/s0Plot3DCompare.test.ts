import { describe, expect, it } from "vitest";

interface Plot3DCliLike {
  FINISH_ORDER: string[];
  formatPlot3DHelp(): string;
  parsePlot3DArgs(argv: string[]): {
    mode: string;
    finish: string;
    theme: string;
    width: number;
    height: number;
    cardWidth: number;
    dpr: number;
    disableWebGL: boolean;
  };
}

describe("S0.2b 3D dual-backend comparison CLI & finish ordering", () => {
  it("preserves the exact 6-finish order and 448x270 DPR 1 baseline defaults", async () => {
    const cliPath = "../../scripts/review-plot3d.mjs";
    const cli = (await import(cliPath)) as Plot3DCliLike;

    expect(cli.FINISH_ORDER).toEqual(["standard", "glass", "jelly", "clay", "editorial", "holo"]);
    const defaults = cli.parsePlot3DArgs([]);
    expect(defaults.mode).toBe("matrix");
    expect(defaults.theme).toBe("both");
    expect(defaults.width).toBe(448);
    expect(defaults.height).toBe(270);
    expect(defaults.dpr).toBe(1);
    expect(defaults.disableWebGL).toBe(false);

    const disabled = cli.parsePlot3DArgs(["--mode", "single", "--finish", "glass", "--disable-webgl"]);
    expect(disabled.mode).toBe("single");
    expect(disabled.finish).toBe("glass");
    expect(disabled.disableWebGL).toBe(true);

    const fullCard = cli.parsePlot3DArgs(["--mode", "full-card", "--finish", "editorial", "--theme", "dark"]);
    expect(fullCard.mode).toBe("full-card");
    expect(fullCard.finish).toBe("editorial");
    expect(fullCard.theme).toBe("dark");
  });
});
