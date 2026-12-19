import type { Locale } from "../../core/i18n";
import type { TraversalOrder, TreeNodeData, TreeStepSpec } from "./schema";

interface VisitEvent {
  node: TreeNodeData;
  parentId: string | null;
}

const ORDER_NAMES: Readonly<Record<Exclude<TraversalOrder, "none">, { zh: string; en: string }>> = {
  preorder: { zh: "前序遍历", en: "Preorder" },
  inorder: { zh: "中序遍历", en: "Inorder" },
  postorder: { zh: "后序遍历", en: "Postorder" },
  levelorder: { zh: "层序遍历", en: "Level-order" },
};

function collectChildren(node: TreeNodeData, isBinary: boolean): TreeNodeData[] {
  if (isBinary) {
    const out: TreeNodeData[] = [];
    if (node.left !== undefined && node.left !== null) out.push(node.left);
    if (node.right !== undefined && node.right !== null) out.push(node.right);
    return out;
  }
  return node.children ? [...node.children] : [];
}

function collectVisitEvents(
  root: TreeNodeData,
  order: Exclude<TraversalOrder, "none">,
  isBinary: boolean,
): VisitEvent[] {
  const events: VisitEvent[] = [];

  if (order === "preorder") {
    const dfs = (node: TreeNodeData, parentId: string | null): void => {
      events.push({ node, parentId });
      for (const child of collectChildren(node, isBinary)) {
        dfs(child, node.id);
      }
    };
    dfs(root, null);
    return events;
  }

  if (order === "inorder") {
    const dfs = (node: TreeNodeData, parentId: string | null): void => {
      if (isBinary) {
        if (node.left !== undefined && node.left !== null) dfs(node.left, node.id);
        events.push({ node, parentId });
        if (node.right !== undefined && node.right !== null) dfs(node.right, node.id);
      } else {
        const kids = node.children ?? [];
        const split = Math.ceil(kids.length / 2);
        for (let i = 0; i < split; i += 1) {
          dfs(kids[i]!, node.id);
        }
        events.push({ node, parentId });
        for (let i = split; i < kids.length; i += 1) {
          dfs(kids[i]!, node.id);
        }
      }
    };
    dfs(root, null);
    return events;
  }

  if (order === "postorder") {
    const dfs = (node: TreeNodeData, parentId: string | null): void => {
      for (const child of collectChildren(node, isBinary)) {
        dfs(child, node.id);
      }
      events.push({ node, parentId });
    };
    dfs(root, null);
    return events;
  }

  // Level-order (BFS)
  const queue: VisitEvent[] = [{ node: root, parentId: null }];
  while (queue.length > 0) {
    const current = queue.shift()!;
    events.push(current);
    for (const child of collectChildren(current.node, isBinary)) {
      queue.push({ node: child, parentId: current.node.id });
    }
  }
  return events;
}

export function generateTraversalSteps(
  root: TreeNodeData,
  order: Exclude<TraversalOrder, "none">,
  isBinary: boolean,
  locale: Locale = "zh",
): TreeStepSpec[] {
  const events = collectVisitEvents(root, order, isBinary);
  const visitedIds: string[] = [];
  const sequence: string[] = [];
  const orderLabel = ORDER_NAMES[order][locale];

  return events.map((ev, index) => {
    const prevVisited = [...visitedIds];
    visitedIds.push(ev.node.id);
    sequence.push(ev.node.label);

    const seqText = sequence.join(" → ");
    const title = locale === "en"
      ? `${orderLabel} · Visit ${ev.node.label}`
      : `${orderLabel} · 访问 ${ev.node.label}`;
    const caption = locale === "en"
      ? `Sequence (${index + 1}/${events.length}): [ ${seqText} ]`
      : `输出序列（${index + 1}/${events.length}）：[ ${seqText} ]`;

    return {
      id: `${order}-${index}`,
      title,
      caption,
      highlight: [ev.node.id],
      visited: prevVisited,
      edges: ev.parentId !== null ? [[ev.parentId, ev.node.id]] : [],
      sequence: [...sequence],
    };
  });
}
