import { getActiveLocale } from "../../core/i18n";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ReadoutValue } from "../../core/types";
import { getSandboxStylePalette } from "../../render/styles";
import type { TemplateInstance, TemplateIO } from "../index";
import { createStepPlayer, type StepItem, type StepPlayerHandle } from "../shared/stepPlayer";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import { buildArrayView, buildStackQueueView, type LinearSvgOutput } from "./arrayStackView";
import { simulateFsm, type FsmSimulationResult } from "./fsmSimulator";
import {
  buildGraphFsmSvg,
  updateGraphFsmVisuals,
  type GraphFsmSvgRefs,
} from "./graphFsmView";
import { layoutGraph, type GraphLayoutResult, type PositionedGraphNode } from "./graphLayout";
import { buildHashTableView, buildLinkedListView } from "./listHashView";
import type { DsSpec, DsStepSpec, FsmDsSpec, GraphDsSpec } from "./schema";

interface DsSnapshot {
  style: PlotStyle;
  stepIndex: number;
  fsmInput?: string;
}

const DS_SUBTITLES: Readonly<Record<DsSpec["type"], { zh: string; en: string }>> = {
  array: { zh: "数组与双指针 / 滑动窗口", en: "Array & Pointers / Window" },
  "linked-list": { zh: "链表", en: "Linked List" },
  stack: { zh: "栈 (LIFO)", en: "Stack (LIFO)" },
  queue: { zh: "队列 (FIFO)", en: "Queue (FIFO)" },
  deque: { zh: "双端队列 (Deque)", en: "Double-Ended Queue" },
  "hash-table": { zh: "哈希表", en: "Hash Table" },
  graph: { zh: "图结构", en: "Graph" },
  fsm: { zh: "有限状态自动机 (DFA / NFA)", en: "Finite State Automaton" },
};

export class DsTemplateInstance implements TemplateInstance {
  private readonly resources: ResourceBag;
  private svgResources: ResourceBag | null = null;
  private frame: TemplateFrameElements | null = null;
  private stepPlayer: StepPlayerHandle | null = null;
  private graphFsmRefs: GraphFsmSvgRefs | null = null;
  private style: PlotStyle;
  private activeSteps: DsStepSpec[] = [];
  private currentStepIndex = 0;
  private fsmInput = "";
  private fsmSim: FsmSimulationResult | null = null;
  private fsmTapeEl: HTMLDivElement | null = null;
  private fsmInputEl: HTMLInputElement | null = null;
  private cachedGraphLayout: GraphLayoutResult | null = null;
  private pinnedReadout: ReadoutValue[] | null = null;
  private mounted = false;

  constructor(
    private readonly spec: DsSpec,
    private readonly io: TemplateIO,
  ) {
    this.resources = new ResourceBag(io.services.diagnostics);
    this.style = spec.style ?? io.services.settings().defaultPlotStyle;
    if (spec.type === "fsm") {
      this.fsmInput = spec.input;
    }
  }

  mount(host: HTMLElement): void {
    this.mounted = true;
    const locale = getActiveLocale();
    const defaultSubtitle = DS_SUBTITLES[this.spec.type][locale];

    const frame = createTemplateFrame(host, {
      kind: "ds",
      title: this.spec.title,
      subtitle: this.spec.subtitle ?? defaultSubtitle,
      ariaLabel: this.spec.title ?? defaultSubtitle,
      height: this.spec.height,
      minHeight: 190,
      maxHeight: 560,
      style: this.style,
      diagnostics: this.io.services.diagnostics,
      scheduler: this.io.services.scheduler,
      visibility: this.io.services.visibility,
      isMobile: Boolean(this.io.services.isMobile),
      onStyleChange: (nextStyle) => {
        this.style = nextStyle;
        this.rebuildSvg(true);
      },
      onReset: () => {
        this.pinnedReadout = null;
        if (this.spec.type === "fsm") {
          this.fsmInput = this.spec.input;
          if (this.fsmInputEl !== null) this.fsmInputEl.value = this.fsmInput;
          this.runFsmSimulation(0);
        } else {
          this.currentStepIndex = 0;
          this.stepPlayer?.goTo(0);
          this.updateForStep(false);
          this.updateDefaultReadouts();
        }
      },
      onCopyPng: this.io.onCopyPng !== undefined
        ? () => {
          void this.io.onCopyPng?.(frame.staticLayer);
        }
        : undefined,
      onExportPng: this.io.onExportPng !== undefined
        ? () => {
          void this.io.onExportPng?.(frame.staticLayer, this.spec.type);
        }
        : undefined,
    });
    this.frame = frame;

    // Clicking empty stage clears pinned mobile tap-to-inspect readout
    this.resources.listen(frame.stage, "click", () => {
      if (this.pinnedReadout !== null) {
        this.pinnedReadout = null;
        this.updateDefaultReadouts();
      }
    });

    if (this.spec.type === "fsm") {
      this.buildFsmInputBar(frame.controls);
    }

    const stepHost = frame.controls.createDiv({ cls: "fv-ds-step-host" });
    this.stepPlayer = createStepPlayer(stepHost, {
      steps: [],
      observeElement: frame.root,
      keyboardTarget: frame.stage,
      visibility: this.io.services.visibility,
      diagnostics: this.io.services.diagnostics,
      onStepChange: (idx) => {
        this.currentStepIndex = idx;
        this.pinnedReadout = null;
        this.syncFsmTape();
        this.updateForStep(true);
        this.updateDefaultReadouts();
      },
    });
    this.resources.add(() => {
      this.stepPlayer?.dispose();
      this.stepPlayer = null;
    });

    if (this.spec.type === "fsm" && this.spec.steps.length === 0) {
      this.runFsmSimulation(this.currentStepIndex);
    } else if (this.spec.steps.length > 0) {
      this.activeSteps = this.spec.steps;
      this.syncStepPlayer(this.currentStepIndex);
    }

    this.resources.add(
      this.io.services.theme.subscribe(() => {
        this.rebuildSvg(true);
      }),
    );

    this.rebuildSvg(false);
    this.updateDefaultReadouts();
  }

  dispose(): void {
    this.mounted = false;
    this.fsmTapeEl = null;
    this.fsmInputEl = null;
    this.graphFsmRefs = null;
    this.pinnedReadout = null;
    this.svgResources?.dispose();
    this.svgResources = null;
    this.resources.dispose();
    this.frame?.dispose();
    this.frame = null;
  }

  snapshot(): DsSnapshot {
    return {
      style: this.style,
      stepIndex: this.stepPlayer?.getIndex() ?? this.currentStepIndex,
      ...(this.spec.type === "fsm" ? { fsmInput: this.fsmInput } : {}),
    };
  }

  restore(snapshot: unknown): void {
    if (typeof snapshot !== "object" || snapshot === null) return;
    const snap = snapshot as Partial<DsSnapshot>;
    let styleChanged = false;
    if (typeof snap.style === "string") {
      styleChanged = snap.style !== this.style;
      this.style = snap.style as PlotStyle;
      this.frame?.setStyle(this.style);
    }
    if (typeof snap.stepIndex === "number" && Number.isFinite(snap.stepIndex)) {
      this.currentStepIndex = Math.max(0, Math.trunc(snap.stepIndex));
    }
    if (this.spec.type === "fsm" && typeof snap.fsmInput === "string") {
      this.fsmInput = snap.fsmInput;
      if (this.fsmInputEl !== null) this.fsmInputEl.value = this.fsmInput;
      if (this.mounted) {
        if (styleChanged) this.rebuildSvg(true);
        this.runFsmSimulation(this.currentStepIndex);
      }
    } else if (this.mounted) {
      this.stepPlayer?.goTo(this.currentStepIndex);
      if (styleChanged) {
        this.rebuildSvg(true);
      } else {
        this.updateForStep(true);
      }
    }
  }

  private buildFsmInputBar(parent: HTMLElement): void {
    const isEn = getActiveLocale() === "en";
    const row = parent.createDiv({ cls: "fv-ds-fsm-bar" });

    row.createEl("label", {
      cls: "fv-ds-fsm-label",
      text: isEn ? "Test input:" : "测试输入串：",
    });

    const inputEl = row.createEl("input", {
      cls: "fv-ds-fsm-input",
      type: "text",
      value: this.fsmInput,
      attr: {
        placeholder: isEn ? "Enter input string..." : "输入测试字符串…",
        "aria-label": isEn ? "FSM test input string" : "有限状态自动机测试输入串",
      },
    });
    this.fsmInputEl = inputEl;

    const tapeEl = row.createDiv({ cls: "fv-ds-fsm-tape" });
    this.fsmTapeEl = tapeEl;

    this.resources.listen(inputEl, "input", () => {
      this.fsmInput = inputEl.value;
      this.runFsmSimulation(0);
    });
  }

  private runFsmSimulation(initialIndex: number): void {
    if (this.spec.type !== "fsm") return;
    const sim = simulateFsm(this.spec, this.fsmInput, getActiveLocale());
    this.fsmSim = sim;
    this.activeSteps = sim.steps;
    const clampedIdx = Math.min(initialIndex, Math.max(0, sim.steps.length - 1));
    this.currentStepIndex = clampedIdx;
    this.syncStepPlayer(clampedIdx);
    this.syncFsmTape();
    this.updateForStep(true);
    this.updateDefaultReadouts();
  }

  private syncFsmTape(): void {
    if (this.fsmTapeEl === null || this.spec.type !== "fsm") return;
    this.fsmTapeEl.replaceChildren();
    const step = this.activeStep();
    const activeCharIdx = step?.charIndex ?? -1;
    const chars = [...this.fsmInput];
    if (chars.length === 0) {
      this.fsmTapeEl.createSpan({ cls: "fv-ds-tape-char is-empty", text: "ε" });
      return;
    }

    for (let i = 0; i < chars.length; i += 1) {
      const status = i < activeCharIdx ? "is-consumed" : i === activeCharIdx ? "is-active" : "is-pending";
      this.fsmTapeEl.createSpan({
        cls: `fv-ds-tape-char ${status}`,
        text: chars[i] ?? "",
      });
    }
  }

  private syncStepPlayer(initialIdx: number): void {
    const items: StepItem[] = this.activeSteps.map((s, i) => ({
      id: s.id ?? `step-${i}`,
      title: s.title ?? "",
      caption: s.caption,
    }));
    this.stepPlayer?.setSteps(items, initialIdx);
  }

  private activeStep(): DsStepSpec | null {
    if (this.activeSteps.length === 0) return null;
    return this.activeSteps[this.currentStepIndex] ?? null;
  }

  private isGraphOrFsm(): boolean {
    return this.spec.type === "graph" || this.spec.type === "fsm";
  }

  /**
   * Fast path for stepping: Graph & FSM update existing SVG refs in-place with zero DOM rebuild;
   * linear views rebuild only when their structure/window/pointers change.
   */
  private updateForStep(preserveCamera: boolean): void {
    if (this.frame === null) return;
    if (this.isGraphOrFsm() && this.graphFsmRefs !== null) {
      const palette = getSandboxStylePalette(this.style, this.io.services.theme.current);
      updateGraphFsmVisuals({
        refs: this.graphFsmRefs,
        spec: this.spec as GraphDsSpec | FsmDsSpec,
        step: this.activeStep(),
        palette,
      });
      return;
    }
    this.rebuildSvg(preserveCamera);
  }

  private rebuildSvg(preserveCamera: boolean): void {
    if (this.frame === null) return;
    const theme = this.io.services.theme.current;
    const palette = getSandboxStylePalette(this.style, theme);
    const step = this.activeStep();

    this.svgResources?.dispose();
    const svgBag = new ResourceBag(this.io.services.diagnostics);
    this.svgResources = svgBag;

    if (this.spec.type === "graph" || this.spec.type === "fsm") {
      const isFsm = this.spec.type === "fsm";
      if (this.cachedGraphLayout === null) {
        this.cachedGraphLayout = layoutGraph({
          nodes: this.spec.nodes,
          edges: this.spec.edges,
          directed: isFsm ? true : this.spec.directed,
          isFsm,
          startState: isFsm ? this.spec.startState : undefined,
          mode: this.spec.layout,
        });
      }
      const layout = this.cachedGraphLayout;
      const spec = this.spec;
      const refs = buildGraphFsmSvg({
        spec,
        layout,
        palette,
        ariaLabel: spec.title ?? DS_SUBTITLES[spec.type][getActiveLocale()],
        callbacks: {
          resources: svgBag,
          onHoverNode: (node) => this.showGraphNodeReadout(node, spec, false),
          onLeaveNode: () => {
            if (this.pinnedReadout !== null) {
              this.frame?.setReadouts(this.pinnedReadout);
            } else {
              this.updateDefaultReadouts();
            }
          },
          onInspectNode: (node) => this.showGraphNodeReadout(node, spec, true),
        },
      });
      this.graphFsmRefs = refs;
      updateGraphFsmVisuals({ refs, spec, step, palette });
      this.frame.mountSvg(
        refs.svg,
        { x: 0, y: 0, width: layout.width, height: layout.height, padding: 14 },
        preserveCamera,
      );
      return;
    }

    this.graphFsmRefs = null;
    const callbacks = {
      resources: svgBag,
      onHoverItem: (label: string, detail: string) => {
        this.frame?.setReadouts([
          { label, value: Number(detail) || 0, formatted: detail },
        ]);
      },
      onLeaveItem: () => {
        if (this.pinnedReadout !== null) {
          this.frame?.setReadouts(this.pinnedReadout);
        } else {
          this.updateDefaultReadouts();
        }
      },
      onInspectItem: (label: string, detail: string) => {
        const items: ReadoutValue[] = [
          { label, value: Number(detail) || 0, formatted: detail },
        ];
        this.pinnedReadout = items;
        this.frame?.setReadouts(items);
      },
    };

    let output: LinearSvgOutput;
    switch (this.spec.type) {
      case "array":
        output = buildArrayView(this.spec, step, palette, callbacks);
        break;
      case "linked-list":
        output = buildLinkedListView(this.spec, step, palette, callbacks);
        break;
      case "stack":
      case "queue":
      case "deque":
        output = buildStackQueueView(this.spec, step, palette, callbacks);
        break;
      case "hash-table":
        output = buildHashTableView(this.spec, step, palette, callbacks);
        break;
    }

    this.frame.mountSvg(
      output.svg,
      { x: 0, y: 0, width: output.width, height: output.height, padding: 14 },
      preserveCamera,
    );
  }

  private showGraphNodeReadout(
    node: PositionedGraphNode,
    spec: GraphDsSpec | FsmDsSpec,
    pin: boolean,
  ): void {
    if (this.frame === null) return;
    const isEn = getActiveLocale() === "en";
    const outgoing = spec.edges.filter((e) => e.from === node.id || (!e.directed && e.to === node.id));
    const incoming = spec.edges.filter((e) => e.to === node.id && e.directed);
    const items: ReadoutValue[] = [
      { label: isEn ? "State/Node" : "节点", value: 0, formatted: node.label },
      { label: isEn ? "Out" : "出度", value: outgoing.length, formatted: String(outgoing.length) },
    ];
    if (spec.type === "fsm" || spec.directed) {
      items.push({ label: isEn ? "In" : "入度", value: incoming.length, formatted: String(incoming.length) });
    }
    if (spec.type === "fsm") {
      const roles: string[] = [];
      if (node.start) roles.push(isEn ? "Start" : "起始");
      if (node.accept) roles.push(isEn ? "Accept" : "接受");
      if (roles.length > 0) {
        items.push({ label: isEn ? "Role" : "属性", value: 0, formatted: roles.join(" · ") });
      }
    }
    if (pin) {
      this.pinnedReadout = items;
    }
    this.frame.setReadouts(items);
  }

  private updateDefaultReadouts(): void {
    if (this.frame === null) return;
    const isEn = getActiveLocale() === "en";
    const items: ReadoutValue[] = [];

    if (this.spec.type === "fsm") {
      if (this.fsmSim !== null) {
        const step = this.activeStep();
        const active = (step?.highlight ?? []).map(String);
        items.push({
          label: isEn ? "Input" : "输入串",
          value: this.fsmInput.length,
          formatted: `"${this.fsmInput}"`,
        });
        items.push({
          label: isEn ? "Active" : "当前状态集",
          value: active.length,
          formatted: active.length > 0 ? `{${active.join(", ")}}` : "∅",
        });
        items.push({
          label: isEn ? "Verdict" : "判定",
          value: this.fsmSim.accepted ? 1 : 0,
          formatted: this.fsmSim.accepted ? "ACCEPTED" : "REJECTED",
        });
      }
    } else if (this.spec.type === "graph") {
      items.push({ label: "|V|", value: this.spec.nodes.length, formatted: String(this.spec.nodes.length) });
      items.push({ label: "|E|", value: this.spec.edges.length, formatted: String(this.spec.edges.length) });
    } else if (this.spec.type === "hash-table") {
      const totalEntries = this.spec.buckets.reduce((acc, b) => acc + b.length, 0);
      const loadFactor = totalEntries / Math.max(1, this.spec.size);
      items.push({ label: isEn ? "Buckets" : "桶数", value: this.spec.size, formatted: String(this.spec.size) });
      items.push({ label: isEn ? "Entries" : "元素数", value: totalEntries, formatted: String(totalEntries) });
      items.push({ label: "α", value: loadFactor, formatted: loadFactor.toFixed(2) });
    } else if (this.spec.type === "array") {
      const len = this.spec.matrix ? this.spec.matrix.length * (this.spec.matrix[0]?.length ?? 0) : this.spec.values.length;
      items.push({ label: isEn ? "Length" : "长度", value: len, formatted: String(len) });
      const win = this.activeStep()?.window ?? this.spec.window;
      if (win !== null) {
        items.push({ label: isEn ? "Window" : "窗口", value: win[1] - win[0] + 1, formatted: `[${win[0]}, ${win[1]}]` });
      }
    } else if (this.spec.type === "linked-list") {
      items.push({ label: isEn ? "Nodes" : "节点数", value: this.spec.nodes.length, formatted: String(this.spec.nodes.length) });
      if (this.spec.cycleTo !== null) {
        items.push({ label: isEn ? "Cycle" : "环入口", value: this.spec.cycleTo, formatted: `#${this.spec.cycleTo}` });
      }
    } else {
      items.push({ label: isEn ? "Size" : "元素数", value: this.spec.items.length, formatted: String(this.spec.items.length) });
    }

    this.frame.setReadouts(items);
  }
}
