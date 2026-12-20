/**
 * Pure automated geometry checker for S0.3b.
 *
 * Evaluates ONLY forbidden overlap pairs and minimum screen-scaled text legibility.
 * Intentional primitive intersections (e.g. curves crossing each other or gridlines)
 * are explicitly allowed and never flagged.
 */

export function rectIntersection(a, b) {
  if (!a || !b) return null;
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export function rectArea(r) {
  if (!r || r.width <= 0 || r.height <= 0) return 0;
  return r.width * r.height;
}

/**
 * Evaluate forbidden geometry defects on a DOM metrics snapshot from harnessEntry.ts.
 */
export function evaluateGeometryChecks(metrics, options = {}) {
  const minReadableFontPx = options.minReadableFontPx ?? 8;
  const targetFontPx = options.targetFontPx ?? 12;
  const maxLegendCurveOverlapRatio = options.maxLegendCurveOverlapRatio ?? 0.05;

  const findings = [];

  // 1. Horizontal page overflow
  const overflowPx = metrics.horizontalOverflowPx ?? 0;
  findings.push({
    checkId: "horizontal-overflow",
    status: overflowPx > 0 ? "fail" : "pass",
    measured: overflowPx,
    threshold: 0,
    detail: overflowPx > 0
      ? `Page overflows horizontally by ${overflowPx}px`
      : "No horizontal overflow",
  });

  // 2. Legend occluding plotted curve area (forbidden pair: .fastviz-legend vs curve union box)
  if (metrics.legendRect && (metrics.curveCount ?? 0) > 0 && Array.isArray(metrics.curves) && metrics.curves.length > 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of metrics.curves) {
      if (!c.rect || c.rect.width <= 0 || c.rect.height <= 0) continue;
      minX = Math.min(minX, c.rect.x);
      minY = Math.min(minY, c.rect.y);
      maxX = Math.max(maxX, c.rect.x + c.rect.width);
      maxY = Math.max(maxY, c.rect.y + c.rect.height);
    }
    const curvesBox = Number.isFinite(minX)
      ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
      : metrics.stageRect;
    const inter = rectIntersection(metrics.legendRect, curvesBox);
    const curvesArea = rectArea(curvesBox);
    const coverageRatio = curvesArea > 0 ? Number((rectArea(inter) / curvesArea).toFixed(4)) : 0;
    findings.push({
      checkId: "legend-occludes-plot-area",
      status: coverageRatio > maxLegendCurveOverlapRatio ? "fail" : "pass",
      measured: coverageRatio,
      threshold: maxLegendCurveOverlapRatio,
      detail: coverageRatio > maxLegendCurveOverlapRatio
        ? `Legend (${metrics.legendRect.width}×${metrics.legendRect.height}px) overlaps ${(coverageRatio * 100).toFixed(1)}% of plotted curve bounds`
        : `Legend overlap ${(coverageRatio * 100).toFixed(1)}% within threshold`,
    });
  } else {
    findings.push({
      checkId: "legend-occludes-plot-area",
      status: "pass",
      measured: 0,
      threshold: maxLegendCurveOverlapRatio,
      detail: "No floating in-plot legend overlapping curves",
    });
  }

  // 3. Initial hint occluding SVG axis ticks / text labels (forbidden pair: visible .fastviz-hint vs svg text)
  const svgTexts = Array.isArray(metrics.svgTexts) ? metrics.svgTexts : [];
  if (metrics.hint?.visible && metrics.hint.rect) {
    const overlappingTexts = svgTexts.filter((t) => rectIntersection(metrics.hint.rect, t.rect) !== null);
    findings.push({
      checkId: "hint-occludes-axis-ticks",
      status: overlappingTexts.length > 0 ? "fail" : "pass",
      measured: overlappingTexts.length,
      threshold: 0,
      detail: overlappingTexts.length > 0
        ? `Visible hint overlaps ${overlappingTexts.length} SVG text label(s): ${overlappingTexts.slice(0, 5).map((t) => JSON.stringify(t.text)).join(", ")}`
        : "Visible hint does not overlap SVG labels",
    });
  } else {
    findings.push({
      checkId: "hint-occludes-axis-ticks",
      status: "pass",
      measured: 0,
      threshold: 0,
      detail: "Hint hidden or not present",
    });
  }

  // 4. SVG screen-scaled font shrinkage (e.g. 32-bit bitfield shrinking bit numbers to ~4.3px at 342px width)
  const effectiveFonts = svgTexts
    .map((t) => ({ text: t.text, px: Number(t.effectiveFontPx ?? t.fontSizePx ?? 0) }))
    .filter((x) => x.px > 0);
  if (effectiveFonts.length > 0) {
    effectiveFonts.sort((a, b) => a.px - b.px);
    const smallest = effectiveFonts[0];
    const belowMin = effectiveFonts.filter((x) => x.px < minReadableFontPx).length;
    const belowTarget = effectiveFonts.filter((x) => x.px < targetFontPx).length;
    const status = belowMin > 0 ? "fail" : (belowTarget > 0 ? "warn" : "pass");
    findings.push({
      checkId: "svg-text-below-min-px",
      status,
      measured: smallest.px,
      threshold: minReadableFontPx,
      detail: status === "fail"
        ? `${belowMin} SVG label(s) render below ${minReadableFontPx}px (smallest: ${smallest.px}px for ${JSON.stringify(smallest.text)})`
        : status === "warn"
          ? `${belowTarget} SVG label(s) render between ${minReadableFontPx}px and ${targetFontPx}px (smallest: ${smallest.px}px)`
          : `All SVG labels >= ${targetFontPx}px (smallest: ${smallest.px}px)`,
    });
  } else {
    findings.push({
      checkId: "svg-text-below-min-px",
      status: "pass",
      measured: null,
      threshold: minReadableFontPx,
      detail: "No SVG text elements to measure",
    });
  }

  // 5. Toolbar multi-row wrapping (e.g. Save button orphaned onto extra row at 395px)
  const toolbarRows = metrics.toolbarRowCount ?? 1;
  findings.push({
    checkId: "toolbar-wraps-rows",
    status: toolbarRows > 1 ? "warn" : "pass",
    measured: toolbarRows,
    threshold: 1,
    detail: toolbarRows > 1
      ? `Toolbar wraps across ${toolbarRows} rows`
      : "Toolbar stays on a single row",
  });

  // 6. Zoom controls occluding SVG text / verdict badges
  const zoomControls = Array.isArray(metrics.zoomControls) ? metrics.zoomControls : [];
  if (zoomControls.length > 0) {
    const occluded = [];
    for (const zc of zoomControls) {
      for (const t of svgTexts) {
        if (rectIntersection(zc.rect, t.rect) !== null) {
          occluded.push(t.text);
        }
      }
    }
    findings.push({
      checkId: "controls-occlude-svg-text",
      status: occluded.length > 0 ? "fail" : "pass",
      measured: occluded.length,
      threshold: 0,
      detail: occluded.length > 0
        ? `Zoom controls overlap ${occluded.length} SVG text label(s): ${occluded.slice(0, 5).join(", ")}`
        : "Zoom controls clear of SVG text",
    });
  } else {
    findings.push({
      checkId: "controls-occlude-svg-text",
      status: "pass",
      measured: 0,
      threshold: 0,
      detail: "No overlay zoom controls",
    });
  }

  const failCount = findings.filter((f) => f.status === "fail").length;
  const warnCount = findings.filter((f) => f.status === "warn").length;
  return {
    passed: failCount === 0,
    failCount,
    warnCount,
    findings,
  };
}

export function buildManualReviewChecklist(report) {
  const lines = [
    "# FastViz S0.3b Manual Visual & Geometry Review Checklist",
    "",
    `- Generated at: ${report.generatedAt}`,
    `- Environment: Headless Chrome (${report.environment.chromePath}), ${report.environment.platform}, Node ${report.environment.nodeVersion}`,
    `- Repeatability check (2 rounds): ${report.repeatability.identical ? "PASS (identical geometry across both rounds)" : "FAIL (drift detected)"}`,
    `- Console / Page errors across all runs: ${report.totalConsoleErrors} console, ${report.totalPageErrors} page`,
    "",
    "## Unverified Environments (Pending Physical / Host Verification)",
    "",
    "- [ ] Real Obsidian desktop host (macOS / Windows / Linux) & community themes",
    "- [ ] Real Obsidian mobile (iOS / Android touch targets & gesture isolation)",
    "- [ ] Physical hardware GPU WebGL rendering (current 3D baseline uses Headless SwiftShader)",
    "- [ ] Real host clipboard copy, Vault attachment write, and PDF print export",
    "",
    "## Automated Geometry Coverage Matrix",
    "",
    "| Case | Scene | Theme | Window / Card px | DPR | Locale / Font | State | Fails | Warns | Key Findings |",
    "| --- | --- | --- | --- | ---: | --- | --- | ---: | ---: | --- |",
  ];

  for (const entry of report.samples) {
    const keyFindings = entry.geometry.findings
      .filter((f) => f.status !== "pass")
      .map((f) => `${f.checkId}: ${f.detail}`)
      .join("; ") || "All checks pass (clean control)";
    lines.push(
      `| ${entry.caseId} | ${entry.scene} | ${entry.theme} | ${entry.windowWidth}/${entry.cardWidth} | ${entry.dpr} | ${entry.locale} / ${Math.round(entry.fontScale * 100)}% | ${entry.state} | ${entry.geometry.failCount} | ${entry.geometry.warnCount} | ${keyFindings} |`,
    );
  }

  lines.push(
    "",
    "## Human Visual Sign-Off Questions (Pre-Fix Baseline Reference Only — Do NOT Treat Defects as Golden)",
    "",
    "- [ ] Confirmed screenshots contain zero private notes, user paths, or personal desktop chrome.",
    "- [ ] Confirmed `plot2d-9curves-fresh` at 395px reproduces legend-on-curve overlap and toolbar wrap.",
    "- [ ] Confirmed `mem-bitfield-32` at 360px/342px reproduces shrunk bit numbers (< 8px effective height).",
    "- [ ] Confirmed `plot2d-1curve` at 600px/900px (stable) passes all forbidden-overlap checks cleanly.",
    "- [ ] Confirmed 320px, 360px, 395px, 600px, 900px widths, light/dark, DPR 1/2, en/zh, and 150% font scale are all represented.",
    "",
  );
  return lines.join("\n");
}
