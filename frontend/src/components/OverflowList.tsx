/**
 * Vendored in from https://github.com/mattrothenberg/react-overflow-list
 * with some minor tweaks to reduce flickering.
 */

import React, { useLayoutEffect, useRef, useState } from "react";
import { useMeasure } from "react-use";

type CollapseDirection = "start" | "end";

export interface OverflowListProps<T> {
  items: T[];
  itemRenderer: (item: T, index: number) => React.ReactNode;
  overflowRenderer: (items: T[]) => React.ReactNode;
  minVisibleItems?: number;
  onOverflow?: (items: T[]) => void;
  collapseFrom?: CollapseDirection;
  className?: string;
  tagName?: keyof React.JSX.IntrinsicElements;
  alwaysRenderOverflow?: boolean;
}

export function OverflowList<T>(props: OverflowListProps<T>) {
  const {
    items,
    collapseFrom = "end",
    minVisibleItems = 0,
    tagName = "div",
    className = "",
    alwaysRenderOverflow = false,
    overflowRenderer,
    itemRenderer,
  } = props;
  const [ref, { width }] = useMeasure<HTMLElement>();
  const spacer = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<{
    items: T[];
    width: number;
    visibleCount: number;
  }>();

  // Start with all actions when the list or available space changes, then fit them before paint.
  const visibleCount =
    layout?.items === items && layout.width === width
      ? layout.visibleCount
      : items.length;
  useLayoutEffect(() => {
    if (visibleCount <= minVisibleItems || !spacer.current) return;
    if (spacer.current.getBoundingClientRect().width < 0.9) {
      setLayout({ items, width, visibleCount: visibleCount - 1 });
    }
  }, [items, width, visibleCount, minVisibleItems]);

  const fromStart = collapseFrom === "start";
  const split = fromStart ? items.length - visibleCount : visibleCount;
  const visible = fromStart ? items.slice(split) : items.slice(0, split);
  const overflow = fromStart ? items.slice(0, split) : items.slice(split);
  const maybeOverflow =
    overflow.length || alwaysRenderOverflow ? overflowRenderer(overflow) : null;
  const WrapperComponent = tagName as React.ElementType;

  return (
    <WrapperComponent
      ref={ref}
      className={className}
      style={{
        display: "flex",
        flexWrap: "nowrap",
        minWidth: 0,
      }}
    >
      {fromStart ? maybeOverflow : null}
      {visible.map(itemRenderer)}
      {!fromStart ? maybeOverflow : null}
      <div style={{ flexShrink: 1, width: 1 }} ref={spacer} />
    </WrapperComponent>
  );
}
