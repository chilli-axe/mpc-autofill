import type { FlatNode, NodeLookup, NodeMap } from "../types";

const markSubTreeVisited = (
  node: FlatNode,
  visited: Set<string>,
  getItemById: NodeLookup
) => {
  visited.add(node._id);
  if (node._children) {
    node._children.forEach((c) =>
      markSubTreeVisited(getItemById(c), visited, getItemById)
    );
  }
};

const getNodesMatching = (
  tree: NodeMap,
  nodePredicate: (node: FlatNode, key: string, visited: Set<string>) => boolean
) => {
  const nodes: FlatNode[] = [];
  const visited = new Set<string>();

  tree.forEach((node, key) => {
    if (visited.has(key)) return;

    if (nodePredicate(node, key, visited)) {
      nodes.push(node);
    }

    visited.add(key);
  });

  return nodes;
};

const getVisibleNodes = (
  tree: NodeMap,
  getItemById: NodeLookup,
  markSubTreeOnNonExpanded: boolean
) =>
  getNodesMatching(tree, (node, key, visited) => {
    if (
      markSubTreeOnNonExpanded &&
      node._children &&
      node._children.length &&
      node.expanded !== true
    ) {
      markSubTreeVisited(node, visited, getItemById);
    }
    return !node.hide;
  });

const nodeVisitor = {
  getNodesMatching,
  getVisibleNodes,
  markSubTreeVisited,
};
export default nodeVisitor;
