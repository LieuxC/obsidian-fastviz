export function isPrintContext(element: HTMLElement): boolean {
  return element.closest(".print") !== null;
}
