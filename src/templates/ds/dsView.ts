import { getActiveLocale } from "../../core/i18n";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ReadoutValue } from "../../core/types";
import { getSandboxStylePalette } from "../../render/styles";
import { isPrintContext } from "../../render/ui/printContext";
import type { TemplateInstance, TemplateIO } from "../index";
import { createStepPlayer, type StepItem, type StepPlayerHandle } from "../shared/stepPlayer";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import { buildArrayView, buildStackQueueView, type LinearSvgOutput } from "./arrayStackView";
import { simulateFsmIncremental, type FsmSimulationResult } from "./fsmSimulator";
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

export interface FsmTapeWindow {
  readonly start: number;
  readonly end: number;
  readonly hiddenBefore: number;
  readonly hiddenAfter: number;
  readonly total: number;
  readonly windowed: boolean;
}

/** S9.4c: Computes the visible character window + overscan for long FSM input tapes. */
export function computeFsmTapeWindow(
  totalChars: number,
  focusIndex: number,
  containerWidthPx: number,
  cellWidthPx = 28,
  overscan = 4,
): FsmTapeWindow {
  const safeTotal = Math.max(0, Math.floor(totalChars));
  const safeCell = Math.max(16, cellWidthPx);
  const safeWidth = containerWidthPx > 0 ? containerWidthPx : 520;
  const visibleCells = Math.max(8, Math.min(40, Math.floor(safeWidth / safeCell)));
  const windowSize = visibleCells + overscan * 2;
  if (safeTotal <= windowSize) {
    return {
      start: 0,
      end: safeTotal,
      hiddenBefore: 0,
      hiddenAfter: 0,
      total: safeTotal,
      windowed: false,
    };
  }
  const target = focusIndex >= 0 ? Math.min(safeTotal - 1, focusIndex) : 0;
  const half = Math.floor(windowSize / 2);
  const start = Math.max(0, Math.min(safeTotal - windowSize, target - half));
  const end = Math.min(safeTotal, start + windowSize);
  return {
    start,
    end,
    hiddenBefore: start,
    hiddenAfter: safeTotal - end,
    total: safeTotal,
    windowed: true,
  };
}

export class DsTemplateInstance implements TemplateInstance {
  private readonly _a: ResourceBag;
  private _b: ResourceBag | null = null;
  private _c: TemplateFrameElements | null = null;
  private _d: StepPlayerHandle | null = null;
  private _e: GraphFsmSvgRefs | null = null;
  private _f: PlotStyle;
  private _g: DsStepSpec[] = [];
  private _h = 0;
  private _i = "";
  private _j: FsmSimulationResult | null = null;
  private _k: HTMLDivElement | null = null;
  private _l: HTMLInputElement | null = null;
  private _m: HTMLSpanElement | null = null;
  private _n: GraphLayoutResult | null = null;
  private _o: ReadoutValue[] | null = null;
  private _p = false;

  private readonly _0: DsSpec;
  private readonly _1: TemplateIO;
  private readonly _2: TemplateIO["services"];
  constructor(spec: DsSpec, io: TemplateIO) {
    this._0 = spec;
    this._1 = io;
    this._2 = io.services;
    this._a = new ResourceBag(this._2.diagnostics);
    this._f = spec.style ?? this._2.settings().defaultPlotStyle;
    if (spec.type === "fsm") {
      this._i = spec.input;
    }
  }

  mount(host: HTMLElement): void {
    this._p = true;
    const locale = getActiveLocale();
    const defaultSubtitle = DS_SUBTITLES[this._0.type][locale];

    const frame = createTemplateFrame(host, {
      kind: "ds",
      title: this._0.title,
      subtitle: this._0.subtitle ?? defaultSubtitle,
      ariaLabel: this._0.title ?? defaultSubtitle,
      height: this._0.height,
      minHeight: 190,
      maxHeight: 560,
      style: this._f,
      diagnostics: this._2.diagnostics,
      scheduler: this._2.scheduler,
      visibility: this._2.visibility,
      isMobile: Boolean(this._2.isMobile),
      onStyleChange: (nextStyle) => {
        this._f = nextStyle;
        this._y(true);
      },
      onReset: () => {
        this._o = null;
        if (this._0.type === "fsm") {
          this._i = this._0.input;
          if (this._l !== null) this._l.value = this._i;
          this._s(0);
        } else {
          this._h = 0;
          this._d?.goTo(0);
          this._x(false);
          this._A();
        }
      },
      onCopyPng: this._1.onCopyPng !== undefined
        ? () => {
          void this._1.onCopyPng?.(frame.staticLayer);
        }
        : undefined,
      onExportPng: this._1.onExportPng !== undefined
        ? (opts) => {
          void this._1.onExportPng?.(frame.staticLayer, this._0.type, opts);
        }
        : undefined,
    });
    this._c = frame;

    // Clicking empty stage clears pinned mobile tap-to-inspect readout
    this._a.listen(frame.stage, "click", () => {
      if (this._o !== null) {
        this._o = null;
        this._A();
      }
    });

    if (this._0.type === "fsm") {
      this._q(frame.controls);
      const win = frame.root.ownerDocument?.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
      if (win?.ResizeObserver !== undefined) {
        let lastTapeW = -1;
        const ro = new win.ResizeObserver(() => {
          const w = Math.round(frame.root.clientWidth);
          if (w > 0 && w !== lastTapeW) {
            lastTapeW = w;
            this._t();
          }
        });
        ro.observe(frame.root);
        this._a.observe(ro);
      }
    }

    const stepHost = frame.controls.createDiv({ cls: "fv-ds-step-host" });
    this._d = createStepPlayer(stepHost, {
      steps: [],
      observeElement: frame.root,
      keyboardTarget: frame.stage,
      visibility: this._2.visibility,
      diagnostics: this._2.diagnostics,
      onStepChange: (idx) => {
        this._h = idx;
        this._o = null;
        this._t();
        this._x(true);
        this._A();
      },
    });
    this._a.add(() => {
      this._d?.dispose();
      this._d = null;
    });

    if (this._0.type === "fsm" && this._0.steps.length === 0) {
      this._s(this._h);
    } else if (this._0.steps.length > 0) {
      this._g = this._0.steps;
      this._u(this._h);
    }

    this._a.add(
      this._2.theme.subscribe(() => {
        this._y(true);
      }),
    );

    this._y(false);
    this._A();
  }

  dispose(): void {
    this._p = false;
    this._k = null;
    this._l = null;
    this._m = null;
    this._e = null;
    this._o = null;
    this._b?.dispose();
    this._b = null;
    this._a.dispose();
    this._c?.dispose();
    this._c = null;
  }

  snapshot(): DsSnapshot {
    return {
      style: this._f,
      stepIndex: this._d?.getIndex() ?? this._h,
      ...(this._0.type === "fsm" ? { fsmInput: this._i } : {}),
    };
  }

  restore(snapshot: unknown): void {
    if (typeof snapshot !== "object" || snapshot === null) return;
    const snap = snapshot as Partial<DsSnapshot>;
    let styleChanged = false;
    if (typeof snap.style === "string") {
      styleChanged = snap.style !== this._f;
      this._f = snap.style;
      this._c?.setStyle(this._f);
    }
    if (typeof snap.stepIndex === "number" && Number.isFinite(snap.stepIndex)) {
      this._h = Math.max(0, Math.trunc(snap.stepIndex));
    }
    if (this._0.type === "fsm" && typeof snap.fsmInput === "string") {
      this._i = snap.fsmInput;
      if (this._l !== null) this._l.value = this._i;
      if (this._p) {
        if (styleChanged) this._y(true);
        this._s(this._h);
      }
    } else if (this._p) {
      this._d?.goTo(this._h);
      if (styleChanged) {
        this._y(true);
      } else {
        this._x(true);
      }
    }
  }

  private _q(parent: HTMLElement): void {
    const isEn = getActiveLocale() === "en";
    const row = parent.createDiv({ cls: "fv-ds-fsm-bar" });

    row.createEl("label", {
      cls: "fv-ds-fsm-label",
      text: isEn ? "Test input:" : "测试输入串：",
    });

    const inputEl = row.createEl("input", {
      cls: "fv-ds-fsm-input",
      type: "text",
      value: this._i,
      attr: {
        placeholder: isEn ? "Enter input string..." : "输入测试字符串…",
        "aria-label": isEn ? "FSM test input string" : "有限状态自动机测试输入串",
      },
    });
    this._l = inputEl;

    const verdictEl = row.createSpan({
      cls: "fv-fsm-verdict is-running",
      text: isEn ? "RUNNING" : "未完成",
      attr: { "data-verdict": "running", role: "status" },
    });
    this._m = verdictEl;

    const tapeEl = row.createDiv({ cls: "fv-ds-fsm-tape" });
    this._k = tapeEl;

    this._a.listen(inputEl, "input", () => {
      this._i = inputEl.value;
      this._s(0);
    });
  }

  private _r(): void {
    if (this._m === null || this._0.type !== "fsm") return;
    const isEn = getActiveLocale() === "en";
    const step = this._v();
    const verdict = step?.verdict ?? "running";
    const cls = verdict === "accepted"
      ? "fv-fsm-verdict is-accepted"
      : verdict === "rejected"
        ? "fv-fsm-verdict is-rejected"
        : "fv-fsm-verdict is-running";
    this._m.className = cls;
    this._m.setAttribute("data-verdict", verdict);
    this._m.textContent = verdict === "accepted"
      ? (isEn ? "ACCEPTED" : "已接受")
      : verdict === "rejected"
        ? (isEn ? "REJECTED" : "已拒绝")
        : (isEn ? "RUNNING" : "未完成");
  }

  private _s(initialIndex: number): void {
    if (this._0.type !== "fsm") return;
    const sim = simulateFsmIncremental(this._0, this._i, this._j, getActiveLocale());
    this._j = sim;
    this._g = sim.steps;
    const clampedIdx = Math.min(initialIndex, Math.max(0, sim.steps.length - 1));
    this._h = clampedIdx;
    this._u(clampedIdx);
    this._t();
    this._r();
    this._x(true);
    this._A();
  }

  private _t(): void {
    if (this._k === null || this._0.type !== "fsm") return;
    this._k.replaceChildren();
    const isEn = getActiveLocale() === "en";
    const step = this._v();
    const activeCharIdx = step?.charIndex ?? -1;
    const isRejectedStep = step?.verdict === "rejected";
    const chars = this._j?.chars ?? Array.from(this._i);
    const total = chars.length;

    const setTapeBounds = (t: number, s: number, e: number): void => {
      this._k?.setAttribute("data-tape-total", String(t));
      this._k?.setAttribute("data-tape-start", String(s));
      this._k?.setAttribute("data-tape-end", String(e));
    };

    if (total === 0) {
      setTapeBounds(0, 0, 0);
      this._k.createSpan({
        cls: `fv-ds-tape-char is-empty${isRejectedStep ? " is-rejected" : ""}`,
        text: isEn ? "ε (empty)" : "ε (空串)",
      });
    } else {
      const rejectFocusIdx = isRejectedStep && activeCharIdx < 0 ? total - 1 : activeCharIdx;
      const printFull = isPrintContext(this._k);
      const containerW = this._k.clientWidth || this._c?.root.clientWidth || 520;
      const win = printFull
        ? { start: 0, end: total, hiddenBefore: 0, hiddenAfter: 0, total, windowed: false }
        : computeFsmTapeWindow(total, rejectFocusIdx, containerW);

      setTapeBounds(total, win.start, win.end);

      if (win.hiddenBefore > 0) {
        this._k.createSpan({
          cls: "fv-ds-tape-ellipsis",
          text: `… +${win.hiddenBefore}`,
          attr: {
            "data-ellipsis": "before",
            title: isEn ? `Skipped ${win.hiddenBefore} earlier characters (0..${win.start - 1})` : `前略 ${win.hiddenBefore} 个字符 (0..${win.start - 1})`,
          },
        });
      }

      for (let i = win.start; i < win.end; i += 1) {
        const isRejectPos = isRejectedStep && (i === activeCharIdx || (activeCharIdx < 0 && i === total - 1));
        const status = isRejectPos
          ? "is-rejected"
          : i < activeCharIdx
            ? "is-consumed"
            : i === activeCharIdx
              ? "is-active"
              : "is-pending";
        this._k.createSpan({
          cls: `fv-ds-tape-char ${status}`,
          text: chars[i] ?? "",
          attr: { "data-char-index": String(i) },
        });
      }

      if (win.hiddenAfter > 0) {
        this._k.createSpan({
          cls: "fv-ds-tape-ellipsis",
          text: `+${win.hiddenAfter} …`,
          attr: {
            "data-ellipsis": "after",
            title: isEn ? `Skipped ${win.hiddenAfter} remaining characters (${win.end}..${total - 1})` : `后略 ${win.hiddenAfter} 个字符 (${win.end}..${total - 1})`,
          },
        });
      }

      if (win.windowed) {
        const displayPos = activeCharIdx >= 0 ? activeCharIdx + 1 : 0;
        this._k.createSpan({
          cls: "fv-ds-tape-meta",
          text: `${displayPos}/${total}`,
          attr: { "data-tape-pos": String(displayPos) },
        });
      }
    }
    if (step?.activeSymbol === "ε") {
      this._k.createSpan({
        cls: "fv-ds-tape-char is-epsilon",
        text: "ε-closure",
      });
    }
    this._r();
  }

  private _u(initialIdx: number): void {
    if (this._0.type === "fsm" && this._j !== null) {
      // S9.4b: pass lazy FsmStepFrame items directly without eagerly materializing all captions.
      this._d?.setSteps(this._j.steps as unknown as StepItem[], initialIdx);
      return;
    }
    const items: StepItem[] = this._g.map((s, i) => ({
      id: s.id ?? `step-${i}`,
      title: s.title ?? "",
      caption: s.caption,
    }));
    this._d?.setSteps(items, initialIdx);
  }

  private _v(): DsStepSpec | null {
    if (this._g.length === 0) return null;
    return this._g[this._h] ?? null;
  }

  private _w(): boolean {
    return this._0.type === "graph" || this._0.type === "fsm";
  }

  /**
   * Fast path for stepping: Graph & FSM update existing SVG refs in-place with zero DOM rebuild;
   * linear views rebuild only when their structure/window/pointers change.
   */
  private _x(preserveCamera: boolean): void {
    if (this._c === null) return;
    if (this._w() && this._e !== null) {
      const palette = getSandboxStylePalette(this._f, this._2.theme.current);
      updateGraphFsmVisuals({
        refs: this._e,
        spec: this._0 as GraphDsSpec | FsmDsSpec,
        step: this._v(),
        palette,
      });
      return;
    }
    this._y(preserveCamera);
  }

  private _y(preserveCamera: boolean): void {
    if (this._c === null) return;
    const theme = this._2.theme.current;
    const palette = getSandboxStylePalette(this._f, theme);
    const step = this._v();

    this._b?.dispose();
    const svgBag = new ResourceBag(this._2.diagnostics);
    this._b = svgBag;

    if (this._0.type === "graph" || this._0.type === "fsm") {
      const isFsm = this._0.type === "fsm";
      if (this._n === null) {
        this._n = layoutGraph({
          nodes: this._0.nodes,
          edges: this._0.edges,
          directed: isFsm ? true : this._0.directed,
          isFsm,
          startState: isFsm ? this._0.startState : undefined,
          mode: this._0.layout,
        });
      }
      const layout = this._n;
      const spec = this._0;
      const refs = buildGraphFsmSvg({
        spec,
        layout,
        palette,
        ariaLabel: spec.title ?? DS_SUBTITLES[spec.type][getActiveLocale()],
        callbacks: {
          resources: svgBag,
          clientToLogical: (cx, cy) => this._c?.viewport.clientToLogical(cx, cy) ?? null,
          onHoverNode: (node) => this._z(node, spec, false),
          onLeaveNode: () => {
            if (this._o !== null) {
              this._c?.setReadouts(this._o);
            } else {
              this._A();
            }
          },
          onInspectNode: (node) => this._z(node, spec, true),
        },
      });
      this._e = refs;
      updateGraphFsmVisuals({ refs, spec, step, palette });
      this._c.mountSvg(
        refs.svg,
        { x: 0, y: 0, width: layout.width, height: layout.height, padding: 14 },
        preserveCamera,
      );
      return;
    }

    this._e = null;
    const callbacks = {
      resources: svgBag,
      onHoverItem: (label: string, detail: string) => {
        this._c?.setReadouts([
          { label, value: Number(detail) || 0, formatted: detail },
        ]);
      },
      onLeaveItem: () => {
        if (this._o !== null) {
          this._c?.setReadouts(this._o);
        } else {
          this._A();
        }
      },
      onInspectItem: (label: string, detail: string) => {
        const items: ReadoutValue[] = [
          { label, value: Number(detail) || 0, formatted: detail },
        ];
        this._o = items;
        this._c?.setReadouts(items);
      },
    };

    let output: LinearSvgOutput;
    switch (this._0.type) {
      case "array":
        output = buildArrayView(this._0, step, palette, callbacks);
        break;
      case "linked-list":
        output = buildLinkedListView(this._0, step, palette, callbacks);
        break;
      case "stack":
      case "queue":
      case "deque":
        output = buildStackQueueView(this._0, step, palette, callbacks);
        break;
      case "hash-table":
        output = buildHashTableView(this._0, step, palette, callbacks);
        break;
    }

    this._c.mountSvg(
      output.svg,
      { x: 0, y: 0, width: output.width, height: output.height, padding: 14 },
      preserveCamera,
    );
  }

  private _z(
    node: PositionedGraphNode,
    spec: GraphDsSpec | FsmDsSpec,
    pin: boolean,
  ): void {
    if (this._c === null) return;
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
      this._o = items;
    }
    this._c.setReadouts(items);
  }

  private _A(): void {
    if (this._c === null) return;
    const isEn = getActiveLocale() === "en";
    const items: ReadoutValue[] = [];

    if (this._0.type === "fsm") {
      if (this._j !== null) {
        const step = this._v();
        const active = (step?.highlight ?? []).map(String);
        items.push({
          label: isEn ? "Input" : "输入串",
          value: this._i.length,
          formatted: this._i.length === 0 ? "ε" : `"${this._i}"`,
        });
        items.push({
          label: isEn ? "Active" : "当前状态集",
          value: active.length,
          formatted: active.length > 0 ? `{${active.join(", ")}}` : "∅",
        });
      }
    } else if (this._0.type === "graph") {
      items.push({ label: "|V|", value: this._0.nodes.length, formatted: String(this._0.nodes.length) });
      items.push({ label: "|E|", value: this._0.edges.length, formatted: String(this._0.edges.length) });
    } else if (this._0.type === "hash-table") {
      const totalEntries = this._0.buckets.reduce((acc, b) => acc + b.length, 0);
      const loadFactor = totalEntries / Math.max(1, this._0.size);
      items.push({ label: isEn ? "Buckets" : "桶数", value: this._0.size, formatted: String(this._0.size) });
      items.push({ label: isEn ? "Entries" : "元素数", value: totalEntries, formatted: String(totalEntries) });
      items.push({ label: "α", value: loadFactor, formatted: loadFactor.toFixed(2) });
    } else if (this._0.type === "array") {
      const len = this._0.matrix ? this._0.matrix.length * (this._0.matrix[0]?.length ?? 0) : this._0.values.length;
      items.push({ label: isEn ? "Length" : "长度", value: len, formatted: String(len) });
      const win = this._v()?.window ?? this._0.window;
      if (win !== null) {
        items.push({ label: isEn ? "Window" : "窗口", value: win[1] - win[0] + 1, formatted: `[${win[0]}, ${win[1]}]` });
      }
    } else if (this._0.type === "linked-list") {
      items.push({ label: isEn ? "Nodes" : "节点数", value: this._0.nodes.length, formatted: String(this._0.nodes.length) });
      if (this._0.cycleTo !== null) {
        items.push({ label: isEn ? "Cycle" : "环入口", value: this._0.cycleTo, formatted: `#${this._0.cycleTo}` });
      }
    } else {
      items.push({ label: isEn ? "Size" : "元素数", value: this._0.items.length, formatted: String(this._0.items.length) });
    }

    this._c.setReadouts(items);
  }
}
