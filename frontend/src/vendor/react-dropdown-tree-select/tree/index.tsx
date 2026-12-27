import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useLayoutEffect, useRef } from "react";

import TreeNode from "../tree-node";
import type { FlatNode, NodeMap, TreeOptions } from "../types";

export function getVisibleRows(data: NodeMap, searchModeOn: boolean) {
  const rows: FlatNode[] = [];
  for (const node of data.values()) {
    const parent = node._parent && data.get(node._parent);
    if (searchModeOn || node.expanded || !parent || parent.expanded) {
      rows.push(node);
    }
  }
  return rows;
}

interface Props extends TreeOptions {
  searchTerm: string;
  rows: FlatNode[];
  activeIndex: number;
}

export default function Tree({
  rows,
  activeIndex,
  searchTerm,
  ...options
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const getItemKey = useCallback((index: number) => rows[index]._id, [rows]);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLLIElement, string>({
    count: rows.length,
    getScrollElement: () => viewport.current,
    getItemKey,
    estimateSize: () => 32,
    overscan: 4,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      // Keep aria-activedescendant mounted when scrolling with the mouse.
      if (activeIndex >= 0 && !indices.includes(activeIndex)) {
        if (activeIndex < range.startIndex) indices.unshift(activeIndex);
        else indices.push(activeIndex);
      }
      return indices;
    },
  });

  useLayoutEffect(() => {
    virtualizer.scrollToOffset(0);
  }, [searchTerm, virtualizer]);

  useLayoutEffect(() => {
    if (activeIndex >= 0)
      virtualizer.scrollToIndex(activeIndex, { align: "auto" });
  }, [activeIndex, virtualizer]);

  return (
    <div ref={viewport} className="tree-viewport">
      <ul
        className={searchTerm ? "root searchModeOn" : "root"}
        role={options.mode === "simpleSelect" ? "listbox" : "tree"}
        aria-multiselectable={
          !options.mode ||
          options.mode === "multiSelect" ||
          options.mode === "hierarchical"
        }
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map(({ index, start, key }) => (
          <TreeNode
            key={key}
            {...rows[index]}
            {...options}
            searchModeOn={!!searchTerm}
            rowIndex={index}
            rowStart={start}
            measureElement={virtualizer.measureElement}
          />
        ))}
      </ul>
    </div>
  );
}
