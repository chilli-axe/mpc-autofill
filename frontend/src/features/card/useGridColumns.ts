import { useLayoutEffect, useRef, useState } from "react";

export function useGridColumns(initialColumns: number) {
  const [columns, setColumns] = useState(initialColumns);
  const measurementRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const row = measurementRef.current;
    const column = row?.firstElementChild;
    if (!row || !column) return;

    const measure = () => {
      const width = column.getBoundingClientRect().width;
      if (width > 0) {
        setColumns(Math.round(row.getBoundingClientRect().width / width));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  return { columns, measurementRef };
}
