import { DragDropProvider, PointerSensor } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import styled from "@emotion/styled";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Modal from "react-bootstrap/Modal";
import Row from "react-bootstrap/Row";
import { shallowEqual } from "react-redux";

import { useAppDispatch, useAppSelector } from "@/common/types";
import { Spinner } from "@/components/Spinner";
import { MemoizedCardSlot } from "@/features/card/CardSlot";
import {
  moveSlot,
  selectIsProjectEmpty,
  selectProjectMemberIds,
} from "@/store/slices/projectSlice";
import { selectActiveFace } from "@/store/slices/viewSettingsSlice";

const CardGridDefaultBackground = styled.div`
  position: absolute;
  border: 1px darkgray solid;
  border-radius: 10px;
  height: 100%;
  width: 100%;
  box-shadow: 0 0 50px 0 black inset;
`;

const CardGridDefaultText = styled.div`
  position: relative;
  font-size: 1.25em;
  text-align: center;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  text-shadow: 0 4px 15px #000000;
  max-width: 90%;
`;

function CardGridDefault() {
  return (
    <CardGridDefaultBackground>
      <CardGridDefaultText>
        <p>Your project is empty at the moment.</p>
        <p>
          Use the <b>Add Cards</b> menu on the right to get started!
        </p>
      </CardGridDefaultText>
    </CardGridDefaultBackground>
  );
}

const sensors = [
  PointerSensor.configure({
    preventActivation: (event: PointerEvent) =>
      (event.target as Element).closest("button") != null ||
      (event.target as Element).closest("a.dropdown-item") != null,
  }),
];

function subscribeToResize(onResize: () => void) {
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}

function getColumnCount() {
  if (window.innerWidth >= 1400) return 4;
  if (window.innerWidth >= 992) return 3;
  if (window.innerWidth >= 768) return 2;
  return 1;
}

interface SlotMove {
  fromIndex: number;
  toIndex: number;
}

function previewTranslation(
  slot: number,
  columns: number,
  move: SlotMove | null
) {
  if (!move) return;
  const { fromIndex, toIndex } = move;
  let destination: number;
  if (fromIndex < slot && slot <= toIndex) {
    destination = slot - 1;
  } else if (toIndex <= slot && slot < fromIndex) {
    destination = slot + 1;
  } else {
    return;
  }
  const x = (destination % columns) - (slot % columns);
  const y = Math.floor(destination / columns) - Math.floor(slot / columns);
  return `${x * 100}% ${y * 100}%`;
}

export function CardGrid() {
  const dispatch = useAppDispatch();
  const fetchingCardData = useAppSelector(
    (state) => state.searchResults.status === "loading"
  );
  const isProjectEmpty = useAppSelector(selectIsProjectEmpty);
  const activeFace = useAppSelector(selectActiveFace);
  const ids = useAppSelector(selectProjectMemberIds, shallowEqual);
  const columns = useSyncExternalStore(
    subscribeToResize,
    getColumnCount,
    () => 1
  );
  const grid = useRef<HTMLDivElement>(null);
  const rowHeight = useRef(450);
  const [preview, setPreview] = useState<SlotMove | null>(null);

  const virtualizer = useVirtualizer({
    count: Math.ceil(ids.length / columns),
    getScrollElement: () => grid.current?.parentElement ?? null,
    estimateSize: () => rowHeight.current,
    overscan: 2,
    rangeExtractor: (range) => {
      const rows = defaultRangeExtractor(range);
      if (preview) {
        const sourceRow = Math.floor(preview.fromIndex / columns);
        if (!rows.includes(sourceRow)) rows.push(sourceRow);
      }
      return rows;
    },
  });
  const rows = virtualizer.getVirtualItems();
  const firstRow = rows[0]?.index;
  const firstId = firstRow == null ? null : ids[firstRow * columns];

  // Every row has the same height, including rows we haven't scrolled to yet.
  useEffect(() => {
    const container = grid.current;
    const slot = container?.firstElementChild?.firstElementChild;
    if (!container || !slot) return;
    const observer = new ResizeObserver(([entry]) => {
      const { height } = entry.contentRect;
      if (height > 0 && height !== rowHeight.current) {
        container.style.setProperty("--slot-height", `${height}px`);
        rowHeight.current = height;
        virtualizer.measure();
      }
    });
    observer.observe(slot);
    return () => observer.disconnect();
  }, [firstRow, firstId, virtualizer]);

  return (
    <>
      {isProjectEmpty && <CardGridDefault />}
      <DragDropProvider
        sensors={sensors}
        onDragStart={({ operation: { source } }) => {
          if (isSortable(source)) {
            setPreview({ fromIndex: source.index, toIndex: source.index });
          }
        }}
        // dnd-kit's optimistic sorting requires contiguous indices starting at zero.
        onDragOver={(event) => {
          event.preventDefault();
          const { source, target } = event.operation;
          if (isSortable(source)) {
            setPreview({
              fromIndex: source.index,
              toIndex: isSortable(target) ? target.index : source.index,
            });
          }
        }}
        onDragEnd={({ canceled, operation: { source, target } }) => {
          setPreview(null);
          if (
            !canceled &&
            isSortable(source) &&
            isSortable(target) &&
            source.index !== target.index
          ) {
            dispatch(
              moveSlot({ fromIndex: source.index, toIndex: target.index })
            );
          }
        }}
      >
        <div
          ref={grid}
          className={preview ? "card-grid-dragging" : undefined}
          style={{ position: "relative", height: virtualizer.getTotalSize() }}
        >
          {rows.map((row) => {
            const start = row.index * columns;
            return (
              <Row
                key={row.key}
                xs={columns}
                className="card-slot-row g-0 position-absolute w-100"
                style={{ top: row.start }}
              >
                {ids.slice(start, start + columns).map((id, index) => (
                  <MemoizedCardSlot
                    key={id}
                    id={id}
                    face={activeFace}
                    slot={start + index}
                    translate={previewTranslation(
                      start + index,
                      columns,
                      preview
                    )}
                  />
                ))}
              </Row>
            );
          })}
        </div>
      </DragDropProvider>
      <Modal scrollable show={fetchingCardData && !isProjectEmpty} centered>
        <Modal.Header>
          <Modal.Title
            style={{ textAlign: "center", userSelect: "none" }}
            className="w-100"
          >
            Loading your cards...
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Spinner />
        </Modal.Body>
      </Modal>
    </>
  );
}
