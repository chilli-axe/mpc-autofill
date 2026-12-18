/**
 * This component displays all `CardSlot`s in the project.
 */

import { DragDropProvider, PointerSensor } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import styled from "@emotion/styled";
import React, { useCallback, useEffect, useRef } from "react";
import Modal from "react-bootstrap/Modal";
import Row from "react-bootstrap/Row";
import { shallowEqual } from "react-redux";

import { Back, Front } from "@/common/constants";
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

export function CardGrid() {
  //# region queries and hooks

  const dispatch = useAppDispatch();
  const fetchingCardData = useAppSelector(
    (state) => state.searchResults.status === "loading"
  );
  const isProjectEmpty = useAppSelector(selectIsProjectEmpty);
  const activeFace = useAppSelector(selectActiveFace);
  const ids = useAppSelector(selectProjectMemberIds, shallowEqual);

  const grid = useRef<HTMLDivElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const firstId = ids[0];

  // Keep placeholders and offscreen cards the same height on both faces.
  useEffect(() => {
    const container = grid.current;
    const firstSlot = activeRow.current?.firstElementChild;
    if (!container || !firstSlot) return;

    const observer = new ResizeObserver(([entry]) => {
      const { height } = entry.contentRect;
      if (height > 0)
        container.style.setProperty("--slot-height", `${height}px`);
    });
    observer.observe(firstSlot);
    return () => observer.disconnect();
  }, [activeFace, firstId]);

  //# endregion

  const handleDragEnd = useCallback(
    (event: any) => {
      const { source } = event.operation;
      if (
        source &&
        isSortable(source) &&
        source.initialIndex !== source.index
      ) {
        dispatch(
          moveSlot({ fromIndex: source.initialIndex, toIndex: source.index })
        );
      }
    },
    [dispatch]
  );

  return (
    <div ref={grid}>
      {isProjectEmpty && <CardGridDefault />}
      {[Front, Back].map((face) => (
        <DragDropProvider
          key={face}
          sensors={sensors}
          onDragEnd={handleDragEnd}
        >
          <Row
            ref={face === activeFace ? activeRow : null}
            xxl={4}
            lg={3}
            md={2}
            sm={1}
            xs={1}
            className="card-slot-row g-0"
            style={{ display: activeFace === face ? "" : "none" }}
          >
            {ids.map((id, slot) => (
              <MemoizedCardSlot key={id} id={id} face={face} slot={slot} />
            ))}
          </Row>
        </DragDropProvider>
      ))}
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
    </div>
  );
}
