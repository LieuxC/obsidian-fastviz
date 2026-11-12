import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const vaultRoot = resolve(process.argv[2] ?? "test-vault");
const outputDirectory = resolve(vaultRoot, "visualizations");
const events = [];

for (let stage = 1; stage <= 4; stage += 1) {
  for (let batch = 1; batch <= 4; batch += 1) {
    events.push({
      id: `F${stage}-${batch}`,
      stage,
      batch,
      kind: "forward",
      start: (stage - 1) + (batch - 1),
      duration: 1,
      ...(stage > 1 ? { dependsOn: [`F${stage - 1}-${batch}`] } : {}),
    });
  }
}

for (let stage = 1; stage <= 4; stage += 1) {
  for (let batch = 1; batch <= 4; batch += 1) {
    events.push({
      id: `B${stage}-${batch}`,
      stage,
      batch,
      kind: "backward",
      start: 7 + 2 * (4 - stage) + 2 * (batch - 1),
      duration: 2,
      dependsOn: [stage < 4 ? `B${stage + 1}-${batch}` : `F4-${batch}`],
    });
  }
}

const data = {
  schemaVersion: 1,
  template: "pipeline-schedule",
  title: "流水线并行调度演示（示例数据，不代表真实运行）",
  topology: {
    stages: 4,
    devicesPerStage: 4,
    layout: "isometric",
    stageLabels: ["Stage 1", "Stage 2", "Stage 3", "Stage 4"],
  },
  schedule: {
    timeUnit: "s",
    events,
    kinds: {
      forward: { label: "前向", color: "#4C78A8" },
      backward: { label: "反向", color: "#F58518" },
    },
  },
  narrative: [
    { id: "forward-fill", title: "前向填充", text: "micro-batch 依次进入各 stage。", at: 0 },
    { id: "forward-steady", title: "前向稳定", text: "各 stage 交错处理不同 batch。", at: 3 },
    { id: "forward-drain", title: "前向收尾", text: "最后一个 batch 完成前向计算。", at: 6 },
    { id: "backward-start", title: "反向开始", text: "梯度从最后一个 stage 开始回传。", at: 7 },
    { id: "backward-drain", title: "反向收尾", text: "流水线完成最后一轮反向计算。", at: 19 },
  ],
};

await mkdir(outputDirectory, { recursive: true });
const output = resolve(outputDirectory, "pipeline-demo.json");
await writeFile(output, `${JSON.stringify(data, null, 2)}\n`, "utf8");
console.log(`Generated ${output}`);

