import { describe, expect, it } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { FastVizError } from "../../src/core/errors";
import { setActiveLocale } from "../../src/core/i18n";
import { parseTemplateSource, type TemplateIO, type TemplateLoadContext } from "../../src/templates";
import {
  generateTraversalSteps,
  layoutTree,
  parseNodeToken,
  parseTreeSpec,
  treeTemplateFactory,
} from "../../src/templates/tree";
import { createMockDom, createMockServices, type MockDocument, type MockElement } from "../sandbox/domStub";

function createSvgCapableDom(): { doc: MockDocument; host: HTMLElement } {
  const { doc, host } = createMockDom();
  (doc as unknown as { createElementNS: (ns: string, tag: string) => MockElement }).createElementNS = (
    _ns: string,
    tag: string,
  ) => {
    const el = doc.createElement(tag);
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      origSetAttr(name, value);
      if (name === "class") el.className = value;
    };
    return el;
  };
  return { doc, host };
}

function makeCtx(partial: Partial<TemplateLoadContext>): TemplateLoadContext {
  const env = createMockServices();
  const io: TemplateIO = {
    readText: async () => "",
    services: env.services,
  };
  return {
    rawSource: partial.rawSource ?? partial.bodySource ?? "",
    bodySource: partial.bodySource ?? "",
    directive: partial.directive ?? null,
    parsedYaml: partial.parsedYaml ?? null,
    defaultTemplateId: "tree",
    io: partial.io ?? io,
  };
}

describe("fv-tree: parser, layout engine, auto-traversal & interactive view", () => {
  it("parses inline node token decorators (:R/:B, (bf=+1), [-1], *)", () => {
    expect(parseNodeToken("10:B")).toEqual({
      label: "10",
      color: "black",
      badge: undefined,
      range: undefined,
      lazy: undefined,
      highlighted: undefined,
      isTerminal: undefined,
    });
    expect(parseNodeToken("5:R*")).toMatchObject({
      label: "5",
      color: "red",
      highlighted: true,
    });
    expect(parseNodeToken("15(bf=+1)")).toMatchObject({
      label: "15",
      badge: "bf=+1",
    });
    expect(parseNodeToken("8[-1]*")).toMatchObject({
      label: "8",
      badge: "-1",
      highlighted: true,
    });
    expect(parseNodeToken("[12 | 25 | 40]")).toMatchObject({
      keys: ["12", "25", "40"],
    });
  });

  it("parses L1 LeetCode level-order array with nulls and infers rbtree when :R/:B present", () => {
    const spec = parseTreeSpec(makeCtx({
      bodySource: "[10:B, 5:R, 15:R, 3:B, 7:B, null, 18:B*]",
    }));
    expect(spec.kind).toBe("rbtree");
    expect(spec.isBinary).toBe(true);
    expect(spec.root.label).toBe("10");
    expect(spec.root.color).toBe("black");
    expect(spec.root.left?.label).toBe("5");
    expect(spec.root.left?.color).toBe("red");
    expect(spec.root.right?.label).toBe("15");
    expect(spec.root.right?.left).toBeNull();
    expect(spec.root.right?.right?.label).toBe("18");
    expect(spec.root.right?.right?.highlighted).toBe(true);
  });

  it("parses L1 indented outline with Trie edge labels (edgeLabel: nodeLabel)", () => {
    const spec = parseTreeSpec(makeCtx({
      directive: "trie",
      bodySource: [
        "root",
        "  c: c",
        "    a: ca",
        "      t: cat*",
        "      r: car*",
        "  d: d",
      ].join("\n"),
    }));
    expect(spec.kind).toBe("trie");
    expect(spec.isBinary).toBe(false);
    expect(spec.root.children).toHaveLength(2);
    expect(spec.root.children?.[0]?.edgeLabel).toBe("c");
    expect(spec.root.children?.[0]?.children?.[0]?.children?.[0]?.edgeLabel).toBe("t");
    expect(spec.root.children?.[0]?.children?.[0]?.children?.[0]?.label).toBe("cat");
  });

  it("enforces strict binary left/right offset invariant for single-child nodes", () => {
    // 10 has ONLY left child 5; 5 has ONLY right child 7; 7 has ONLY left child 6
    const spec = parseTreeSpec(makeCtx({
      directive: "bst",
      parsedYaml: {
        kind: "bst",
        root: {
          id: "n10",
          label: "10",
          left: {
            id: "n5",
            label: "5",
            right: {
              id: "n7",
              label: "7",
              left: { id: "n6", label: "6" },
            },
          },
        },
      },
    }));

    const layout = layoutTree(spec);
    const n10 = layout.nodeById.get("n10")!;
    const n5 = layout.nodeById.get("n5")!;
    const n7 = layout.nodeById.get("n7")!;
    const n6 = layout.nodeById.get("n6")!;

    expect(n5.x).toBeLessThan(n10.x - 20);
    expect(n7.x).toBeGreaterThan(n5.x + 20);
    expect(n6.x).toBeLessThan(n7.x - 20);
    expect(n5.y).toBeGreaterThan(n10.y);
    expect(n7.y).toBeGreaterThan(n5.y);
  });

  it("lays out B+Tree multi-key capsules with m+1 pointer anchors and horizontal leaf chain", () => {
    const spec = parseTreeSpec(makeCtx({
      directive: "bplustree",
      parsedYaml: {
        kind: "bplustree",
        root: {
          id: "r",
          keys: ["20", "40"],
          children: [
            { id: "l0", keys: ["5", "12"] },
            { id: "l1", keys: ["20", "30"] },
            { id: "l2", keys: ["40", "55", "70"] },
          ],
        },
      },
    }));

    expect(spec.leafChain).toBe(true);
    const layout = layoutTree(spec);
    const rootNode = layout.nodeById.get("r")!;
    expect(rootNode.shape).toBe("capsule");
    expect(rootNode.pointerAnchors).toHaveLength(3); // m=2 keys -> m+1=3 anchors
    expect(rootNode.slotDividers).toHaveLength(1);
    expect(layout.leafLinks).toHaveLength(2);
    expect(layout.leafLinks[0]?.fromId).toBe("l0");
    expect(layout.leafLinks[0]?.toId).toBe("l1");
    expect(layout.leafLinks[1]?.fromId).toBe("l1");
    expect(layout.leafLinks[1]?.toId).toBe("l2");
    expect(layout.leafLinks[0]!.x2).toBeGreaterThan(layout.leafLinks[0]!.x1);
  });

  it("supports Segment Tree auto-build and explicit range + lazy tags", () => {
    const autoSeg = parseTreeSpec(makeCtx({
      directive: "segment",
      parsedYaml: {
        kind: "segment",
        values: [2, 5, 1, 4],
      },
    }));
    expect(autoSeg.root.label).toBe("12");
    expect(autoSeg.root.range).toEqual([0, 3]);
    expect(autoSeg.root.children?.[0]?.label).toBe("7");
    expect(autoSeg.root.children?.[0]?.range).toEqual([0, 1]);

    const explicitSeg = parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "segment",
        root: {
          id: "s0",
          label: "20",
          range: [0, 3],
          lazy: "+2",
          children: [
            { id: "s1", label: "8", range: [0, 1] },
            { id: "s2", label: "12", range: [2, 3] },
          ],
        },
      },
    }));
    const layout = layoutTree(explicitSeg);
    expect(layout.nodeById.get("s0")?.shape).toBe("segment");
    expect(layout.nodeById.get("s0")?.data.lazy).toBe("+2");
  });

  it("generates exact 4-order auto-traversal sequences (pre, in, post, level)", () => {
    const spec = parseTreeSpec(makeCtx({
      bodySource: "[10, 5, 15, 3, 7, null, 18]",
    }));

    const pre = generateTraversalSteps(spec.root, "preorder", true, "en");
    const ino = generateTraversalSteps(spec.root, "inorder", true, "en");
    const post = generateTraversalSteps(spec.root, "postorder", true, "en");
    const level = generateTraversalSteps(spec.root, "levelorder", true, "en");

    expect(pre[pre.length - 1]?.sequence).toEqual(["10", "5", "3", "7", "15", "18"]);
    expect(ino[ino.length - 1]?.sequence).toEqual(["3", "5", "7", "10", "15", "18"]);
    expect(post[post.length - 1]?.sequence).toEqual(["3", "7", "5", "18", "15", "10"]);
    expect(level[level.length - 1]?.sequence).toEqual(["10", "5", "15", "3", "7", "18"]);
    expect(ino[2]?.visited).toHaveLength(2);
    expect(ino[2]?.highlight).toHaveLength(1);
  });

  it("mounts Heap dual view in DOM and cross-highlights tree node, array cell, parent & children on hover", async () => {
    setActiveLocale("zh");
    const { host } = createSvgCapableDom();
    const env = createMockServices();
    const instance = await treeTemplateFactory.loadContext!(makeCtx({
      directive: "heap",
      bodySource: "[50, 30, 40, 10, 20, 35, 25]",
      io: { readText: async () => "", services: env.services },
    }));

    instance.mount(host);
    const rootMock = host as unknown as MockElement;
    const cells = rootMock.findAll((el) => el.classList.contains("fv-tree-heap-cell"));
    expect(cells).toHaveLength(7);

    // Hover array cell index 1 (value 30 -> parent 0 (50), left 3 (10), right 4 (20))
    const cell1 = cells.find((c) => c.getAttribute("data-heap-index") === "1")!;
    cell1.dispatchEvent({ type: "mouseenter" });

    const selfTreeNodes = rootMock.findAll(
      (el) => el.classList.contains("fv-tree-node") && el.classList.contains("is-heap-self"),
    );
    const parentTreeNodes = rootMock.findAll(
      (el) => el.classList.contains("fv-tree-node") && el.classList.contains("is-heap-parent"),
    );
    const childTreeNodes = rootMock.findAll(
      (el) => el.classList.contains("fv-tree-node") && el.classList.contains("is-heap-child"),
    );
    expect(selfTreeNodes).toHaveLength(1);
    expect(selfTreeNodes[0]?.getAttribute("data-heap-index")).toBe("1");
    expect(parentTreeNodes).toHaveLength(1);
    expect(parentTreeNodes[0]?.getAttribute("data-heap-index")).toBe("0");
    expect(childTreeNodes.map((n) => n.getAttribute("data-heap-index")).sort()).toEqual(["3", "4"]);

    const readoutText = rootMock
      .findAll((el) => el.classList.contains("fastviz-readout-item"))
      .map((el) => el.children.map((c) => c.textContent).join(":"))
      .join(" | ");
    expect(readoutText).toContain("i=1");
    expect(readoutText).toContain("[0]=50");

    instance.dispose();
  });

  it("supports subtree collapse/expand on click, traversal pills, showNullLeaves, and snapshot/restore", async () => {
    const { host } = createSvgCapableDom();
    const env = createMockServices();
    const instance = await treeTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        kind: "avl",
        title: "AVL Demo",
        showNullLeaves: true,
        nodes: ["10(bf=0)", "5(bf=0)", "15(bf=+1)", "3", null, null, "18"],
      },
      io: { readText: async () => "", services: env.services },
    }));

    instance.mount(host);
    const rootMock = host as unknown as MockElement;

    // NIL leaves rendered because showNullLeaves: true
    const nilNodes = rootMock.findAll((el) => el.classList.contains("fv-tree-shape-nil"));
    expect(nilNodes.length).toBeGreaterThan(0);

    // Click root node to collapse subtree
    const treeNodesBefore = rootMock.findAll((el) => el.classList.contains("fv-tree-node") && !el.classList.contains("fv-tree-shape-nil"));
    expect(treeNodesBefore).toHaveLength(5);
    treeNodesBefore[0]!.dispatchEvent({ type: "click" });

    const collapsedNodes = rootMock.findAll((el) => el.classList.contains("is-collapsed"));
    expect(collapsedNodes).toHaveLength(1);

    // Click inorder traversal pill
    const inorderBtn = rootMock.findAll((el) => el.getAttribute("data-order") === "inorder")[0]!;
    inorderBtn.dispatchEvent({ type: "click" });

    const snap = instance.snapshot?.();
    expect(snap).toMatchObject({ traversalOrder: "inorder" });

    // Re-expand via Reset button / restore
    instance.restore?.({ style: "ocean", collapsedIds: [], traversalOrder: "preorder", stepIndex: 1 });
    const activeHalos = rootMock.findAll((el) => el.classList.contains("fv-tree-active-halo"));
    expect(activeHalos).toHaveLength(1);

    instance.dispose();
  });

  it("highlights root-to-node ancestor path on hover and supports custom steps with badges/values/edges", async () => {
    const { host } = createSvgCapableDom();
    const env = createMockServices();
    const instance = await treeTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        kind: "bst",
        root: {
          id: "r",
          label: "10",
          left: { id: "a", label: "5", left: { id: "b", label: "2" } },
          right: { id: "c", label: "15" },
        },
        steps: [
          {
            title: "Compare at root",
            caption: "Search 2 < 10 -> go left",
            highlight: ["r"],
            badges: { r: "cmp" },
          },
          {
            title: "Found target",
            highlight: ["b"],
            visited: ["r", "a"],
            edges: [["r", "a"], ["a", "b"]],
            values: { b: "2!" },
          },
        ],
      },
      io: { readText: async () => "", services: env.services },
    }));

    instance.mount(host);
    const rootMock = host as unknown as MockElement;

    // Hover leaf node 'b' -> ancestors r, a, b highlighted
    const nodeB = rootMock.findAll((el) => el.getAttribute("data-node-id") === "b")[0]!;
    nodeB.dispatchEvent({ type: "mouseenter" });
    const ancestorNodes = rootMock.findAll((el) => el.classList.contains("fv-tree-node") && el.classList.contains("is-ancestor"));
    expect(ancestorNodes.map((n) => n.getAttribute("data-node-id")).sort()).toEqual(["a", "b", "r"]);

    // Step to step 1 -> edge highlights + value override "2!"
    const nextBtn = rootMock.findAll((el) => el.tagName === "button" && el.textContent.includes("下一步"))[0]!;
    nextBtn.dispatchEvent({ type: "click" });
    const stepEdges = rootMock.findAll((el) => el.classList.contains("fv-tree-edge") && el.classList.contains("is-step-active"));
    expect(stepEdges).toHaveLength(2);
    const allTexts = rootMock.findAll((el) => el.tagName === "text").map((t) => t.textContent);
    expect(allTexts).toContain("2!");

    instance.dispose();
  });

  it("updates hover, tap-to-inspect, heap cross-highlights, and traversal steps in-place without recreating <svg>, and supports viewport pan", async () => {
    setActiveLocale("en");
    const { host } = createSvgCapableDom();
    const env = createMockServices();
    const instance = await treeTemplateFactory.loadContext!(makeCtx({
      directive: "heap",
      bodySource: "[50, 30, 40, 10, 20, 35, 25]",
      io: { readText: async () => "", services: env.services },
    }));

    instance.mount(host);
    const rootMock = host as unknown as MockElement;
    const stage = rootMock.querySelector(".fastviz-template-stage")!;
    const staticLayer = rootMock.querySelector(".fastviz-static")!;
    const initialSvg = staticLayer.querySelector("svg")!;
    const initialViewBox = initialSvg.getAttribute("viewBox")!;

    // Auto-fit viewBox includes padding (-12 -12 ...) and auto-sized stage height
    expect(initialViewBox.startsWith("-12 -12 ")).toBe(true);
    expect(stage.style.getPropertyValue("--fv-stage-height")).toMatch(/^\d+px$/);

    // 1. Hover heap cell -> updates in-place (exact same <svg> node!)
    const cell1 = rootMock.findAll((el) => el.classList.contains("fv-tree-heap-cell"))
      .find((c) => c.getAttribute("data-heap-index") === "1")!;
    cell1.dispatchEvent({ type: "mouseenter" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(rootMock.findAll((el) => el.classList.contains("is-heap-self"))).toHaveLength(2);
    cell1.dispatchEvent({ type: "mouseleave" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);

    // 2. Tap-to-inspect on heap cell (mobile-friendly click) keeps highlight & readout in-place
    cell1.dispatchEvent({ type: "click" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(rootMock.findAll((el) => el.classList.contains("is-heap-self"))).toHaveLength(2);

    // 3. Switch traversal order and advance steps -> updates in-place with same <svg>
    const preBtn = rootMock.findAll((el) => el.getAttribute("data-order") === "preorder")[0]!;
    preBtn.dispatchEvent({ type: "click" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(rootMock.findAll((el) => el.classList.contains("fv-tree-active-halo"))).toHaveLength(1);

    const nextBtn = rootMock.findAll((el) => el.tagName === "button" && el.textContent.includes("Next"))[0]!;
    nextBtn.dispatchEvent({ type: "click" });
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(rootMock.findAll((el) => el.classList.contains("fv-tree-active-halo"))).toHaveLength(1);

    // 4. Drag-pan updates viewBox via SvgViewportController without recreating <svg>
    stage.dispatchEvent({ type: "pointerdown", pointerType: "mouse", button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    stage.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 110, clientY: 90 });
    stage.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 110, clientY: 90 });
    env.flushRaf();
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(initialSvg.getAttribute("viewBox")).not.toBe(initialViewBox);

    instance.dispose();
  });

  it("S2.5a: validates binary 3rd child, n-ary 3 children, isolated nodes, cycles, multi-parent, duplicate IDs, right-only, and single node", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    // 1. Binary A -> B, C, D rejects 3rd edge conflict (YAML nodes+edges & L1 edge shorthand)
    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "B", "C", "D"],
        edges: [["A", "B"], ["A", "C"], ["A", "D"]],
      },
    }))).toThrow(/第 3 条边|edges\[2\]/);

    const parsedShort = parseTemplateSource("@tree\nA -> B\nA -> C\nA -> D", parseYaml, "tree");
    expect(() => parseTreeSpec(makeCtx({
      rawSource: parsedShort.rawSource,
      bodySource: parsedShort.bodySource,
      directive: parsedShort.directive,
      parsedYaml: parsedShort.parsedYaml,
    }))).toThrow(/第 3 条边|edges\[2\]/);

    // 2. N-ary tree preserves all 3 children B, C, D
    const narySpec = parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "nary",
        nodes: ["A", "B", "C", "D"],
        edges: [["A", "B"], ["A", "C"], ["A", "D"]],
      },
    }));
    expect(narySpec.kind).toBe("nary");
    expect(narySpec.root.id).toBe("A");
    expect(narySpec.root.children?.map((c) => c.id)).toEqual(["B", "C", "D"]);

    // 3. Declared isolated node C MUST NOT silently disappear
    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "B", "C"],
        edges: [["A", "B"]],
      },
    }))).toThrow(/C/);

    // 4. Self-loop, two parents, duplicate ID, undeclared ref, cycle, and binary left-slot conflict
    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: { kind: "binary", nodes: ["A"], edges: [["A", "A"]] },
    }))).toThrow(/自环/);

    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "B", "C"],
        edges: [["A", "C"], ["B", "C"]],
      },
    }))).toThrow(/多个父节点/);

    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "A"],
        edges: [],
      },
    }))).toThrow(/重复/);

    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "B"],
        edges: [["A", "Z"]],
      },
    }))).toThrow(/未声明.*Z/);

    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "B"],
        edges: [["A", "B"], ["B", "A"]],
      },
    }))).toThrow(/环/);

    expect(() => parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "B", "C"],
        edges: [
          { from: "A", to: "B", side: "left" },
          { from: "A", to: "C", side: "left" },
        ],
      },
    }))).toThrow(/左子节点槽位冲突/);

    // 5. Right-child-only binary tree preserves left=null, right=B
    const rightOnly = parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["A", "B"],
        edges: [{ from: "A", to: "B", side: "right" }],
      },
    }));
    expect(rightOnly.root.id).toBe("A");
    expect(rightOnly.root.left).toBeNull();
    expect(rightOnly.root.right?.id).toBe("B");

    // 6. Valid single node & same label with distinct IDs & valid implicit shorthand edges
    const single = parseTreeSpec(makeCtx({
      parsedYaml: { kind: "binary", nodes: ["A"], edges: [] },
    }));
    expect(single.root.id).toBe("A");
    expect(single.root.left).toBeNull();
    expect(single.root.right).toBeNull();

    const sameLabel = parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: [{ id: "n1", label: "5" }, { id: "n2", label: "5" }],
        edges: [["n1", "n2"]],
      },
    }));
    expect(sameLabel.root.id).toBe("n1");
    expect(sameLabel.root.label).toBe("5");
    expect(sameLabel.root.left?.id).toBe("n2");
    expect(sameLabel.root.left?.label).toBe("5");

    const okShort = parseTreeSpec(makeCtx({
      directive: "tree",
      bodySource: "A -> B\nA -> C",
    }));
    expect(okShort.root.id).toBe("A");
    expect(okShort.root.left?.id).toBe("B");
    expect(okShort.root.right?.id).toBe("C");

    // Verify FastVizError code is CONFIG_INVALID for structural rejections
    try {
      parseTreeSpec(makeCtx({ parsedYaml: { kind: "binary", nodes: ["A", "B", "C"], edges: [["A", "B"]] } }));
      throw new Error("Expected throw");
    } catch (e) {
      expect(e).toBeInstanceOf(FastVizError);
      expect((e as FastVizError).code).toBe("CONFIG_INVALID");
    }
  });

  it("S8.3a: sizes wide Chinese labels accurately, uses high-contrast RB colors & visit order badges, preserves focus across collapse/restore, and never cross-hits duplicate labels", async () => {
    // 1. Long Chinese labels get wide pills that hold full CJK width without overflow
    const zhSpec = parseTreeSpec(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: ["表达式根节点", "左侧累加子表达式", "右侧归一化因子"],
      },
    }));
    const zhLayout = layoutTree(zhSpec);
    for (const n of zhLayout.nodes) {
      expect(n.width).toBeGreaterThanOrEqual(110);
    }

    // 2. Red-Black tree: red=#b91c1c with white text, traversal visit order badge (#1) preserves red fill, focus survives collapse & snapshot/restore
    const { host } = createSvgCapableDom();
    const { services } = createMockServices();
    const rbInst = await treeTemplateFactory.loadContext!(makeCtx({
      directive: "rbtree",
      parsedYaml: {
        title: "Red-Black Tree",
        nodes: ["13:B", "8:R", "17:R", "1:B", "11:B", "15:B", "25:B"],
        traverse: "preorder",
      },
      io: { readText: async () => "", services },
    }));
    rbInst.mount(host);
    const rootMock = host as unknown as MockElement;
    // Step 1 visits red node "8" -> fill MUST remain #b91c1c, outer halo visible, visit badge "#2"
    const nextBtn = rootMock.findAll((el) =>
      el.getAttribute("data-action") === "next"
      || el.textContent === "▶"
      || Boolean(el.getAttribute("aria-label")?.includes("Next"))
      || Boolean(el.getAttribute("aria-label")?.includes("下一步")),
    );
    const stepNext = nextBtn.find((b) => (b.getAttribute("aria-label") ?? "").match(/next|下一/i));
    stepNext?.dispatchEvent({ type: "click" });
    const node8 = rootMock.findAll((el) => el.classList.contains("fv-tree-node") && el.getAttribute("data-node-id") === "n1")[0]!;
    const circle8 = node8.findAll((el) => el.tagName === "circle").find((c) => !c.classList.contains("fv-tree-halo"))!;
    expect(circle8.getAttribute("fill")).toBe("#b91c1c");
    const halo8 = node8.findAll((el) => el.classList.contains("fv-tree-halo"))[0]!;
    expect(halo8.getAttribute("visibility")).toBe("visible");

    // Collapse node n1 -> focus preserved on n1 across collapse and snapshot/restore
    node8.dispatchEvent({ type: "click" });
    const snap = rbInst.snapshot?.() as { collapsedIds: string[]; selectedNodeId?: string | null };
    expect(snap.collapsedIds).toContain("n1");
    expect(snap.selectedNodeId).toBe("n1");
    rbInst.restore?.({ ...snap, collapsedIds: [] });
    expect((rbInst.snapshot?.() as { selectedNodeId?: string | null }).selectedNodeId).toBe("n1");
    rbInst.dispose();

    // 3. Duplicate values with distinct IDs only highlight the exact targeted ID
    const { host: dupHost } = createSvgCapableDom();
    const dupInst = await treeTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        kind: "binary",
        nodes: [{ id: "a", label: "5" }, { id: "b", label: "5" }],
        edges: [["a", "b"]],
        traverse: "preorder",
      },
      io: { readText: async () => "", services },
    }));
    dupInst.mount(dupHost);
    const activeNodes = (dupHost as unknown as MockElement).findAll((el) => el.classList.contains("is-step-active"));
    expect(activeNodes).toHaveLength(1);
    expect(activeNodes[0]!.getAttribute("data-node-id")).toBe("a");
    dupInst.dispose();
  });

  it("S8.3b: maps duplicate heap values distinctly by nodeId/index and syncs tree + array cells on swap, backward step, and selection", async () => {
    const { host } = createSvgCapableDom();
    const { services } = createMockServices();
    const heapInst = await treeTemplateFactory.loadContext!(makeCtx({
      directive: "heap",
      parsedYaml: {
        nodes: ["10", "5", "5", "1"],
        steps: [
          { title: "Initial", highlight: ["h1"] },
          { title: "Swap 0 and 1", highlight: ["h0", "h1"], values: { h0: "5", h1: "10" } },
        ],
      },
      io: { readText: async () => "", services },
    }));
    heapInst.mount(host);
    const rootMock = host as unknown as MockElement;

    // Duplicate value "5" at index 1 and 2: only index 1 (h1) is step-active!
    const stepActiveCells = rootMock.findAll((el) => el.classList.contains("fv-tree-heap-cell") && el.classList.contains("is-step-active"));
    expect(stepActiveCells).toHaveLength(1);
    expect(stepActiveCells[0]!.getAttribute("data-heap-index")).toBe("1");

    // Clicking array cell [2] selects ONLY node h2 (not h1 even though both have value "5")
    const cell2 = rootMock.findAll((el) => el.classList.contains("fv-tree-heap-cell") && el.getAttribute("data-heap-index") === "2")[0]!;
    cell2.dispatchEvent({ type: "click" });
    const selfNodes = rootMock.findAll((el) => el.classList.contains("fv-tree-node") && el.classList.contains("is-heap-self"));
    expect(selfNodes).toHaveLength(1);
    expect(selfNodes[0]!.getAttribute("data-node-id")).toBe("h2");

    // Step forward to Swap -> BOTH tree node & array cell update values; step backward restores!
    heapInst.restore?.({ style: "fresh", collapsedIds: [], traversalOrder: "none", stepIndex: 1, selectedNodeId: "h2", selectedHeapIndex: 2 });
    const cell0ValAfterSwap = rootMock.findAll((el) => el.classList.contains("fv-tree-heap-cell") && el.getAttribute("data-heap-index") === "0")[0]!
      .findAll((el) => el.tagName === "text")[0]!.textContent;
    expect(cell0ValAfterSwap).toBe("5");
    heapInst.restore?.({ style: "fresh", collapsedIds: [], traversalOrder: "none", stepIndex: 0, selectedNodeId: "h2", selectedHeapIndex: 2 });
    const cell0ValRestored = rootMock.findAll((el) => el.classList.contains("fv-tree-heap-cell") && el.getAttribute("data-heap-index") === "0")[0]!
      .findAll((el) => el.tagName === "text")[0]!.textContent;
    expect(cell0ValRestored).toBe("10");

    // Clicking tree node h1 selects array cell [1] cleanly
    const node1 = rootMock.findAll((el) => el.classList.contains("fv-tree-node") && el.getAttribute("data-node-id") === "h1")[0]!;
    node1.dispatchEvent({ type: "click" });
    const selfCells = rootMock.findAll((el) => el.classList.contains("fv-tree-heap-cell") && el.classList.contains("is-heap-self"));
    expect(selfCells).toHaveLength(1);
    expect(selfCells[0]!.getAttribute("data-heap-index")).toBe("1");
    heapInst.dispose();

    // Empty heap still rejects with clear error
    expect(() => parseTreeSpec(makeCtx({ directive: "heap", parsedYaml: { nodes: [] } }))).toThrow();
  });
});
