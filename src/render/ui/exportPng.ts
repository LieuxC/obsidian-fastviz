function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob === null) reject(new Error("浏览器未能生成 PNG 数据。"));
        else resolve(blob);
      }, "image/png");
    } catch (error) {
      reject(error);
    }
  });
}

async function exportSvgPng(svg: SVGSVGElement, backgroundColor?: string): Promise<Blob> {
  const doc = svg.ownerDocument;
  const view = doc.defaultView;
  const viewBox = svg.viewBox.baseVal;
  const width = Math.max(1, Math.round(svg.clientWidth || viewBox.width || Number(svg.getAttribute("width")) || 640));
  const height = Math.max(1, Math.round(svg.clientHeight || viewBox.height || Number(svg.getAttribute("height")) || 320));
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));

  const originalElements = [svg, ...Array.from(svg.querySelectorAll("*"))];
  const clonedElements = [clone, ...Array.from(clone.querySelectorAll("*"))];
  if (view !== null) {
    originalElements.forEach((original, index) => {
      const copy = clonedElements[index];
      if (copy === undefined) return;
      const style = view.getComputedStyle(original);
      for (const property of [
        "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "fill",
        "font-family", "font-size", "font-weight", "text-anchor", "opacity",
      ]) {
        const value = style.getPropertyValue(property);
        if (value.length > 0) copy.setAttribute(property, value);
      }
    });
  }

  const svgBlob = new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const image = doc.createElement("img");
    image.src = url;
    if (typeof image.decode === "function") await image.decode();
    else await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("SVG 图像无法读取。"));
    });
    const scale = Math.min(view?.devicePixelRatio ?? 1, 2);
    const canvas = doc.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("无法创建 PNG 导出上下文。");
    context.scale(scale, scale);
    if (backgroundColor !== undefined && backgroundColor.length > 0) {
      context.fillStyle = backgroundColor;
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    return await canvasToBlob(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportStaticLayerPng(layer: HTMLDivElement, backgroundColor?: string): Promise<Blob> {
  const svg = layer.querySelector("svg");
  if (svg !== null) return exportSvgPng(svg, backgroundColor);

  const image = layer.querySelector("img");
  if (image !== null) {
    if (typeof image.decode === "function") await image.decode();
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (width <= 0 || height <= 0) throw new Error("静态快照尚未加载，无法导出 PNG。");
    const canvas = layer.ownerDocument.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("无法创建 PNG 导出上下文。");
    if (backgroundColor !== undefined && backgroundColor.length > 0) {
      context.fillStyle = backgroundColor;
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    return canvasToBlob(canvas);
  }

  const sourceCanvas = layer.querySelector("canvas");
  if (sourceCanvas === null) throw new Error("找不到可导出的静态图像。");
  if (backgroundColor !== undefined && backgroundColor.length > 0 && sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    const outCanvas = layer.ownerDocument.createElement("canvas");
    outCanvas.width = sourceCanvas.width;
    outCanvas.height = sourceCanvas.height;
    const context = outCanvas.getContext("2d");
    if (context !== null) {
      context.fillStyle = backgroundColor;
      context.fillRect(0, 0, outCanvas.width, outCanvas.height);
      context.drawImage(sourceCanvas, 0, 0);
      return canvasToBlob(outCanvas);
    }
  }
  return canvasToBlob(sourceCanvas);
}
