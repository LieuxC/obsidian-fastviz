import { describe, expect, it } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { parseTemplateSource, type TemplateIO, type TemplateLoadContext } from "../../src/templates";
import {
  dsTemplateFactory,
  epsilonClosure,
  getCompiledFsm,
  layoutGraph,
  parseDsSpec,
  simulateFsm,
  simulateFsmIncremental,
  type FsmDsSpec,
  type GraphDsSpec,
} from "../../src/templates/ds";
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
    defaultTemplateId: "ds",
    io: partial.io ?? io,
  };
}

describe("fv-ds: parser, linear/hash views, deterministic graph layout & FSM simulator", () => {
  it("auto-detects fsm, graph, linked-list, array, and hash-table from L1 and YAML", () => {
    const fsm = parseDsSpec(makeCtx({
      bodySource: [
        "-> q0",
        "((q2))",
        "q0 -> q1: a",
        "q1 -> q1: b",
        "q1 -> q2: a",
        'input: "abba"',
      ].join("\n"),
    }));
    expect(fsm.type).toBe("fsm");
    if (fsm.type === "fsm") {
      expect(fsm.startState).toBe("q0");
      expect(fsm.acceptStates).toEqual(["q2"]);
      expect(fsm.input).toBe("abba");
    }

    const ll = parseDsSpec(makeCtx({ bodySource: "1 -> 2 -> 3 -> null" }));
    expect(ll.type).toBe("linked-list");
    if (ll.type === "linked-list") {
      expect(ll.nodes.map((n) => n.value)).toEqual(["1", "2", "3"]);
      expect(ll.doubly).toBe(false);
    }

    const dll = parseDsSpec(makeCtx({ bodySource: "A <-> B <-> C" }));
    expect(dll.type).toBe("linked-list");
    if (dll.type === "linked-list") {
      expect(dll.doubly).toBe(true);
    }

    const g = parseDsSpec(makeCtx({ bodySource: "A -> B: 4\nB -- C: 2\nD" }));
    expect(g.type).toBe("graph");
    if (g.type === "graph") {
      expect(g.nodes.map((n) => n.id)).toEqual(["A", "B", "C", "D"]);
      expect(g.edges).toHaveLength(2);
    }

    const arr = parseDsSpec(makeCtx({
      parsedYaml: {
        values: [2, 7, 11, 15],
        pointers: { left: 0, right: 3 },
        window: [1, 2],
      },
    }));
    expect(arr.type).toBe("array");

    const hash = parseDsSpec(makeCtx({
      parsedYaml: {
        buckets: { 0: ["k1:10", "k5:50"], 2: ["k2:20"] },
        size: 4,
      },
    }));
    expect(hash.type).toBe("hash-table");
  });

  it("renders array pointers, sliding window, and custom steps in DOM", async () => {
    const { host } = createSvgCapableDom();
    const env = createMockServices();
    const instance = await dsTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        type: "array",
        title: "Sliding Window",
        values: [4, 2, 1, 7, 8, 1],
        pointers: { L: 0, R: 2 },
        window: [0, 2],
        steps: [
          { title: "Window [0..2]", pointers: { L: 0, R: 2 }, window: [0, 2], highlight: [0, 1, 2] },
          { title: "Slide to [1..3]", pointers: { L: 1, R: 3 }, window: [1, 3], highlight: [3] },
        ],
      },
      io: { readText: async () => "", services: env.services },
    }));

    instance.mount(host);
    const rootMock = host as unknown as MockElement;

    const win0 = rootMock.findAll((el) => el.classList.contains("fv-ds-window-frame"))[0]!;
    expect(win0.getAttribute("data-window")).toBe("0-2");
    expect(rootMock.findAll((el) => el.classList.contains("fv-ds-pointer"))).toHaveLength(2);

    // Click Next step button
    const nextBtn = rootMock.findAll((el) => el.tagName === "button" && el.textContent.includes("下一步"))[0]!;
    nextBtn.dispatchEvent({ type: "click" });

    const win1 = rootMock.findAll((el) => el.classList.contains("fv-ds-window-frame"))[0]!;
    expect(win1.getAttribute("data-window")).toBe("1-3");

    instance.dispose();
  });

  it("renders linked-list (singly with NULL ground & circular with cycle arc), stack, queue, deque, and hash-table modes", async () => {
    const env = createMockServices();
    const io: TemplateIO = { readText: async () => "", services: env.services };

    // Circular linked list
    const { host: hCycle } = createSvgCapableDom();
    const cycleInst = await dsTemplateFactory.loadContext!(makeCtx({
      parsedYaml: { type: "linked-list", values: [10, 20, 30, 40], cycleTo: 1, pointers: { head: 0, slow: 1, fast: 3 } },
      io,
    }));
    cycleInst.mount(hCycle);
    const cycleRoot = hCycle as unknown as MockElement;
    expect(cycleRoot.findAll((el) => el.classList.contains("fv-ds-ll-cycle"))).toHaveLength(1);
    cycleInst.dispose();

    // Singly linked list with NULL ground
    const { host: hNull } = createSvgCapableDom();
    const nullInst = await dsTemplateFactory.loadContext!(makeCtx({ bodySource: "1 -> 2 -> 3", io }));
    nullInst.mount(hNull);
    expect((hNull as unknown as MockElement).findAll((el) => el.classList.contains("fv-ds-null-ground")).length).toBeGreaterThan(0);
    nullInst.dispose();

    // Stack, Queue, Deque
    for (const kind of ["stack", "queue", "deque"] as const) {
      const { host } = createSvgCapableDom();
      const inst = await dsTemplateFactory.loadContext!(makeCtx({
        directive: kind,
        bodySource: "[A, B, C]",
        io,
      }));
      inst.mount(host);
      expect((host as unknown as MockElement).findAll((el) => el.classList.contains(`fv-ds-${kind}`))).toHaveLength(1);
      inst.dispose();
    }

    // Hash table chaining & probing
    const { host: hChain } = createSvgCapableDom();
    const chainInst = await dsTemplateFactory.loadContext!(makeCtx({
      parsedYaml: { type: "hash-table", mode: "chaining", size: 4, entries: ["apple:1", "banana:2", "cherry:3"] },
      io,
    }));
    chainInst.mount(hChain);
    expect((hChain as unknown as MockElement).findAll((el) => el.classList.contains("fv-ds-hash-chaining"))).toHaveLength(1);
    chainInst.dispose();

    const { host: hProbe } = createSvgCapableDom();
    const probeInst = await dsTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        type: "hash-table",
        mode: "probing",
        size: 5,
        buckets: [["10"], ["15"], [], ["23"], []],
        probes: [{ from: 0, to: 1 }, { from: 1, to: 2 }],
      },
      io,
    }));
    probeInst.mount(hProbe);
    expect((hProbe as unknown as MockElement).findAll((el) => el.classList.contains("fv-ds-probe-arc"))).toHaveLength(2);
    probeInst.dispose();
  });

  it("computes deterministic Sugiyama (DAG/FSM) and seeded Fruchterman-Reingold (undirected/cyclic) layouts with curved bidirectional & self-loop arcs", () => {
    // 1. DAG -> Sugiyama left-to-right
    const dagSpec = parseDsSpec(makeCtx({
      bodySource: "S -> A\nS -> B\nA -> T\nB -> T",
    })) as GraphDsSpec;
    const dagLayout = layoutGraph({
      nodes: dagSpec.nodes,
      edges: dagSpec.edges,
      directed: true,
      mode: "auto",
    });
    expect(dagLayout.algorithm).toBe("sugiyama");
    const sNode = dagLayout.nodeById.get("S")!;
    const aNode = dagLayout.nodeById.get("A")!;
    const tNode = dagLayout.nodeById.get("T")!;
    expect(sNode.x).toBeLessThan(aNode.x);
    expect(aNode.x).toBeLessThan(tNode.x);

    // 2. Undirected / cyclic graph -> deterministic Fruchterman-Reingold
    const cycSpec = parseDsSpec(makeCtx({
      bodySource: "A -- B: 3\nB -- C: 5\nC -- D: 2\nD -- A: 1\nA -- C: 4",
    })) as GraphDsSpec;
    const fr1 = layoutGraph({ nodes: cycSpec.nodes, edges: cycSpec.edges, directed: false, mode: "auto" });
    const fr2 = layoutGraph({ nodes: cycSpec.nodes, edges: cycSpec.edges, directed: false, mode: "auto" });
    expect(fr1.algorithm).toBe("force");
    expect(fr1.nodes.map((n) => [n.id, n.x, n.y])).toEqual(fr2.nodes.map((n) => [n.id, n.x, n.y]));

    // Ensure no two nodes overlap
    for (let i = 0; i < fr1.nodes.length; i += 1) {
      for (let j = i + 1; j < fr1.nodes.length; j += 1) {
        const d = Math.hypot(fr1.nodes[i]!.x - fr1.nodes[j]!.x, fr1.nodes[i]!.y - fr1.nodes[j]!.y);
        expect(d).toBeGreaterThanOrEqual(fr1.nodes[i]!.radius * 2);
      }
    }

    // 3. Bidirectional edges & self-loop produce curved Q / C SVG paths
    const biSpec = parseDsSpec(makeCtx({
      bodySource: "A -> B: fwd\nB -> A: bwd\nA -> A: loop",
    })) as GraphDsSpec;
    const biLayout = layoutGraph({ nodes: biSpec.nodes, edges: biSpec.edges, directed: true });
    const fwdEdge = biLayout.edges.find((e) => e.from === "A" && e.to === "B")!;
    const bwdEdge = biLayout.edges.find((e) => e.from === "B" && e.to === "A")!;
    const loopEdge = biLayout.edges.find((e) => e.from === "A" && e.to === "A")!;
    expect(fwdEdge.pathD).toContain("Q ");
    expect(bwdEdge.pathD).toContain("Q ");
    expect(loopEdge.isSelfLoop).toBe(true);
    expect(loopEdge.pathD).toContain("C ");
  });

  it("simulates DFA acceptance, rejection, and dead transitions accurately", () => {
    // Accepts strings starting with 'a', followed by zero or more 'b', ending with 'a' (a b* a)
    const spec = parseDsSpec(makeCtx({
      directive: "fsm",
      bodySource: [
        "-> q0",
        "((q2))",
        "q0 -> q1: a",
        "q1 -> q1: b",
        "q1 -> q2: a",
      ].join("\n"),
    })) as FsmDsSpec;

    const ok = simulateFsm(spec, "abba", "en");
    expect(ok.accepted).toBe(true);
    expect(ok.finalStates).toEqual(["q2"]);
    expect(ok.steps).toHaveLength(5); // initial + 4 chars
    expect(ok.steps[4]?.verdict).toBe("accepted");

    const bad = simulateFsm(spec, "abb", "en");
    expect(bad.accepted).toBe(false);
    expect(bad.finalStates).toEqual(["q1"]);
    expect(bad.steps[3]?.verdict).toBe("rejected");

    const dead = simulateFsm(spec, "ba", "en");
    expect(dead.accepted).toBe(false);
    expect(dead.finalStates).toEqual([]);
  });

  it("simulates ε-NFA with epsilon-closure subset construction and empty string acceptance", () => {
    // ε-NFA for (a|b)* with ε-bridges: q0 --ε--> q1, q1 --a--> q1, q1 --b--> q2, q2 --ε--> q3 (accept), q0 --ε--> q3
    const spec = parseDsSpec(makeCtx({
      directive: "fsm",
      bodySource: [
        "-> q0",
        "((q3))",
        "q0 -> q1: eps",
        "q0 -> q3: ε",
        "q1 -> q1: a",
        "q1 -> q2: b",
        "q2 -> q3: eps",
        "q1 -> q3: a",
      ].join("\n"),
    })) as FsmDsSpec;

    const closure = epsilonClosure(["q0"], spec.edges);
    expect([...closure.states].sort()).toEqual(["q0", "q1", "q3"]);

    // Empty string accepted immediately via ε-closure
    const emptyRes = simulateFsm(spec, "", "en");
    expect(emptyRes.accepted).toBe(true);
    expect(emptyRes.steps).toHaveLength(1);
    expect(emptyRes.steps[0]?.verdict).toBe("accepted");

    // Nondeterministic branching on 'a' reaches both {q1, q3}
    const simA = simulateFsm(spec, "a", "en");
    expect(simA.accepted).toBe(true);
    expect(simA.finalStates).toEqual(["q1", "q3"]);

    // 'aab' transitions q1 -> q2 -> ε-closure q3 (accepted)
    const simAAB = simulateFsm(spec, "aab", "en");
    expect(simAAB.accepted).toBe(true);
    expect(simAAB.finalStates).toEqual(["q2", "q3"]);

    // 'abb' has no outgoing edge from {q2, q3} on second 'b' -> rejected
    const simABB = simulateFsm(spec, "abb", "en");
    expect(simABB.accepted).toBe(false);
  });

  it("mounts interactive FSM DOM with live test-string input box, accept double-rings, and ACCEPTED/REJECTED badge", async () => {
    const { host } = createSvgCapableDom();
    const env = createMockServices();
    const instance = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "fsm",
      bodySource: [
        "-> q0",
        "((q2))",
        "q0 -> q1: a",
        "q1 -> q1: b",
        "q1 -> q2: a",
        'input: "aa"',
      ].join("\n"),
      io: { readText: async () => "", services: env.services },
    }));

    instance.mount(host);
    const rootMock = host as unknown as MockElement;

    // Double-ring circle for accept state q2
    expect(rootMock.findAll((el) => el.classList.contains("fv-fsm-accept-ring"))).toHaveLength(1);
    // Start entry arrow
    expect(rootMock.findAll((el) => el.classList.contains("fv-fsm-start-arrow"))).toHaveLength(1);

    // Advance to final step of "aa" (step 0 -> step 1 -> step 2)
    const nextBtn = rootMock.findAll((el) => el.tagName === "button" && el.textContent.includes("下一步"))[0]!;
    nextBtn.dispatchEvent({ type: "click" });
    nextBtn.dispatchEvent({ type: "click" });

    const acceptedBadge = rootMock.findAll((el) => el.classList.contains("fv-fsm-verdict"))[0]!;
    expect(acceptedBadge.getAttribute("data-verdict")).toBe("accepted");

    // Change test input interactively to "ab" -> should re-simulate and reject at final step
    const inputEl = rootMock.findAll((el) => el.classList.contains("fv-ds-fsm-input"))[0]!;
    inputEl.value = "ab";
    inputEl.dispatchEvent({ type: "input" });

    nextBtn.dispatchEvent({ type: "click" });
    nextBtn.dispatchEvent({ type: "click" });
    const rejectedBadge = rootMock.findAll((el) => el.classList.contains("fv-fsm-verdict"))[0]!;
    expect(rejectedBadge.getAttribute("data-verdict")).toBe("rejected");

    // Snapshot & restore preserves fsmInput
    expect(instance.snapshot?.()).toMatchObject({ fsmInput: "ab" });
    instance.dispose();
  });

  it("renders 2D array grid and graph custom algorithm steps", async () => {
    const env = createMockServices();
    const io: TemplateIO = { readText: async () => "", services: env.services };

    const { host: h2d } = createSvgCapableDom();
    const arr2d = await dsTemplateFactory.loadContext!(makeCtx({
      bodySource: "[[1, 2, 3], [4, 5, 6]]",
      io,
    }));
    arr2d.mount(h2d);
    expect((h2d as unknown as MockElement).findAll((el) => el.classList.contains("fv-ds-cell"))).toHaveLength(6);
    arr2d.dispose();

    const { host: hGraph } = createSvgCapableDom();
    const gInst = await dsTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        type: "graph",
        nodes: ["A", "B", "C"],
        edges: [["A", "B", "4"], ["B", "C", "2"]],
        steps: [
          { title: "Start at A", highlight: ["A"] },
          { title: "Relax A->B", highlight: ["B"], visited: ["A"], edges: [["A", "B"]] },
        ],
      },
      io,
    }));
    gInst.mount(hGraph);
    const gRoot = hGraph as unknown as MockElement;
    const nextBtn = gRoot.findAll((el) => el.tagName === "button" && el.textContent.includes("下一步"))[0]!;
    nextBtn.dispatchEvent({ type: "click" });
    expect(gRoot.findAll((el) => el.classList.contains("fv-ds-graph-edge") && el.classList.contains("is-active"))).toHaveLength(1);
    expect(gRoot.findAll((el) => el.classList.contains("fv-ds-graph-node") && el.classList.contains("is-visited"))).toHaveLength(1);
    gInst.dispose();
  });

  it("updates FSM & Graph steps in-place without recreating <svg>, supports viewport pan & tap-to-inspect, and prevents pointer/probe clipping", async () => {
    const env = createMockServices();
    const io: TemplateIO = { readText: async () => "", services: env.services };

    // 1. FSM in-place stepping + viewport auto-fit & drag-pan + tap-to-inspect
    const { host: hFsm } = createSvgCapableDom();
    const fsmInst = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "fsm",
      bodySource: [
        "-> q0",
        "((q2))",
        "q0 -> q1: a",
        "q1 -> q1: b",
        "q1 -> q2: a",
        'input: "abba"',
      ].join("\n"),
      io,
    }));
    fsmInst.mount(hFsm);
    const fsmRoot = hFsm as unknown as MockElement;
    const stage = fsmRoot.querySelector(".fastviz-template-stage")!;
    const staticLayer = fsmRoot.querySelector(".fastviz-static")!;
    const initialSvg = staticLayer.querySelector("svg")!;
    const initialViewBox = initialSvg.getAttribute("viewBox")!;

    expect(initialViewBox.startsWith("-14 -14 ")).toBe(true);
    expect(stage.style.getPropertyValue("--fv-stage-height")).toMatch(/^\d+px$/);

    // Step through entire "abba" input -> exact same <svg> element preserved every step!
    const nextBtn = fsmRoot.findAll((el) => el.tagName === "button" && (el.textContent.includes("下一步") || el.textContent.includes("Next")))[0]!;
    for (let s = 0; s < 4; s += 1) {
      nextBtn.dispatchEvent({ type: "click" });
      expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    }
    expect(fsmRoot.findAll((el) => el.classList.contains("fv-fsm-verdict"))[0]?.getAttribute("data-verdict")).toBe("accepted");

    // Tap-to-inspect an FSM state node updates readout bar
    const q2Node = initialSvg.findAll((el) => el.getAttribute("data-node-id") === "q2")[0]!;
    q2Node.dispatchEvent({ type: "click" });
    const readoutVals = fsmRoot.findAll((el) => el.classList.contains("fastviz-readout-value")).map((e) => e.textContent);
    expect(readoutVals).toContain("q2");

    // Drag-pan updates viewBox without recreating <svg>
    stage.dispatchEvent({ type: "pointerdown", pointerType: "mouse", button: 0, pointerId: 1, clientX: 80, clientY: 80 });
    stage.dispatchEvent({ type: "pointermove", pointerType: "mouse", pointerId: 1, clientX: 150, clientY: 110 });
    stage.dispatchEvent({ type: "pointerup", pointerType: "mouse", pointerId: 1, clientX: 150, clientY: 110 });
    env.flushRaf();
    expect(staticLayer.querySelector("svg")).toBe(initialSvg);
    expect(initialSvg.getAttribute("viewBox")).not.toBe(initialViewBox);
    fsmInst.dispose();

    // 2. Stacked array pointers (3 pointers on same index) never have negative y coordinates
    const { host: hArr } = createSvgCapableDom();
    const arrInst = await dsTemplateFactory.loadContext!(makeCtx({
      parsedYaml: {
        type: "array",
        values: [1, 2, 3, 4],
        pointers: { i: 0, j: 0, k: 0 },
      },
      io,
    }));
    arrInst.mount(hArr);
    const ptrRects = (hArr as unknown as MockElement)
      .findAll((el) => el.classList.contains("fv-ds-pointer"))
      .flatMap((g) => g.findAll((c) => c.tagName === "rect"));
    expect(ptrRects).toHaveLength(3);
    for (const r of ptrRects) {
      expect(Number(r.getAttribute("y"))).toBeGreaterThanOrEqual(4);
    }
    arrInst.dispose();
  });

  it("S2.1a: routes @graph labeled edge shorthand to parseGraphOrFsmText and matches YAML edges identically", async () => {
    const { parseYaml } = await createRealYamlHelpers();

    const shorthandSrc = ["@graph", "A -> B: foo", "B -> C: bar"].join("\n");
    const yamlSrc = ["@graph", "edges: [[A, B, foo], [B, C, bar]]"].join("\n");

    const parsedShort = parseTemplateSource(shorthandSrc, parseYaml, "ds");
    expect(parsedShort.templateId).toBe("ds");
    expect(parsedShort.directive).toBe("graph");
    expect(parsedShort.parsedYaml).toBeNull();
    const specShort = parseDsSpec(makeCtx({
      rawSource: parsedShort.rawSource,
      bodySource: parsedShort.bodySource,
      directive: parsedShort.directive,
      parsedYaml: parsedShort.parsedYaml,
    })) as GraphDsSpec;

    const parsedYamlRes = parseTemplateSource(yamlSrc, parseYaml, "ds");
    expect(parsedYamlRes.templateId).toBe("ds");
    expect(parsedYamlRes.parsedYaml).not.toBeNull();
    const specYaml = parseDsSpec(makeCtx({
      rawSource: parsedYamlRes.rawSource,
      bodySource: parsedYamlRes.bodySource,
      directive: parsedYamlRes.directive,
      parsedYaml: parsedYamlRes.parsedYaml,
    })) as GraphDsSpec;

    expect(specShort.type).toBe("graph");
    expect(specShort.nodes.map((n) => n.id)).toEqual(["A", "B", "C"]);
    expect(specShort.edges).toHaveLength(2);
    expect(specShort.edges.map((e) => ({
      from: e.from,
      to: e.to,
      label: e.label,
      weight: e.weight,
      directed: e.directed,
    }))).toEqual([
      { from: "A", to: "B", label: "foo", weight: "foo", directed: true },
      { from: "B", to: "C", label: "bar", weight: "bar", directed: true },
    ]);

    // Must match YAML edges in nodes, direction, order, and labels
    expect(specShort.nodes).toEqual(specYaml.nodes);
    expect(specShort.edges).toEqual(specYaml.edges);
    expect(specShort.directed).toBe(specYaml.directed);

    // Adjacent boundary: edge label itself containing a colon + undirected edge + isolated node
    const colonLabelSrc = ["@graph", "A -> B: k:v", "B -- C: 5", "D"].join("\n");
    const parsedColon = parseTemplateSource(colonLabelSrc, parseYaml, "ds");
    expect(parsedColon.parsedYaml).toBeNull();
    const specColon = parseDsSpec(makeCtx({
      rawSource: parsedColon.rawSource,
      bodySource: parsedColon.bodySource,
      directive: parsedColon.directive,
      parsedYaml: parsedColon.parsedYaml,
    })) as GraphDsSpec;
    expect(specColon.nodes.map((n) => n.id)).toEqual(["A", "B", "C", "D"]);
    expect(specColon.edges[0]?.label).toBe("k:v");
    expect(specColon.edges[0]?.directed).toBe(true);
    expect(specColon.edges[1]?.directed).toBe(false);
    expect(specColon.edges[1]?.label).toBe("5");

    // Valid YAML with block scalar containing arrow-like text stays on YAML branch
    const blockScalarYaml = [
      "@graph",
      "title: |",
      "  A -> B: foo",
      "edges: [[A, B, foo]]",
    ].join("\n");
    const parsedBlock = parseTemplateSource(blockScalarYaml, parseYaml, "ds");
    expect(parsedBlock.parsedYaml).not.toBeNull();
    const specBlock = parseDsSpec(makeCtx({
      rawSource: parsedBlock.rawSource,
      bodySource: parsedBlock.bodySource,
      directive: parsedBlock.directive,
      parsedYaml: parsedBlock.parsedYaml,
    })) as GraphDsSpec;
    expect(specBlock.title).toBe("A -> B: foo");
    expect(specBlock.edges).toHaveLength(1);

    // Mixed YAML + shorthand must reject with explicit guidance
    const mixedSrc = ["@graph", "nodes: [A, B, C]", "A -> B: foo"].join("\n");
    expect(() => parseTemplateSource(mixedSrc, parseYaml, "ds")).toThrow(/混写|edges:/);

    // Broken YAML must NOT silently fall back to shorthand
    const brokenYaml = ["@graph", "edges: ["].join("\n");
    expect(() => parseTemplateSource(brokenYaml, parseYaml, "ds")).toThrow(/YAML/);
  });

  it("S2.5b: validates hash bucket keys, duplicates, and 32-bucket capacity before allocation", () => {
    // size 5: key 4 succeeds with empty buckets preserved and collision chain order intact
    const ok4 = parseDsSpec(makeCtx({
      directive: "hash",
      parsedYaml: {
        size: 5,
        buckets: { 0: ["k1:10", "k2:20"], 4: ["k4:40"] },
      },
    }));
    expect(ok4.type).toBe("hash-table");
    if (ok4.type === "hash-table") {
      expect(ok4.size).toBe(5);
      expect(ok4.buckets).toHaveLength(5);
      expect(ok4.buckets[0]).toEqual([{ key: "k1", value: "10" }, { key: "k2", value: "20" }]);
      expect(ok4.buckets[1]).toEqual([]);
      expect(ok4.buckets[4]).toEqual([{ key: "k4", value: "40" }]);
    }

    // size 5: keys 5, 40, -1, 1.5, huge key 100000000000000000000 all rejected before allocation
    for (const badBuckets of [
      { 5: ["k"] },
      { 40: ["k"] },
      { "-1": ["k"] },
      { "1.5": ["k"] },
      { "100000000000000000000": ["k"] },
      { abc: ["k"] },
    ]) {
      expect(() => parseDsSpec(makeCtx({
        directive: "hash",
        parsedYaml: { size: 5, buckets: badBuckets },
      }))).toThrow();
    }

    // Normalized duplicate bucket keys ("0" and "00") rejected
    expect(() => parseDsSpec(makeCtx({
      directive: "hash",
      parsedYaml: { size: 5, buckets: { "0": ["a"], "00": ["b"] } },
    }))).toThrow(/冲突|重复/);

    // Omitting size: max key 31 succeeds (size 32), key 32 rejected, empty {} keeps default 5
    const max31 = parseDsSpec(makeCtx({
      directive: "hash",
      parsedYaml: { buckets: { 31: ["last:31"] } },
    }));
    expect(max31.type).toBe("hash-table");
    if (max31.type === "hash-table") {
      expect(max31.size).toBe(32);
      expect(max31.buckets).toHaveLength(32);
      expect(max31.buckets[31]).toEqual([{ key: "last", value: "31" }]);
    }

    expect(() => parseDsSpec(makeCtx({
      directive: "hash",
      parsedYaml: { buckets: { 32: ["overflow"] } },
    }))).toThrow(/32/);

    const emptyMap = parseDsSpec(makeCtx({
      directive: "hash",
      parsedYaml: { buckets: {} },
    }));
    expect(emptyMap.type).toBe("hash-table");
    if (emptyMap.type === "hash-table") {
      expect(emptyMap.size).toBe(5);
      expect(emptyMap.buckets).toHaveLength(5);
    }

    // Array buckets exceeding size or 32 rejected
    expect(() => parseDsSpec(makeCtx({
      directive: "hash",
      parsedYaml: { size: 3, buckets: [[1], [2], [3], [4]] },
    }))).toThrow(/size/);
    expect(() => parseDsSpec(makeCtx({
      directive: "hash",
      parsedYaml: { buckets: Array.from({ length: 33 }, () => []) },
    }))).toThrow(/32/);
  });

  it("S8.4a–S8.4d: verifies array pointers/window, stack/queue empty-single-full-wrap states, linked-list boundary anchors & isolated marker IDs, and 32-bucket hash chaining", async () => {
    // S8.4a: Array with duplicate values, stacked pointers at same index, window to tail, and long labels
    const { host: arrHost } = createSvgCapableDom();
    const arrInst = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "array",
      parsedYaml: {
        values: [42, 42, 102400, 999999],
        pointers: { left: 1, right: 1 },
        window: [2, 3],
        highlight: [1],
      },
    }));
    arrInst.mount(arrHost);
    const ah = arrHost as unknown as MockElement;
    const ptrs = ah.findAll((el) => el.classList.contains("fv-ds-pointer"));
    expect(ptrs).toHaveLength(2);
    expect(ptrs.map((p) => p.getAttribute("data-stack-level"))).toEqual(["0", "1"]);
    expect(ah.findAll((el) => el.classList.contains("fv-ds-window-label"))[0]?.textContent).toBe("[2..3]");
    // Click cell index 2 hits exact index a[2]
    const cell2 = ah.findAll((el) => el.classList.contains("fv-ds-cell") && el.getAttribute("data-index") === "2")[0]!;
    cell2.dispatchEvent({ type: "click" });
    expect(ah.findAll((el) => el.classList.contains("fastviz-readout-label"))[0]?.textContent).toBe("a[2]");
    arrInst.dispose();

    // S8.4b: Empty stack (no pop/top arrows), single-element queue (front=rear), full stack (no push arrow), circular queue wrap
    const { host: emptyStackHost } = createSvgCapableDom();
    const emptyStack = await dsTemplateFactory.loadContext!(makeCtx({ directive: "stack", parsedYaml: { items: [] } }));
    emptyStack.mount(emptyStackHost);
    const esh = emptyStackHost as unknown as MockElement;
    expect(esh.findAll((el) => el.getAttribute("data-ds-state") === "empty")).toHaveLength(1);
    expect(esh.findAll((el) => el.classList.contains("fv-ds-top-arrow"))).toHaveLength(0);
    emptyStack.dispose();

    const { host: singleQHost } = createSvgCapableDom();
    const singleQ = await dsTemplateFactory.loadContext!(makeCtx({ directive: "queue", parsedYaml: { items: ["A"] } }));
    singleQ.mount(singleQHost);
    const sqh = singleQHost as unknown as MockElement;
    expect(sqh.findAll((el) => el.classList.contains("fv-ds-front-label"))[0]?.textContent).toBe("front=rear [0]");
    expect(sqh.findAll((el) => el.classList.contains("fv-ds-rear-label"))).toHaveLength(0);
    singleQ.dispose();

    const { host: wrapQHost } = createSvgCapableDom();
    const wrapQ = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "queue",
      parsedYaml: {
        items: ["x", "y", "z", "w"],
        capacity: 4,
        steps: [{ title: "wrap", pointers: { front: 3, rear: 1 } }],
      },
    }));
    wrapQ.mount(wrapQHost);
    const wqh = wrapQHost as unknown as MockElement;
    expect(wqh.findAll((el) => el.getAttribute("data-ds-state") === "full")).toHaveLength(1);
    expect(wqh.findAll((el) => el.classList.contains("fv-ds-queue-wrap"))).toHaveLength(1);
    wrapQ.dispose();

    // S8.4c: Two identical circular linked lists mounted simultaneously use distinct SVG marker IDs & cycle label
    const { host: llHost1 } = createSvgCapableDom();
    const { host: llHost2 } = createSvgCapableDom();
    const ll1 = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "linked-list",
      parsedYaml: { nodes: ["alpha", "beta", "gamma"], cycleTo: 1 },
    }));
    const ll2 = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "linked-list",
      parsedYaml: { nodes: ["alpha", "beta", "gamma"], cycleTo: 1 },
    }));
    ll1.mount(llHost1);
    ll2.mount(llHost2);
    const m1 = (llHost1 as unknown as MockElement).findAll((el) => el.tagName === "marker")[0]?.getAttribute("id");
    const m2 = (llHost2 as unknown as MockElement).findAll((el) => el.tagName === "marker")[0]?.getAttribute("id");
    expect(m1).toBeTruthy();
    expect(m2).toBeTruthy();
    expect(m1).not.toBe(m2);
    expect((llHost1 as unknown as MockElement).findAll((el) => el.classList.contains("fv-ds-ll-cycle-label"))[0]?.textContent).toBe("cycle → #1");
    ll1.dispose();
    ll2.dispose();

    // S8.4d: 32 buckets with first/last buckets, multi-element collision chain, long key traceable to bucket
    const { host: hashHost } = createSvgCapableDom();
    const hashInst = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "hash",
      parsedYaml: {
        size: 32,
        buckets: {
          0: ["firstKey:1"],
          31: ["k1:v1", "k2:v2", "very_long_collision_key:999"],
        },
        highlight: ["very_long_collision_key"],
      },
    }));
    hashInst.mount(hashHost);
    const hh = hashHost as unknown as MockElement;
    expect(hh.findAll((el) => el.classList.contains("fv-ds-hash-bucket"))).toHaveLength(32);
    const tailEntry = hh.findAll((el) => el.classList.contains("fv-ds-hash-entry") && el.getAttribute("data-bucket") === "31" && el.getAttribute("data-chain-index") === "2")[0]!;
    expect(tailEntry.classList.contains("is-highlighted")).toBe(true);
    tailEntry.dispatchEvent({ type: "click" });
    expect(hh.findAll((el) => el.classList.contains("fastviz-readout-label"))[0]?.textContent).toBe("bucket[31] #2");
    expect(hh.findAll((el) => el.classList.contains("fastviz-readout-value"))[0]?.textContent).toBe("very_long_collision_key: 999");
    hashInst.dispose();
  });

  it("S8.5a–S8.5b: supports node drag with live edge/label recompute, unique marker IDs across instances, single out-of-canvas FSM verdict, and tape rejection/epsilon feedback", async () => {
    // S8.5a: Parallel + bidirectional + self-loop graph with node drag recomputing connected edge path & label
    const { host: g1Host } = createSvgCapableDom();
    const { host: g2Host } = createSvgCapableDom();
    const graphCfg = {
      directive: "graph",
      parsedYaml: {
        directed: true,
        nodes: ["A", "B"],
        edges: [
          { from: "A", to: "B", label: "e1" },
          { from: "A", to: "B", label: "e2" },
          { from: "B", to: "A", label: "back" },
          { from: "A", to: "A", label: "loop" },
        ],
        highlightEdges: [["A", "B"]],
      },
    };
    const g1 = await dsTemplateFactory.loadContext!(makeCtx(graphCfg));
    const g2 = await dsTemplateFactory.loadContext!(makeCtx(graphCfg));
    g1.mount(g1Host);
    g2.mount(g2Host);
    const gh1 = g1Host as unknown as MockElement;
    const gh2 = g2Host as unknown as MockElement;

    // Two instances use unique SVG marker IDs
    const g1Marker = gh1.findAll((el) => el.tagName === "marker")[0]?.getAttribute("id");
    const g2Marker = gh2.findAll((el) => el.tagName === "marker")[0]?.getAttribute("id");
    expect(g1Marker).toBeTruthy();
    expect(g1Marker).not.toBe(g2Marker);

    // Active edge has extra dash style and is placed in activeEdgesGroup above inactive edges
    const activeEdgeEl = gh1.findAll((el) => el.classList.contains("fv-ds-graph-edge") && el.classList.contains("is-active"))[0]!;
    expect(activeEdgeEl.getAttribute("stroke-dasharray")).toBe("8 3");

    // Drag node A -> connected edge path updates dynamically
    const edgeBeforeDrag = activeEdgeEl.getAttribute("d");
    const nodeA = gh1.findAll((el) => el.classList.contains("fv-ds-graph-node") && el.getAttribute("data-node-id") === "A")[0]!;
    nodeA.dispatchEvent({ type: "pointerdown", button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    nodeA.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 110, clientY: 85 });
    nodeA.dispatchEvent({ type: "pointerup", pointerId: 1, clientX: 110, clientY: 85 });
    expect(activeEdgeEl.getAttribute("d")).not.toBe(edgeBeforeDrag);
    g1.dispose();
    g2.dispose();

    // S8.5b: Single out-of-canvas verdict (NEVER inside <svg>), RUNNING on initial step (not prematurely ACCEPTED), empty string & rejection tape feedback
    const { host: fsmHost } = createSvgCapableDom();
    const fsmInst = await dsTemplateFactory.loadContext!(makeCtx({
      directive: "fsm",
      bodySource: [
        "-> ((q0))",
        "q0 -> q1: a",
        "q1 -> q0: a",
        "q0 -> q0: b",
        "q1 -> q1: b",
        'input: "abba"',
      ].join("\n"),
    }));
    fsmInst.mount(fsmHost);
    const fh = fsmHost as unknown as MockElement;
    // Verdict lives OUTSIDE <svg> and there is strictly ONE verdict badge
    const svgEl = fh.findAll((el) => el.tagName === "svg")[0]!;
    expect(svgEl.findAll((el) => el.classList.contains("fv-fsm-verdict"))).toHaveLength(0);
    const verdicts = fh.findAll((el) => el.classList.contains("fv-fsm-verdict"));
    expect(verdicts).toHaveLength(1);
    // On Step 0 of "abba" (even though q0 is an accept state!), whole-string verdict MUST be "running", NOT "accepted"!
    expect(verdicts[0]!.getAttribute("data-verdict")).toBe("running");

    // Empty string "" marks ε (empty/空串) and accepts immediately
    const inputEl = fh.findAll((el) => el.classList.contains("fv-ds-fsm-input"))[0]!;
    inputEl.value = "";
    inputEl.dispatchEvent({ type: "input" });
    expect(fh.findAll((el) => el.classList.contains("fv-ds-tape-char") && el.classList.contains("is-empty"))[0]?.textContent).toContain("ε");
    expect(verdicts[0]!.getAttribute("data-verdict")).toBe("accepted");

    // Rejected string "a" -> final step marks rejected on tape & verdict
    inputEl.value = "a";
    inputEl.dispatchEvent({ type: "input" });
    const nextBtn = fh.findAll((el) => el.tagName === "button" && (el.textContent.includes("下一步") || el.textContent.includes("Next")))[0]!;
    nextBtn.dispatchEvent({ type: "click" });
    expect(verdicts[0]!.getAttribute("data-verdict")).toBe("rejected");
    expect(fh.findAll((el) => el.classList.contains("fv-ds-tape-char") && el.classList.contains("is-rejected"))).toHaveLength(1);
    fsmInst.dispose();
  });

  it("S9.4a & S9.4b: precompiles transitions once, handles ε-cycles, parallel edges, Chinese/emoji, and incremental edits identically", () => {
    const spec: FsmDsSpec = {
      type: "fsm",
      title: "NFA with eps cycle & unicode",
      subtitle: null,
      nodes: [{ id: "q0", label: "q0" }, { id: "q1", label: "q1" }, { id: "q2", label: "q2" }],
      edges: [
        { id: "e0", from: "q0", to: "q1", label: "ε", directed: true },
        { id: "e1", from: "q1", to: "q0", label: "eps", directed: true },
        { id: "e2", from: "q1", to: "q1", label: "a, 中, 🚀", directed: true },
        { id: "e3", from: "q1", to: "q2", label: "🚀", directed: true },
        { id: "e4", from: "q1", to: "q2", label: "🚀", directed: true },
      ],
      startState: "q0",
      acceptStates: ["q2"],
      input: "",
      layout: "auto",
      steps: [],
    };

    // Precompiled transitions cached per graph spec (labels parsed once, not per input char)
    const c1 = getCompiledFsm(spec);
    const c2 = getCompiledFsm(spec);
    expect(c1).toBe(c2);
    expect(c1.edgeParseCount).toBe(spec.edges.length);

    // Emoji + Chinese + parallel edges + epsilon cycle
    const seq = ["", "a", "a中", "a中🚀", "a中🚀x", "a🚀", "中🚀"];
    let prev = null as ReturnType<typeof simulateFsm> | null;
    for (const input of seq) {
      const inc = simulateFsmIncremental(spec, input, prev, "zh");
      const fresh = simulateFsm(spec, input, "zh");
      expect(inc.accepted).toBe(fresh.accepted);
      expect(inc.finalStates).toEqual(fresh.finalStates);
      expect(inc.steps.length).toBe(fresh.steps.length);
      for (let i = 0; i < fresh.steps.length; i += 1) {
        expect(inc.steps[i]!.activeStates).toEqual(fresh.steps[i]!.activeStates);
        expect(inc.steps[i]!.traversedEdges).toEqual(fresh.steps[i]!.traversedEdges);
        expect(inc.steps[i]!.verdict).toBe(fresh.steps[i]!.verdict);
        expect(inc.steps[i]!.consumedPrefix).toBe(fresh.steps[i]!.consumedPrefix);
        expect(inc.steps[i]!.remainingSuffix).toBe(fresh.steps[i]!.remainingSuffix);
        expect(inc.steps[i]!.title).toBe(fresh.steps[i]!.title);
        expect(inc.steps[i]!.caption).toBe(fresh.steps[i]!.caption);
      }
      prev = inc;
    }

    // Verify emoji is never split into UTF-16 surrogates
    const emojiRes = simulateFsm(spec, "a中🚀", "en");
    expect(emojiRes.steps).toHaveLength(4);
    expect(emojiRes.steps[3]!.activeSymbol).toBe("🚀");
    expect(emojiRes.steps[3]!.consumedPrefix).toBe("a中🚀");
    expect(emojiRes.steps[3]!.remainingSuffix).toBe("");
    expect(emojiRes.accepted).toBe(true);

    // Graph mutation invalidates compiled cache
    spec.edges = [...spec.edges, { id: "e5", from: "q2", to: "q2", label: "z", directed: true }];
    const c3 = getCompiledFsm(spec);
    expect(c3).not.toBe(c1);
    const afterMut = simulateFsmIncremental(spec, "a中🚀z", prev, "zh");
    expect(afterMut.accepted).toBe(true);
  });

  it("S9.4c: windows 2048-char FSM tape to visible cells + overscan, preserving real indices, emoji, and rejection position", async () => {
    const { host } = createSvgCapableDom();
    const env = createMockServices();
    const longInput = `${"a".repeat(1000)}x${"🚀".repeat(1047)}`;
    const fsmInst = await dsTemplateFactory.loadContext!(makeCtx({
      io: { readText: async () => "", services: env.services },
      bodySource: [
        "-> a",
        "((a))",
        "a -> a: a",
        `input: "${longInput}"`,
      ].join("\n"),
    }));
    fsmInst.mount(host);
    const fh = host as unknown as MockElement;
    const tape = fh.findAll((el) => el.classList.contains("fv-ds-fsm-tape"))[0]!;

    // At step 0: total=2048, rendered cell nodes strictly bounded (<< 2048)
    const cellsStart = tape.findAll((el) => el.classList.contains("fv-ds-tape-char"));
    expect(tape.getAttribute("data-tape-total")).toBe("2048");
    expect(cellsStart.length).toBeGreaterThan(8);
    expect(cellsStart.length).toBeLessThan(60);
    expect(tape.findAll((el) => el.getAttribute("data-ellipsis") === "after")).toHaveLength(1);
    expect(tape.findAll((el) => el.getAttribute("data-ellipsis") === "before")).toHaveLength(0);

    // Jump to rejection point (step 1001, charIndex = 1000 -> 'x')
    fsmInst.restore?.({ stepIndex: 1001 });
    const cellsMid = tape.findAll((el) => el.classList.contains("fv-ds-tape-char"));
    expect(cellsMid.length).toBeLessThan(60);
    expect(tape.findAll((el) => el.getAttribute("data-ellipsis") === "before")).toHaveLength(1);
    expect(tape.findAll((el) => el.getAttribute("data-ellipsis") === "after")).toHaveLength(1);
    const rejectedCell = cellsMid.find((el) => el.classList.contains("is-rejected"));
    expect(rejectedCell).toBeDefined();
    expect(rejectedCell!.textContent).toBe("x");
    expect(rejectedCell!.getAttribute("data-char-index")).toBe("1000");

    // Jump to end (step 2048, charIndex = 2047 -> '🚀')
    fsmInst.restore?.({ stepIndex: 2048 });
    const cellsEnd = tape.findAll((el) => el.classList.contains("fv-ds-tape-char"));
    expect(cellsEnd.length).toBeLessThan(60);
    expect(tape.findAll((el) => el.getAttribute("data-ellipsis") === "after")).toHaveLength(0);
    const lastCell = cellsEnd[cellsEnd.length - 1]!;
    expect(lastCell.textContent).toBe("🚀");
    expect(lastCell.getAttribute("data-char-index")).toBe("2047");

    fsmInst.dispose();
  });
});
