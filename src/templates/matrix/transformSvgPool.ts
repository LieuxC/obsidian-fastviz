import { createSvgElement, setSvgAttributes } from "../../render/svg/svgUtil";

export interface TickPoolStyle {
  readonly fill: string;
  readonly surface: string;
  readonly monoFont: string;
}

/**
 * Reusable SVG line pool helper for Transform2D dynamic grid rendering.
 * Avoids destroying/recreating DOM nodes during continuous slider/camera updates.
 */
export function acquireTransformPoolLine(
  pool: SVGLineElement[],
  parent: SVGGElement,
  index: number,
  className?: string,
): SVGLineElement {
  let el = pool[index];
  if (el === undefined) {
    el = createSvgElement("line");
    if (className !== undefined) {
      el.setAttribute("class", className);
    }
    parent.append(el);
    pool.push(el);
  }
  el.removeAttribute("display");
  return el;
}

/**
 * Reusable SVG tick label pool helper for Transform2D coordinate ticks.
 */
export function acquireTransformPoolTick(
  pool: SVGTextElement[],
  parent: SVGGElement,
  index: number,
  style: TickPoolStyle,
): SVGTextElement {
  let el = pool[index];
  if (el === undefined) {
    el = createSvgElement("text");
    setSvgAttributes(el, {
      class: "fv-transform-tick-label",
      fill: style.fill,
      stroke: style.surface,
      "stroke-width": 3,
      "paint-order": "stroke",
      "font-family": style.monoFont,
      "font-size": 11.5,
      "font-weight": 500,
    });
    parent.append(el);
    pool.push(el);
  }
  el.removeAttribute("display");
  return el;
}

export function hideUnusedTransformPool(pool: readonly SVGElement[], usedCount: number): void {
  for (let i = usedCount; i < pool.length; i += 1) {
    pool[i].setAttribute("display", "none");
  }
}
