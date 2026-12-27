declare module "react-infinite-scroll-component" {
  import type { ComponentType, ReactNode } from "react";
  const InfiniteScroll: ComponentType<{
    dataLength: number;
    next: () => void;
    hasMore: boolean;
    loader: ReactNode;
    scrollableTarget: HTMLElement;
    children: ReactNode;
  }>;
  export default InfiniteScroll;
}
