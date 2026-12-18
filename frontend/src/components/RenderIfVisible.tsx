/**
 * Vendored in from https://github.com/NightCafeStudio/react-render-if-visible on 2025-04-06
 * to apply the fix from https://github.com/NightCafeStudio/react-render-if-visible/pull/21.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";

type Props = {
  /**
   * Whether the element should be visible initially or not.
   * Useful e.g. for always setting the first N items to visible.
   * Default: false
   */
  initialVisible?: boolean;
  /** An estimate of the element's height */
  defaultHeight?: number;
  /** How far outside the viewport in pixels should elements be considered visible?  */
  visibleOffset?: number;
  /** Should the element stay rendered after it becomes visible? */
  stayRendered?: boolean;
  root?: HTMLElement | null;
  /** E.g. 'span', 'tbody'. Default = 'div' */
  rootElement?: string;
  rootElementClass?: string;
  /** E.g. 'span', 'tr'. Default = 'div' */
  placeholderElement?: string;
  placeholderElementClass?: string;
  children: React.ReactNode;
};

export const RenderIfVisible = ({
  initialVisible = false,
  defaultHeight = 300,
  visibleOffset = 1000,
  stayRendered = false,
  root = null,
  rootElement = "div",
  rootElementClass = "",
  placeholderElement = "div",
  placeholderElementClass = "",
  children,
}: Props) => {
  const [isVisible, setIsVisible] = useState<boolean>(initialVisible);
  const intersectionRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  const [rootHeight, setRootHeight] = useState<number>(defaultHeight);

  useEffect(() => {
    if (stayRendered) return;
    if (innerRef.current) {
      const localRef = innerRef.current;
      const resizeObserver = new ResizeObserver((entries) => {
        const resizeEntry = entries[0];

        /* Sets the height of the container to the measured height, guarding against
           zero-height placeholder elements collapsing the reserved space */
        setRootHeight((prev) => {
          const h = resizeEntry?.contentRect.height ?? 0;
          return h > 0 ? h : prev;
        });
      });

      resizeObserver.observe(localRef);
      return () => {
        if (localRef) {
          resizeObserver.unobserve(localRef);
        }
      };
    }
    return () => {};
  }, [stayRendered]);

  useEffect(() => {
    const element = intersectionRef.current;
    if (!element || (stayRendered && isVisible)) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries[entries.length - 1].isIntersecting;
        if (stayRendered && visible) observer.disconnect();
        setIsVisible(visible);
      },
      { root, rootMargin: `${visibleOffset}px 0px` }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [root, visibleOffset, stayRendered, isVisible]);

  const rootStyle = useMemo(
    () => ({ height: `${rootHeight}px` }),
    [rootHeight]
  );

  const rootClasses = useMemo(
    () => `renderIfVisible ${rootElementClass}`,
    [rootElementClass]
  );
  const placeholderClasses = useMemo(
    () => `renderIfVisible-placeholder ${placeholderElementClass}`,
    [placeholderElementClass]
  );

  return React.createElement(
    rootElement,
    {
      ref: intersectionRef,
      className: rootClasses,
      style: stayRendered && isVisible ? undefined : rootStyle,
    },
    <div ref={innerRef}>
      {isVisible ? (
        <>{children}</>
      ) : (
        React.createElement(placeholderElement, {
          className: placeholderClasses,
        })
      )}
    </div>
  );
};

export default RenderIfVisible;
