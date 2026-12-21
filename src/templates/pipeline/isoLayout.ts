import type { PipelineData } from "./schema";

export interface Point {
  x: number;
  y: number;
}

export interface DeviceGlyph {
  stage: number;
  device: number;
  center: Point;
  top: Point[];
  left: Point[];
  right: Point[];
}

export interface StageGlyph {
  stage: number;
  plate: Point[];
  center: Point;
  label: Point;
  labelWidth: number;
}

export interface PipelineLayout {
  layout: "isometric" | "flat";
  viewBox: { x: number; y: number; width: number; height: number };
  devices: DeviceGlyph[];
  stages: StageGlyph[];
  arrows: Array<{ from: Point; to: Point }>;
}

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = Math.sin(Math.PI / 6);

function bounds(points: Point[]): { minX: number; minY: number; maxX: number; maxY: number } {
  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

function approximateTextWidth(text: string): number {
  return Array.from(text).reduce((width, character) => width + (character.codePointAt(0)! > 0x2e7f ? 12 : 7), 0);
}

function withViewBox(devices: DeviceGlyph[], stages: StageGlyph[], arrows: PipelineLayout["arrows"], layout: PipelineLayout["layout"]): PipelineLayout {
  const points = [
    ...devices.flatMap((device) => [...device.top, ...device.left, ...device.right]),
    ...stages.flatMap((stage) => [
      ...stage.plate,
      { x: stage.label.x - stage.labelWidth / 2, y: stage.label.y - 12 },
      { x: stage.label.x + stage.labelWidth / 2, y: stage.label.y + 4 },
    ]),
    ...arrows.flatMap((arrow) => [arrow.from, arrow.to]),
  ];
  const extent = bounds(points);
  const pad = layout === "flat" ? 14 : 24;
  const x = extent.minX - pad;
  const y = extent.minY - pad;
  return {
    layout,
    viewBox: { x, y, width: extent.maxX - extent.minX + pad * 2, height: extent.maxY - extent.minY + pad * 2 },
    devices,
    stages,
    arrows,
  };
}

function project(gx: number, gy: number, gz: number, cell: number): Point {
  return {
    x: (gx - gy) * COS30 * cell,
    y: (gx + gy) * SIN30 * cell - gz * cell,
  };
}

function isoLayout(data: PipelineData, cell: number): PipelineLayout {
  const stages: StageGlyph[] = [];
  const devices: DeviceGlyph[] = [];
  const arrows: PipelineLayout["arrows"] = [];
  const { stages: stageCount, devicesPerStage } = data.topology;
  const cols = Math.ceil(Math.sqrt(devicesPerStage));
  const rows = Math.ceil(devicesPerStage / cols);
  const cube = cell;
  const stageOffset = cols + rows + 0.6 + 1.5 / COS30;

  for (let stageIndex = 0; stageIndex < stageCount; stageIndex += 1) {
    const offsetX = stageIndex * stageOffset;
    const gx0 = offsetX - 0.15;
    const gy0 = -0.15;
    const gx1 = offsetX + cols + 0.15;
    const gy1 = rows + 0.15;
    const plateZ = -0.16;
    const plate = [
      project(gx0, gy0, plateZ, cell),
      project(gx1, gy0, plateZ, cell),
      project(gx1, gy1, plateZ, cell),
      project(gx0, gy1, plateZ, cell),
    ];
    const center = project((gx0 + gx1) / 2, (gy0 + gy1) / 2, plateZ, cell);
    const plateBounds = bounds(plate);
    const label = { x: center.x, y: plateBounds.maxY + 20 };
    const labelText = data.topology.stageLabels?.[stageIndex] ?? `Stage ${stageIndex + 1}`;
    stages.push({ stage: stageIndex + 1, plate, center, label, labelWidth: approximateTextWidth(labelText) });

    for (let device = 0; device < devicesPerStage; device += 1) {
      const col = device % cols;
      const row = Math.floor(device / cols);
      const x0 = offsetX + col;
      const y0 = row;
      const x1 = x0 + cube / cell;
      const y1 = y0 + cube / cell;
      const top = [
        project(x0, y0, 1, cell),
        project(x1, y0, 1, cell),
        project(x1, y1, 1, cell),
        project(x0, y1, 1, cell),
      ];
      const left = [
        project(x0, y0, 1, cell), project(x0, y1, 1, cell),
        project(x0, y1, 0, cell), project(x0, y0, 0, cell),
      ];
      const right = [
        project(x1, y0, 1, cell), project(x1, y1, 1, cell),
        project(x1, y1, 0, cell), project(x1, y0, 0, cell),
      ];
      const center = project((x0 + x1) / 2, (y0 + y1) / 2, 1, cell);
      devices.push({ stage: stageIndex + 1, device: device + 1, center, top, left, right });
    }
  }
  for (let index = 0; index + 1 < stages.length; index += 1) {
    const from = stages[index];
    const to = stages[index + 1];
    if (from !== undefined && to !== undefined) arrows.push({ from: from.center, to: to.center });
  }
  return withViewBox(devices, stages, arrows, "isometric");
}

function flatLayout(data: PipelineData, cell: number): PipelineLayout {
  const { stages: stageCount, devicesPerStage } = data.topology;
  const cols = Math.ceil(Math.sqrt(devicesPerStage));
  const rows = Math.ceil(devicesPerStage / cols);
  const gap = cell * 1.5;
  const stageWidth = cols * cell;
  const stageHeight = rows * cell;
  const stages: StageGlyph[] = [];
  const devices: DeviceGlyph[] = [];
  const arrows: PipelineLayout["arrows"] = [];

  for (let stageIndex = 0; stageIndex < stageCount; stageIndex += 1) {
    const x = stageIndex * (stageWidth + gap);
    const plate = [
      { x, y: 0 }, { x: x + stageWidth, y: 0 },
      { x: x + stageWidth, y: stageHeight }, { x, y: stageHeight },
    ];
    const center = { x: x + stageWidth / 2, y: stageHeight / 2 };
    const labelText = data.topology.stageLabels?.[stageIndex] ?? `Stage ${stageIndex + 1}`;
    stages.push({
      stage: stageIndex + 1,
      plate,
      center,
      label: { x: center.x, y: stageHeight + 20 },
      labelWidth: approximateTextWidth(labelText),
    });
    for (let device = 0; device < devicesPerStage; device += 1) {
      const col = device % cols;
      const row = Math.floor(device / cols);
      const left = x + col * cell;
      const top = row * cell;
      const points = [
        { x: left, y: top }, { x: left + cell, y: top },
        { x: left + cell, y: top + cell }, { x: left, y: top + cell },
      ];
      const center = { x: left + cell / 2, y: top + cell / 2 };
      devices.push({ stage: stageIndex + 1, device: device + 1, center, top: points, left: [], right: [] });
    }
  }
  for (let index = 0; index + 1 < stages.length; index += 1) {
    const from = stages[index];
    const to = stages[index + 1];
    if (from !== undefined && to !== undefined) arrows.push({ from: { x: from.center.x + stageWidth / 2, y: from.center.y }, to: { x: to.center.x - stageWidth / 2, y: to.center.y } });
  }
  return withViewBox(devices, stages, arrows, "flat");
}

/** Compute the device/stage geometry used by the SVG topology view. */
export function createPipelineLayout(data: PipelineData, cell = 24): PipelineLayout {
  return (data.topology.layout ?? "isometric") === "flat"
    ? flatLayout(data, cell)
    : isoLayout(data, cell);
}

