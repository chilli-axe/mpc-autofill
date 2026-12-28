import styled from "@emotion/styled";
import React from "react";
import Button from "react-bootstrap/Button";

import { EditorHeaderHeight } from "@/common/constants";
import { useAppDispatch, useAppSelector } from "@/common/types";
import { Icon } from "@/components/icon";
import { ViewSettings } from "@/features/viewSettings/ViewSettings";
import { redo, undo } from "@/store/projectHistory";
import { selectIsProjectEmpty } from "@/store/slices/projectSlice";

const Header = styled.header`
  display: flex;
  align-items: center;
  flex: none;
  height: ${EditorHeaderHeight}px;
  padding-inline: 12px;
  gap: 12px;

  .nav {
    flex-wrap: nowrap;
    font-size: 0.95rem;
  }
  nav.nav {
    font-size: 1.25rem;
    margin: 0 auto 0 0;
  }
  .nav-link {
    color: var(--bs-light);
    padding: 6px 2px;
    font-weight: inherit;
    line-height: inherit;
  }
  .nav-link[aria-current],
  .nav-link[aria-pressed="true"] {
    color: white;
    border-color: var(--bs-primary);
  }
  .nav-link:disabled {
    opacity: 0.45;
  }
  .btn {
    width: 36px;
    padding-inline: 0;
  }

  @media (max-width: 767px) {
    padding-inline: 8px;
    gap: 4px;
    .nav {
      gap: 8px;
    }
    nav.nav {
      font-size: 1rem;
    }
    .btn {
      width: 28px;
    }
  }
  @media (max-width: 639px) {
    display: grid;
    grid-template-columns: 1fr auto;
    height: auto;
    min-height: ${EditorHeaderHeight}px;
    gap: 0;
    div.nav {
      grid-area: 2 / 1 / 3 / -1;
      justify-content: space-around;
    }
  }
`;

function EditHistory() {
  const dispatch = useAppDispatch();
  const canUndo = useAppSelector(
    (state) => state.projectHistory.past.length > 0
  );
  const canRedo = useAppSelector(
    (state) => state.projectHistory.future.length > 0
  );
  return (
    <div className="d-flex" role="group" aria-label="Edit history">
      <Button
        variant="link"
        onClick={() => dispatch(undo())}
        aria-label="Undo slot change"
        title="Undo"
        disabled={!canUndo}
      >
        <Icon bootstrapIconName="arrow-counterclockwise" />
      </Button>
      <Button
        variant="link"
        onClick={() => dispatch(redo())}
        aria-label="Redo slot change"
        title="Redo"
        disabled={!canRedo}
      >
        <Icon bootstrapIconName="arrow-clockwise" />
      </Button>
    </div>
  );
}

interface ProjectHeaderProps {
  printing: boolean;
  setPrinting: (printing: boolean) => void;
}

export function ProjectHeader({ printing, setPrinting }: ProjectHeaderProps) {
  const empty = useAppSelector(selectIsProjectEmpty);
  return (
    <Header>
      <nav className="nav nav-underline h5" aria-label="Project">
        <button
          className="nav-link"
          aria-current={printing ? undefined : "page"}
          onClick={() => setPrinting(false)}
        >
          Editor
        </button>
        <button
          className="nav-link"
          aria-current={printing ? "page" : undefined}
          disabled={empty}
          onClick={() => setPrinting(true)}
        >
          Print
        </button>
      </nav>
      {!printing && !empty && <ViewSettings />}
      {!printing && <EditHistory />}
    </Header>
  );
}
