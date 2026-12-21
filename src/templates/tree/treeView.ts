import { getActiveLocale, type Locale } from "../../core/i18n";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle, ReadoutValue } from "../../core/types";
import { getSandboxStylePalette } from "../../render/styles";
import type { TemplateInstance, TemplateIO } from "../index";
import { createStepPlayer, type StepItem, type StepPlayerHandle } from "../shared/stepPlayer";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import {
  TRAVERSAL_ORDERS,
  type TraversalOrder,
  type TreeSpec,
  type TreeStepSpec,
} from "./schema";
import { generateTraversalSteps } from "./traversal";
import { layoutTree, type PositionedTreeNode, type TreeLayoutResult } from "./treeLayout";
import { buildTreeSvg, updateTreeVisuals, type TreeSvgRefs } from "./treePrimitives";

let nextTreeUid = 1;

interface TreeSnapshot {
  style: PlotStyle;
  collapsedIds: string[];
  traversalOrder: TraversalOrder;
  stepIndex: number;
  selectedNodeId?: string | null;
  selectedHeapIndex?: number | null;
}

const KIND_SUBTITLES: Readonly<Record<TreeSpec["kind"], { zh: string; en: string }>> = {
  binary: { zh: "二叉树", en: "Binary Tree" },
  bst: { zh: "二叉搜索树 (BST)", en: "Binary Search Tree" },
  avl: { zh: "AVL 平衡树", en: "AVL Tree" },
  rbtree: { zh: "红黑树", en: "Red-Black Tree" },
  nary: { zh: "多叉树", en: "N-ary Tree" },
  trie: { zh: "字典树 (Trie)", en: "Trie" },
  segment: { zh: "线段树", en: "Segment Tree" },
  btree: { zh: "B-Tree", en: "B-Tree" },
  bplustree: { zh: "B+Tree", en: "B+Tree" },
  heap: { zh: "堆 (树与数组联动)", en: "Heap (Tree + Array)" },
};

const TRAVERSAL_LABELS: Readonly<Record<TraversalOrder, { zh: string; en: string }>> = {
  none: { zh: "无", en: "None" },
  preorder: { zh: "前序", en: "Preorder" },
  inorder: { zh: "中序", en: "Inorder" },
  postorder: { zh: "后序", en: "Postorder" },
  levelorder: { zh: "层序", en: "Level-order" },
};

export class TreeTemplateInstance implements TemplateInstance {
  private readonly uid = `fv-tree-${nextTreeUid++}`;
  private readonly resources: ResourceBag;
  private svgResources: ResourceBag | null = null;
  private frame: TemplateFrameElements | null = null;
  private stepPlayer: StepPlayerHandle | null = null;
  private svgRefs: TreeSvgRefs | null = null;
  private style: PlotStyle;
  private collapsedIds = new Set<string>();
  private hoveredNodeId: string | null = null;
  private hoveredHeapIndex: number | null = null;
  private selectedNodeId: string | null = null;
  private selectedHeapIndex: number | null = null;
  private traversalOrder: TraversalOrder;
  private activeSteps: TreeStepSpec[] = [];
  private currentStepIndex = 0;
  private layout: TreeLayoutResult | null = null;
  private traversalButtons = new Map<TraversalOrder, HTMLButtonElement>();
  private mounted = false;

  constructor(
    private readonly spec: TreeSpec,
    private readonly io: TemplateIO,
  ) {
    this.resources = new ResourceBag(io.services.diagnostics);
    this.style = spec.style ?? io.services.settings().defaultPlotStyle;
    this.traversalOrder = spec.steps.length > 0 ? "none" : spec.traverse;
  }

  mount(host: HTMLElement): void {
    this.mounted = true;
    const locale = getActiveLocale();
    const defaultSubtitle = KIND_SUBTITLES[this.spec.kind][locale];

    const frame = createTemplateFrame(host, {
      kind: "tree",
      title: this.spec.title,
      subtitle: this.spec.subtitle ?? defaultSubtitle,
      ariaLabel: this.spec.title ?? defaultSubtitle,
      height: this.spec.height,
      minHeight: this.spec.kind === "heap" ? 260 : 210,
      maxHeight: 580,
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
        const hadCollapsed = this.collapsedIds.size > 0;
        this.collapsedIds.clear();
        this.hoveredNodeId = null;
        this.hoveredHeapIndex = null;
        this.selectedNodeId = null;
        this.selectedHeapIndex = null;
        if (this.spec.steps.length === 0) {
          this.setTraversalOrder(this.spec.traverse);
        } else {
          this.stepPlayer?.goTo(0);
        }
        if (hadCollapsed || this.svgRefs === null) {
          this.rebuildSvg(false);
        } else {
          this.applyVisualState();
        }
        this.updateActiveReadouts();
      },
      onCopyPng: this.io.onCopyPng !== undefined
        ? () => {
          void this.io.onCopyPng?.(frame.staticLayer);
        }
        : undefined,
      onExportPng: this.io.onExportPng !== undefined
        ? (opts) => {
          void this.io.onExportPng?.(frame.staticLayer, this.spec.kind, opts);
        }
        : undefined,
    });
    this.frame = frame;

    // Double-click stage restores collapsed subtrees
    this.resources.listen(frame.stage, "dblclick", () => {
      if (this.collapsedIds.size > 0) {
        this.collapsedIds.clear();
        this.rebuildSvg(false);
        this.updateActiveReadouts();
      }
    });

    // Build traversal mode pills when no custom steps are authored
    if (this.spec.steps.length === 0) {
      this.buildTraversalBar(frame.controls, locale);
    }

    // Build step player container
    const stepHost = frame.controls.createDiv({ cls: "fv-tree-step-host" });
    this.stepPlayer = createStepPlayer(stepHost, {
      steps: [],
      observeElement: frame.root,
      keyboardTarget: frame.stage,
      visibility: this.io.services.visibility,
      diagnostics: this.io.services.diagnostics,
      onStepChange: (idx) => {
        this.currentStepIndex = idx;
        this.applyVisualState();
        this.updateActiveReadouts();
      },
    });
    this.resources.add(() => {
      this.stepPlayer?.dispose();
      this.stepPlayer = null;
    });

    // Initialize steps (custom or auto-traversal)
    if (this.spec.steps.length > 0) {
      this.activeSteps = this.spec.steps;
      this.syncStepPlayer(this.currentStepIndex);
    } else if (this.traversalOrder !== "none") {
      this.setTraversalOrder(this.traversalOrder, this.currentStepIndex);
    } else {
      this.syncTraversalButtons();
    }

    this.resources.add(
      this.io.services.theme.subscribe(() => {
        this.rebuildSvg(true);
      }),
    );

    this.rebuildSvg(false);
    this.updateActiveReadouts();
  }

  dispose(): void {
    this.mounted = false;
    this.traversalButtons.clear();
    this.svgResources?.dispose();
    this.svgResources = null;
    this.svgRefs = null;
    this.resources.dispose();
    this.frame?.dispose();
    this.frame = null;
  }

  snapshot(): TreeSnapshot {
    return {
      style: this.style,
      collapsedIds: [...this.collapsedIds],
      traversalOrder: this.traversalOrder,
      stepIndex: this.stepPlayer?.getIndex() ?? this.currentStepIndex,
      selectedNodeId: this.selectedNodeId,
      selectedHeapIndex: this.selectedHeapIndex,
    };
  }

  restore(snapshot: unknown): void {
    if (typeof snapshot !== "object" || snapshot === null) return;
    const snap = snapshot as Partial<TreeSnapshot>;
    let needsRebuild = false;
    if (typeof snap.style === "string") {
      needsRebuild = needsRebuild || snap.style !== this.style;
      this.style = snap.style;
      this.frame?.setStyle(this.style);
    }
    if (Array.isArray(snap.collapsedIds)) {
      const next = new Set(snap.collapsedIds.filter((s): s is string => typeof s === "string"));
      if (next.size !== this.collapsedIds.size || [...next].some((id) => !this.collapsedIds.has(id))) {
        needsRebuild = true;
      }
      this.collapsedIds = next;
    }
    if (typeof snap.stepIndex === "number" && Number.isFinite(snap.stepIndex)) {
      this.currentStepIndex = Math.max(0, Math.trunc(snap.stepIndex));
    }
    if (snap.selectedNodeId !== undefined) {
      this.selectedNodeId = typeof snap.selectedNodeId === "string" ? snap.selectedNodeId : null;
    }
    if (snap.selectedHeapIndex !== undefined) {
      this.selectedHeapIndex = typeof snap.selectedHeapIndex === "number" && Number.isFinite(snap.selectedHeapIndex)
        ? snap.selectedHeapIndex
        : null;
    }
    if (this.spec.steps.length === 0 && typeof snap.traversalOrder === "string") {
      this.setTraversalOrder(snap.traversalOrder, this.currentStepIndex);
    } else if (this.mounted) {
      this.stepPlayer?.goTo(this.currentStepIndex);
    }
    if (this.mounted) {
      if (needsRebuild || this.svgRefs === null) {
        this.rebuildSvg(true);
      } else {
        this.applyVisualState();
      }
      this.updateActiveReadouts();
    }
  }

  private buildTraversalBar(parent: HTMLElement, locale: Locale): void {
    const row = parent.createDiv({ cls: "fv-tree-traversal-bar" });

    row.createSpan({
      cls: "fv-tree-traversal-label",
      text: locale === "en" ? "Traversal:" : "遍历演示：",
    });

    this.traversalButtons.clear();
    for (const order of TRAVERSAL_ORDERS) {
      const btn = row.createEl("button", {
        cls: "fastviz-tool-button fv-tree-traversal-pill",
        text: TRAVERSAL_LABELS[order][locale],
        attr: {
          type: "button",
          "data-order": order,
          "aria-pressed": String(order === this.traversalOrder),
        },
      });
      this.traversalButtons.set(order, btn);
      this.resources.listen(btn, "click", () => {
        this.setTraversalOrder(order);
      });
    }
  }

  private syncTraversalButtons(): void {
    for (const [order, btn] of this.traversalButtons.entries()) {
      const active = order === this.traversalOrder;
      btn.setAttribute("aria-pressed", String(active));
      if (active) btn.classList.add("is-active");
      else btn.classList.remove("is-active");
    }
  }

  private setTraversalOrder(order: TraversalOrder, initialIdx = 0): void {
    this.traversalOrder = order;
    this.syncTraversalButtons();
    if (order === "none") {
      this.activeSteps = [];
      this.currentStepIndex = 0;
      this.stepPlayer?.setSteps([], 0);
      this.applyVisualState();
      this.updateActiveReadouts();
      return;
    }
    const locale = getActiveLocale();
    this.activeSteps = generateTraversalSteps(this.spec.root, order, this.spec.isBinary, locale);
    this.currentStepIndex = Math.min(initialIdx, Math.max(0, this.activeSteps.length - 1));
    this.syncStepPlayer(this.currentStepIndex);
  }

  private syncStepPlayer(initialIdx: number): void {
    const items: StepItem[] = this.activeSteps.map((step, i) => ({
      id: step.id ?? `step-${i}`,
      title: step.title ?? "",
      caption: step.caption,
    }));
    this.stepPlayer?.setSteps(items, initialIdx);
  }

  private activeStep(): TreeStepSpec | null {
    if (this.activeSteps.length === 0) return null;
    return this.activeSteps[this.currentStepIndex] ?? null;
  }

  private rebuildSvg(preserveCamera: boolean): void {
    if (this.frame === null) return;
    const locale = getActiveLocale();
    const theme = this.io.services.theme.current;
    const palette = getSandboxStylePalette(this.style, theme);
    const layout = layoutTree(this.spec, this.collapsedIds);
    this.layout = layout;

    const refs = buildTreeSvg({
      uid: this.uid,
      spec: this.spec,
      layout,
      palette,
      locale,
      ariaLabel: this.spec.title ?? KIND_SUBTITLES[this.spec.kind][locale],
    });
    this.svgRefs = refs;
    this.bindSvgInteractions(refs);

    this.frame.mountSvg(
      refs.svg,
      {
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
        padding: 12,
      },
      preserveCamera,
    );
    this.applyVisualState();
  }

  private bindSvgInteractions(refs: TreeSvgRefs): void {
    this.svgResources?.dispose();
    const bag = new ResourceBag(this.io.services.diagnostics);
    this.svgResources = bag;

    for (const nodeRef of refs.nodeRefs.values()) {
      const { node, group } = nodeRef;
      if (node.isNullLeaf) continue;

      bag.listen(group, "mouseenter", () => {
        this.hoveredNodeId = node.id;
        this.hoveredHeapIndex = node.data.arrayIndex ?? null;
        this.applyVisualState();
        this.updateHoverReadout(node);
      });

      bag.listen(group, "mouseleave", () => {
        this.hoveredNodeId = null;
        this.hoveredHeapIndex = null;
        this.applyVisualState();
        this.updateActiveReadouts();
      });

      bag.listen(group, "click", () => {
        if (this.spec.kind === "heap") {
          // Heap nodes always sync selection by stable nodeId + 0-based arrayIndex
          if (this.selectedNodeId === node.id) {
            this.selectedNodeId = null;
            this.selectedHeapIndex = null;
          } else {
            this.selectedNodeId = node.id;
            this.selectedHeapIndex = node.data.arrayIndex ?? null;
          }
          this.applyVisualState();
          this.updateActiveReadouts();
        } else if (node.degree > 0 || node.isCollapsed) {
          if (this.collapsedIds.has(node.id)) {
            this.collapsedIds.delete(node.id);
          } else {
            this.collapsedIds.add(node.id);
          }
          // Preserve focus on the toggled node instead of losing/resetting focus to root
          this.selectedNodeId = node.id;
          this.selectedHeapIndex = node.data.arrayIndex ?? null;
          this.rebuildSvg(true);
          this.updateActiveReadouts();
        } else {
          if (this.selectedNodeId === node.id) {
            this.selectedNodeId = null;
            this.selectedHeapIndex = null;
          } else {
            this.selectedNodeId = node.id;
            this.selectedHeapIndex = node.data.arrayIndex ?? null;
          }
          this.applyVisualState();
          this.updateActiveReadouts();
        }
      });
    }

    for (const cellRef of refs.heapCellRefs.values()) {
      const { cell, group } = cellRef;

      bag.listen(group, "mouseenter", () => {
        this.hoveredHeapIndex = cell.index;
        this.hoveredNodeId = cell.nodeId;
        this.applyVisualState();
        const matchedNode = this.layout?.nodeById.get(cell.nodeId);
        if (matchedNode !== undefined) {
          this.updateHoverReadout(matchedNode);
        }
      });

      bag.listen(group, "mouseleave", () => {
        this.hoveredHeapIndex = null;
        this.hoveredNodeId = null;
        this.applyVisualState();
        this.updateActiveReadouts();
      });

      bag.listen(group, "click", () => {
        if (this.selectedHeapIndex === cell.index) {
          this.selectedHeapIndex = null;
          this.selectedNodeId = null;
        } else {
          this.selectedHeapIndex = cell.index;
          this.selectedNodeId = cell.nodeId;
        }
        this.applyVisualState();
        this.updateActiveReadouts();
      });
    }
  }

  private applyVisualState(): void {
    if (this.svgRefs === null || this.layout === null) return;
    const theme = this.io.services.theme.current;
    const palette = getSandboxStylePalette(this.style, theme);
    const focusNodeId = this.hoveredNodeId ?? this.selectedNodeId;
    const focusHeapIndex = this.hoveredHeapIndex ?? this.selectedHeapIndex;

    updateTreeVisuals({
      refs: this.svgRefs,
      layout: this.layout,
      palette,
      step: this.activeStep(),
      focusNodeId,
      focusHeapIndex,
    });
  }

  private updateActiveReadouts(): void {
    const focusId = this.hoveredNodeId ?? this.selectedNodeId;
    if (focusId !== null) {
      const node = this.layout?.nodeById.get(focusId);
      if (node !== undefined) {
        this.updateHoverReadout(node);
        return;
      }
    }
    this.updateDefaultReadouts();
  }

  private updateHoverReadout(node: PositionedTreeNode): void {
    if (this.frame === null) return;
    const isEn = getActiveLocale() === "en";
    const items: ReadoutValue[] = [
      {
        label: isEn ? "Node" : "节点",
        value: Number(node.data.label) || 0,
        formatted: node.data.label,
      },
      {
        label: isEn ? "Depth" : "深度",
        value: node.depth,
        formatted: String(node.depth),
      },
      {
        label: isEn ? "Degree" : "度数",
        value: node.degree,
        formatted: String(node.degree),
      },
      {
        label: isEn ? "Subtree" : "子树大小",
        value: node.subtreeSize,
        formatted: String(node.subtreeSize),
      },
    ];

    if (node.data.badge !== undefined) {
      items.push({
        label: isEn ? "Badge" : "标记",
        value: 0,
        formatted: node.data.badge,
      });
    }
    if (node.data.range !== undefined) {
      items.push({
        label: isEn ? "Range" : "区间",
        value: node.data.range[0],
        formatted: `[${node.data.range[0]}, ${node.data.range[1]}]`,
      });
    }
    if (node.data.color !== undefined) {
      items.push({
        label: isEn ? "Color" : "颜色",
        value: 0,
        formatted: node.data.color,
      });
    }

    if (this.spec.kind === "heap" && node.data.arrayIndex !== undefined) {
      const idx = node.data.arrayIndex;
      const step = this.activeStep();
      const valAt = (i: number): string => {
        const item = this.spec.heapItems[i];
        if (item === undefined) return "";
        return step?.values?.[item.nodeId] ?? item.label;
      };
      const n = this.spec.heapItems.length;
      const pIdx = idx > 0 ? Math.floor((idx - 1) / 2) : -1;
      const lIdx = 2 * idx + 1;
      const rIdx = 2 * idx + 2;
      items[0] = {
        label: isEn ? "Node" : "节点",
        value: Number(valAt(idx)) || 0,
        formatted: valAt(idx),
      };
      items.push({
        label: isEn ? "Index" : "下标",
        value: idx,
        formatted: `i=${idx}`,
      });
      items.push({
        label: isEn ? "Parent" : "父节点",
        value: pIdx,
        formatted: pIdx >= 0 ? `[${pIdx}]=${valAt(pIdx)}` : "—",
      });
      items.push({
        label: isEn ? "Children" : "左右子",
        value: lIdx,
        formatted: `${lIdx < n ? `[${lIdx}]=${valAt(lIdx)}` : "—"}, ${rIdx < n ? `[${rIdx}]=${valAt(rIdx)}` : "—"}`,
      });
    }

    this.frame.setReadouts(items);
  }

  private updateDefaultReadouts(): void {
    if (this.frame === null) return;
    const isEn = getActiveLocale() === "en";
    const step = this.activeStep();
    const items: ReadoutValue[] = [];

    if (step?.sequence !== undefined && step.sequence.length > 0) {
      items.push({
        label: isEn ? "Sequence" : "遍历序列",
        value: step.sequence.length,
        formatted: `[${step.sequence.join(" → ")}]`,
      });
    }

    const layout = this.layout;
    if (layout !== null) {
      const visibleCount = layout.nodes.filter((n) => !n.isNullLeaf).length;
      const maxDepth = layout.nodes.reduce((m, n) => (n.isNullLeaf ? m : Math.max(m, n.depth)), 0);
      items.push({
        label: isEn ? "Nodes" : "节点数",
        value: visibleCount,
        formatted: String(visibleCount),
      });
      items.push({
        label: isEn ? "Height" : "树高",
        value: maxDepth + 1,
        formatted: String(maxDepth + 1),
      });
    }

    this.frame.setReadouts(items);
  }
}
