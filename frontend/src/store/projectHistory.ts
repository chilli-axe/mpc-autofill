import { createAction, isAnyOf, UnknownAction } from "@reduxjs/toolkit";

import { Project } from "@/common/types";
import {
  addMembers,
  bulkRemovePrintingFilter,
  clearQueries,
  deleteSlots,
  duplicateSlot,
  moveSlot,
  replaceProjectCardback,
  setQueries,
  setSelectedImages,
} from "@/store/slices/projectSlice";
import type { RootState } from "@/store/store";

export const undo = createAction("project/undo");
export const redo = createAction("project/redo");

const isProjectEdit = isAnyOf(
  addMembers,
  deleteSlots,
  duplicateSlot,
  moveSlot,
  setSelectedImages,
  setQueries,
  clearQueries,
  bulkRemovePrintingFilter,
  replaceProjectCardback
);

interface ProjectSnapshot {
  project: Project;
  resolvedGeneration: number | null;
}

interface ProjectHistory {
  past: ProjectSnapshot[];
  future: ProjectSnapshot[];
}

export const emptyHistory: ProjectHistory = { past: [], future: [] };
const historyLimit = 50;

function snapshot({
  project,
  searchResults,
  cardDocuments,
  cardbacks,
}: RootState): ProjectSnapshot {
  const resolved =
    searchResults.status === "succeeded" &&
    cardDocuments.status === "succeeded" &&
    cardbacks.status === "succeeded";
  return {
    project,
    resolvedGeneration: resolved ? searchResults.generation : null,
  };
}

export function selectHistoryTarget(state: RootState, action: UnknownAction) {
  const { past, future } = state.projectHistory;
  if (undo.match(action)) return past.at(-1);
  if (redo.match(action)) return future.at(-1);
}

export function updateProjectHistory(
  state: RootState,
  project: Project,
  action: UnknownAction
) {
  const { projectHistory } = state;
  const { past, future } = projectHistory;
  const target = selectHistoryTarget(state, action);
  if (target) {
    const current = snapshot(state);
    return {
      project: target.project,
      projectHistory: undo.match(action)
        ? { past: past.slice(0, -1), future: [...future, current] }
        : { past: [...past, current], future: future.slice(0, -1) },
    };
  }
  if (state.project !== project && isProjectEdit(action)) {
    return {
      project,
      projectHistory: {
        past: [...past, snapshot(state)].slice(-historyLimit),
        future: [],
      },
    };
  }
  return { project, projectHistory };
}
