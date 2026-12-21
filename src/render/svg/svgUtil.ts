export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export interface SvgViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
): SVGElementTagNameMap[K];
export function createSvgElement<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
): SVGElementTagNameMap[K];
export function createSvgElement<K extends keyof SVGElementTagNameMap>(
  docOrTag: Document | K,
  maybeTag?: K,
): SVGElementTagNameMap[K] {
  const tag = (typeof docOrTag === "string" ? docOrTag : maybeTag) as K;
  return createSvg(tag);
}

export function setSvgAttributes(
  element: SVGElement,
  attributes: Record<string, string | number>,
): void {
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
}

export function appendSvg<K extends keyof SVGElementTagNameMap>(
  parent: SVGElement,
  tag: K,
  attrs?: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const el = createSvgElement(tag);
  if (attrs !== undefined) setSvgAttributes(el, attrs);
  if (text !== undefined) el.textContent = text;
  parent.append(el);
  return el;
}

interface CssPropsTarget {
  setCssProps?: (props: Record<string, string>) => void;
  style?: {
    setProperty?: (name: string, value: string) => void;
  };
}

export function applyCssProps(
  el: HTMLElement | SVGElement,
  props: Record<string, string>,
): void {
  const target = el as unknown as CssPropsTarget;
  if (typeof target.setCssProps === "function") {
    target.setCssProps(props);
    return;
  }
  const style = target.style;
  if (style !== undefined && typeof style.setProperty === "function") {
    for (const [key, value] of Object.entries(props)) {
      style.setProperty(key, value);
    }
  }
}

export function clientToSvgPoint(
  svg: SVGSVGElement,
  viewBox: SvgViewBox,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  const rect = svg.getBoundingClientRect();
  if (
    !(rect.width > 0)
    || !(rect.height > 0)
    || !(viewBox.width > 0)
    || !(viewBox.height > 0)
  ) {
    return null;
  }
  const scale = Math.min(rect.width / viewBox.width, rect.height / viewBox.height);
  if (!(scale > 0)) return null;
  const renderedWidth = viewBox.width * scale;
  const renderedHeight = viewBox.height * scale;
  const offsetX = rect.left + (rect.width - renderedWidth) * 0.5;
  const offsetY = rect.top + (rect.height - renderedHeight) * 0.5;
  return {
    x: viewBox.x + (clientX - offsetX) / scale,
    y: viewBox.y + (clientY - offsetY) / scale,
  };
}
