import type { FlatNode, NodeMap, TreeData, TreeNode } from "../types";
import getPartialState from "./getPartialState";

interface FlattenOptions {
  tree: TreeData;
  simple: boolean;
  radio: boolean;
  hierarchical: boolean;
  showPartialState?: boolean;
  rootPrefixId: string;
}

export default function flattenTree({
  tree,
  simple,
  radio,
  hierarchical,
  showPartialState,
  rootPrefixId,
}: FlattenOptions) {
  const list: NodeMap = new Map();
  const defaultValues: string[] = [];
  const single = simple || radio;
  let singleSelectedNode: FlatNode | undefined;

  function visit(source: TreeNode, index: number, parent?: FlatNode): FlatNode {
    const prefix = parent?._id ?? rootPrefixId;
    const node: FlatNode = {
      ...source,
      _id: source.id || (prefix ? `${prefix}-${index}` : String(index)),
      _depth: parent ? parent._depth + 1 : 0,
    };
    if (parent) node._parent = parent._id;
    if (single && node.checked) {
      if (singleSelectedNode) node.checked = false;
      else singleSelectedNode = node;
    }
    if (
      single &&
      node.isDefaultValue &&
      singleSelectedNode &&
      !singleSelectedNode.isDefaultValue
    ) {
      singleSelectedNode.checked = false;
      singleSelectedNode = undefined;
    }
    if (node.isDefaultValue && (!single || !defaultValues.length)) {
      defaultValues.push(node._id);
      node.checked = true;
      if (single) singleSelectedNode = node;
    }
    if (parent && !hierarchical) {
      if (!radio && node.checked === undefined && parent.checked !== undefined)
        node.checked = parent.checked;
      if (node.disabled === undefined && parent.disabled !== undefined)
        node.disabled = parent.disabled;
    }
    list.set(node._id, node);
    if (!simple && node.children) {
      const children = node.children.map((child, i) => visit(child, i, node));
      node._children = children.map((child) => child._id);
      if (showPartialState && !node.checked) {
        node.partial = getPartialState(children);
        if (
          !single &&
          children.length &&
          children.every((child) => child.checked)
        )
          node.checked = true;
      }
      node.children = undefined;
    }
    return node;
  }
  const roots = Array.isArray(tree) ? tree : [tree];
  roots.forEach((node, i) => visit(node, i));
  return { list, defaultValues, singleSelectedNode };
}
