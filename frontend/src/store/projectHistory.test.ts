import { waitFor } from "@testing-library/dom";

import { Card, Cardback, Front } from "@/common/constants";
import { cardDocument1 } from "@/common/test-constants";
import { redo, undo } from "@/store/projectHistory";
import { fetchCardbacks } from "@/store/slices/cardbackSlice";
import { fetchCardDocumentsAndReportError } from "@/store/slices/cardDocumentsSlice";
import {
  applySearchSelections,
  deleteSlots,
  duplicateSlot,
  moveSlot,
  replaceProjectCardback,
  setSelectedImages,
  toggleMemberSelection,
} from "@/store/slices/projectSlice";
import {
  clearSearchResults,
  fetchSearchResults,
} from "@/store/slices/searchResultsSlice";
import { setupStore } from "@/store/store";

function editorStore() {
  return setupStore({
    searchResults: {
      generation: 0,
      searchResults: {},
      status: "succeeded",
      error: null,
    },
    cardDocuments: {
      cardDocuments: { old: cardDocument1, new: cardDocument1 },
      status: "succeeded",
      error: null,
    },
    cardbacks: { cardbacks: ["old", "new"], status: "succeeded", error: null },
    project: {
      cardback: "old",
      mostRecentlySelectedSlot: null,
      nextMemberId: 2,
      members: ["a", "b"].map((id) => ({
        id,
        front: { query: { query: null, cardType: Card }, selected: false },
        back: {
          query: { query: null, cardType: Cardback },
          selectedImage: "old",
          selected: false,
        },
      })),
    },
  });
}

test("undo and redo restore slot identities and order across bulk edits", () => {
  const store = editorStore();
  const original = store.getState().project;
  store.dispatch(duplicateSlot({ slot: 0, quantity: 2 }));
  store.dispatch(moveSlot({ fromIndex: 3, toIndex: 0 }));
  const moved = store.getState().project;
  store.dispatch(deleteSlots({ slots: [0, 2] }));
  const deleted = store.getState().project;

  store.dispatch(undo());
  expect(store.getState().project).toEqual(moved);
  store.dispatch(undo());
  store.dispatch(undo());
  expect(store.getState().project).toEqual(original);
  store.dispatch(redo());
  store.dispatch(redo());
  store.dispatch(redo());
  expect(store.getState().project).toEqual(deleted);
});

test("only a new edit clears redo, not selection or automatic search results", () => {
  const store = editorStore();
  store.dispatch(replaceProjectCardback("new"));
  store.dispatch(undo());
  expect(store.getState().project.cardback).toBe("old");
  store.dispatch(toggleMemberSelection({ face: Front, slot: 0 }));
  store.dispatch(
    applySearchSelections([{ face: Front, slot: 0, selectedImage: "a" }])
  );
  expect(store.getState().projectHistory.past).toHaveLength(0);
  expect(store.getState().projectHistory.future).toHaveLength(1);

  store.dispatch(
    setSelectedImages({
      slots: [
        [Front, 0],
        [Front, 1],
      ],
      selectedImage: "b",
    })
  );
  expect(store.getState().projectHistory.future).toHaveLength(0);
  store.dispatch(undo());
  const { members } = store.getState().project;
  expect(members[0].front?.selectedImage).toBe("a");
  expect(members[1].front?.selectedImage).toBeUndefined();
});

test("adding cached results leaves undo and redo as single dispatches", () => {
  const store = editorStore();
  store.dispatch(duplicateSlot({ slot: 0, quantity: 1 }));
  store.dispatch(
    fetchSearchResults.fulfilled({ another: [] }, "request", undefined)
  );
  const notify = jest.fn();
  store.subscribe(notify);
  store.dispatch(undo());
  store.dispatch(redo());
  expect(notify).toHaveBeenCalledTimes(2);
  expect(store.getState().project.members).toHaveLength(3);
});

test("redo rechecks a snapshot from before a search cache reset", async () => {
  const store = editorStore();
  store.dispatch(duplicateSlot({ slot: 0, quantity: 1 }));
  store.dispatch(undo());
  store.dispatch(clearSearchResults());
  store.dispatch(fetchSearchResults.fulfilled({}, "request", undefined));
  store.dispatch(redo());
  expect(store.getState().searchResults.status).toBe("loading");
  await waitFor(() =>
    expect(store.getState().cardDocuments.status).toBe("succeeded")
  );
  store.dispatch(undo());
  store.dispatch(redo());
  expect(store.getState().searchResults.status).toBe("succeeded");
});

test("undo retries a snapshot taken while the search was pending", async () => {
  const store = editorStore();
  store.dispatch(fetchSearchResults.pending("request", undefined));
  store.dispatch(duplicateSlot({ slot: 0, quantity: 1 }));
  store.dispatch(fetchSearchResults.fulfilled({}, "request", undefined));
  store.dispatch(undo());
  expect(store.getState().searchResults.status).toBe("loading");
  await waitFor(() =>
    expect(store.getState().cardDocuments.status).toBe("succeeded")
  );
});

test("undo reconciles the common cardback after the available cardbacks change", async () => {
  const store = editorStore();
  store.dispatch(replaceProjectCardback("new"));
  store.dispatch(fetchCardbacks.fulfilled(["new"], "request", undefined));
  store.dispatch(undo());
  expect(store.getState().project.cardback).toBe("new");
  await waitFor(() =>
    expect(store.getState().cardDocuments.status).toBe("succeeded")
  );
  expect(store.getState().project.members[0].back?.selectedImage).toBe("new");
});

test("an empty cardback list stays cached until a refresh is requested", async () => {
  const store = setupStore({
    cardbacks: { cardbacks: [], status: "succeeded", error: null },
  });
  const cached = store.getState().cardbacks;
  await fetchCardDocumentsAndReportError(store.dispatch);
  expect(store.getState().cardbacks).toBe(cached);
});

test("undo and redo at the ends of the history do not start a search", () => {
  const store = editorStore();
  const initial = store.getState();
  store.dispatch(undo());
  store.dispatch(redo());
  expect(store.getState().project).toBe(initial.project);
  expect(store.getState().searchResults).toBe(initial.searchResults);
});
