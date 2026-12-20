import { describe, expect, it } from "vitest";

interface CdpModuleLike {
  formatScreenshotName(opts: {
    scene: string;
    theme: string;
    width: number;
    dpr: number;
    backend: string;
    state: string;
  }): string;
}

interface ReviewCliLike {
  REVIEW_SCENES_META: Array<{ id: string; backend: string; description: string }>;
  formatHelpText(): string;
  parseArgs(argv: string[]): {
    list: boolean;
    help: boolean;
    scene: string;
    theme: string;
    windowWidth: number;
    cardWidth: number;
    dpr: number;
    state: string;
  };
}

describe("S0.2a review browser harness CLI & naming", () => {
  it("formats deterministic screenshot filenames as scene-theme-width-dpr-backend-state.png", async () => {
    const cdpPath = "../../scripts/review/cdp.mjs";
    const cdp = (await import(cdpPath)) as CdpModuleLike;
    expect(cdp.formatScreenshotName({
      scene: "plot2d-9curves-fresh",
      theme: "light",
      width: 395,
      dpr: 1,
      backend: "svg",
      state: "initial",
    })).toBe("plot2d-9curves-fresh-light-w395-dpr1-svg-initial.png");
  });

  it("exposes --list scenes, --help text, and independent window vs card width options", async () => {
    const cliPath = "../../scripts/review-fastviz.mjs";
    const cli = (await import(cliPath)) as ReviewCliLike;

    const help = cli.formatHelpText();
    expect(help).toContain("--list");
    expect(help).toContain("--window-width");
    expect(help).toContain("--card-width");
    expect(help).toContain("--theme");
    expect(help).toContain("--dpr");
    expect(help).toContain("--state");

    const ids = cli.REVIEW_SCENES_META.map((s) => s.id);
    for (const style of ["fresh", "ocean", "sunset", "academic", "monochrome"]) {
      expect(ids).toContain(`plot2d-9curves-${style}`);
    }

    // Wide window with 395px single card
    const wideCard = cli.parseArgs(["--scene", "plot2d-9curves-fresh", "--window-width", "1050", "--card-width", "395"]);
    expect(wideCard.windowWidth).toBe(1050);
    expect(wideCard.cardWidth).toBe(395);

    // Narrow 360px window
    const narrowWin = cli.parseArgs(["--scene", "plot2d-9curves-fresh", "--window-width", "360"]);
    expect(narrowWin.windowWidth).toBe(360);
    expect(narrowWin.cardWidth).toBe(342);
  });
});
