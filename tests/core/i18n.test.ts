import { afterEach, describe, expect, it } from "vitest";
import { getActiveLocale, getUiStrings, setActiveLocale } from "../../src/core/i18n";
import { PLOT3D_FINISHES, PLOT_STYLES } from "../../src/core/types";

describe("bilingual UI i18n facade", () => {
  afterEach(() => {
    setActiveLocale("zh");
  });

  it("defaults to zh so existing tests and zh users get Chinese strings", () => {
    expect(getActiveLocale()).toBe("zh");
    const zh = getUiStrings();
    expect(zh.locale).toBe("zh");
    expect(zh.toolbar.appearance).toBe("外观");
    expect(zh.toolbar.copy).toBe("复制");
    expect(zh.toolbar.exportPng).toBe("导出");
    expect(zh.toolbar.paletteAria(zh.styles.ocean)).toBe("配色：蔚蓝深海");
    expect(zh.toolbar.finishAria(zh.finishes.glass)).toBe("3D 质感：液态玻璃");
    expect(zh.notices.saveConflict).toBe("代码块已被修改，未保存，请重试");
  });

  it("switches cleanly between zh and en locales with complete dictionaries", () => {
    setActiveLocale("en");
    expect(getActiveLocale()).toBe("en");
    const en = getUiStrings();
    expect(en.locale).toBe("en");
    expect(en.toolbar.appearance).toBe("Style");
    expect(en.toolbar.copy).toBe("Copy");
    expect(en.toolbar.exportPng).toBe("Export");
    expect(en.toolbar.reset).toBe("Reset");
    expect(en.toolbar.save).toBe("Save");
    expect(en.stepPlayer.play).toContain("Play");
    expect(en.stepPlayer.pause).toContain("Pause");
    expect(en.errorCard.categories.expr).toBe("Expression error");
    expect(en.errorCard.location(3, 12)).toBe("Location: line 3, col 12");

    for (const locale of ["zh", "en"] as const) {
      const s = getUiStrings(locale);
      for (const style of PLOT_STYLES) {
        expect(s.styles[style].length).toBeGreaterThan(0);
        expect(s.styleShortLabels[style].length).toBeGreaterThan(0);
      }
      for (const finish of PLOT3D_FINISHES) {
        expect(s.finishes[finish].length).toBeGreaterThan(0);
        expect(s.finishDescriptions[finish].length).toBeGreaterThan(0);
      }
      expect(s.stepPlayer.stepCounter(2, 5, "Visit").length).toBeGreaterThan(0);
      expect(s.notices.pngExported("a.png")).toContain("a.png");
      expect(s.notices.pngCopyFailed("err")).toContain("err");
      expect(s.toolbar.more.length).toBeGreaterThan(0);
      expect(s.toolbar.moreAria(s.chartNames.plot).length).toBeGreaterThan(0);
      expect(s.toolbar.moreMenuAria(s.chartNames.plot).length).toBeGreaterThan(0);
      expect(s.toolbar.help.length).toBeGreaterThan(0);
      expect(s.toolbar.helpAria(s.chartNames.plot).length).toBeGreaterThan(0);
      expect(s.savePreview.title.length).toBeGreaterThan(0);
      expect(s.savePreview.confirmBtn.length).toBeGreaterThan(0);
      expect(s.savePreview.cancelBtn.length).toBeGreaterThan(0);
      expect(s.savePreview.copyBtn.length).toBeGreaterThan(0);
      expect(s.savePreview.copyFailedNotice.length).toBeGreaterThan(0);
      expect(s.savePreview.noPreviewNotice.length).toBeGreaterThan(0);
      expect(s.savePreview.semanticInvalidNotice.length).toBeGreaterThan(0);
      // S4.1d: implicit sampling strings exist, guide range/resolution tuning, and never claim "no solution"
      const imp = s.implicitSampling;
      for (const text of [
        imp.partial2d(3),
        imp.partial3d(3),
        imp.budgetExhausted2d,
        imp.budgetExhausted3d,
        imp.unresolved2d,
        imp.unresolved3d,
        imp.empty2d,
        imp.empty3d,
      ]) {
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toMatch(/无解|no solution/i);
      }
    }
  });
});
