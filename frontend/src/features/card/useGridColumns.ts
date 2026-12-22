import { useEffect, useRef, useState } from "react";

export function useGridColumns(initialColumns: number) {
  const [columns, setColumns] = useState(initialColumns);
  const measurementRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const row = measurementRef.current;
    const column = row?.firstElementChild;
    if (!row || !column) return;

    const observer = new ResizeObserver(() => {
      const width = column.getBoundingClientRect().width;
      if (width > 0) {
        setColumns(Math.round(row.getBoundingClientRect().width / width));
      }
    });
    observer.observe(row);
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  return { columns, measurementRef };
}
