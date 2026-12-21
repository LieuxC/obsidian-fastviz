export interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LabelPlacementRequest {
  readonly id: string;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly width: number;
  readonly height: number;
  readonly priority: number;
  readonly candidates: ReadonlyArray<{ readonly dx: number; readonly dy: number }>;
}

export interface PlacedLabel {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly box: LabelBox;
  readonly placed: boolean;
  readonly omittedReason?: "collision" | "out-of-bounds" | "invalid";
}

function boxesOverlap(a: LabelBox, b: LabelBox, padding = 2): boolean {
  return (
    a.x - padding < b.x + b.width
    && a.x + a.width + padding > b.x
    && a.y - padding < b.y + b.height
    && a.y + a.height + padding > b.y
  );
}

function insideViewport(box: LabelBox, width: number, height: number, margin = 4): boolean {
  return (
    box.x >= margin
    && box.y >= margin
    && box.x + box.width <= Math.max(margin, width - margin)
    && box.y + box.height <= Math.max(margin, height - margin)
  );
}

/**
 * Pure priority-based label collision resolver with viewport bounds and exclusion zones.
 * Zero document/DOM/font dependencies.
 */
export function resolveTransformLabelPlacements(
  requests: readonly LabelPlacementRequest[],
  viewport: { readonly width: number; readonly height: number },
  exclusions: readonly LabelBox[] = [],
  padding = 2,
): PlacedLabel[] {
  const occupied: LabelBox[] = [...exclusions];
  const ordered = [...requests].sort((a, b) => b.priority - a.priority);
  const results = new Map<string, PlacedLabel>();

  for (const req of ordered) {
    if (
      !Number.isFinite(req.anchorX)
      || !Number.isFinite(req.anchorY)
      || !Number.isFinite(req.width)
      || !Number.isFinite(req.height)
      || req.width < 0
      || req.height < 0
    ) {
      results.set(req.id, {
        id: req.id,
        x: 0,
        y: 0,
        box: { x: 0, y: 0, width: 0, height: 0 },
        placed: false,
        omittedReason: "invalid",
      });
      continue;
    }

    const candidates = req.candidates.length > 0 ? req.candidates : [{ dx: 0, dy: 0 }];
    let placedBox: LabelBox | null = null;
    let sawOutOfBounds = false;

    for (const offset of candidates) {
      const box: LabelBox = {
        x: req.anchorX + offset.dx,
        y: req.anchorY + offset.dy,
        width: req.width,
        height: req.height,
      };
      if (!insideViewport(box, viewport.width, viewport.height)) {
        sawOutOfBounds = true;
        continue;
      }
      if (occupied.some((other) => boxesOverlap(box, other, padding))) {
        continue;
      }
      placedBox = box;
      break;
    }

    if (placedBox !== null) {
      occupied.push(placedBox);
      results.set(req.id, {
        id: req.id,
        x: placedBox.x,
        y: placedBox.y,
        box: placedBox,
        placed: true,
      });
    } else {
      const fallbackOffset = candidates[0] ?? { dx: 0, dy: 0 };
      const fallbackBox: LabelBox = {
        x: req.anchorX + fallbackOffset.dx,
        y: req.anchorY + fallbackOffset.dy,
        width: req.width,
        height: req.height,
      };
      results.set(req.id, {
        id: req.id,
        x: fallbackBox.x,
        y: fallbackBox.y,
        box: fallbackBox,
        placed: false,
        omittedReason: sawOutOfBounds ? "out-of-bounds" : "collision",
      });
    }
  }

  return requests.map((req) => results.get(req.id)!);
}
