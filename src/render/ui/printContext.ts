export function isPrintContext(element: HTMLElement): boolean {
  return typeof element.closest === "function" && element.closest(".print") !== null;
}
