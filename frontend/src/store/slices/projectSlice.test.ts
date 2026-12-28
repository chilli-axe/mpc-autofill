import { computeSearchQueryHashKey } from "@/common/processing";
import { CardType, ThunkStatus } from "@/common/types";
import {
  replaceProjectCardback,
  selectQueriesWithoutSearchResults,
} from "@/store/slices/projectSlice";
import { fetchSearchResults } from "@/store/slices/searchResultsSlice";
import { setupStore } from "@/store/store";

describe("selectQueriesWithoutSearchResults tests", () => {
  test("empty", () => {
    const state = {
      project: {
        members: [],
        nextMemberId: 0,
        cardback: null,
        mostRecentlySelectedSlot: null,
      },
    };
    expect(
      selectQueriesWithoutSearchResults(setupStore(state).getState())
    ).toStrictEqual([]);
  });

  test("one query", () => {
    const state = {
      project: {
        members: [
          {
            id: "t-0",
            front: {
              query: {
                query: "query 1",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
        ],
        nextMemberId: 1,
        cardback: null,
        mostRecentlySelectedSlot: null,
      },
      searchResults: {
        generation: 0,
        searchResults: {},
        status: "idle" as ThunkStatus,
        error: null,
      },
    };
    expect(
      selectQueriesWithoutSearchResults(setupStore(state).getState())
    ).toStrictEqual([{ query: "query 1", cardType: "CARD" }]);
  });

  test("two queries", () => {
    const state = {
      project: {
        members: [
          {
            id: "t-0",
            front: {
              query: {
                query: "query 1",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
          {
            id: "t-1",
            front: {
              query: {
                query: "query 2",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
        ],
        nextMemberId: 2,
        cardback: null,
        mostRecentlySelectedSlot: null,
      },
      searchResults: {
        generation: 0,
        searchResults: {},
        status: "idle" as ThunkStatus,
        error: null,
      },
    };
    expect(
      selectQueriesWithoutSearchResults(setupStore(state).getState())
    ).toStrictEqual([
      { query: "query 1", cardType: "CARD" },
      { query: "query 2", cardType: "CARD" },
    ]);
  });

  test("three queries", () => {
    const state = {
      project: {
        members: [
          {
            id: "t-0",
            front: {
              query: {
                query: "query 1",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
          {
            id: "t-1",
            front: {
              query: {
                query: "query 2",
                cardType: "TOKEN" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: {
              query: {
                query: "query 3",
                cardType: "CARDBACK" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
          },
        ],
        nextMemberId: 2,
        cardback: null,
        mostRecentlySelectedSlot: null,
      },
      searchResults: {
        generation: 0,
        searchResults: {},
        status: "idle" as ThunkStatus,
        error: null,
      },
    };
    expect(
      selectQueriesWithoutSearchResults(setupStore(state).getState())
    ).toStrictEqual([
      { query: "query 1", cardType: "CARD" },
      { query: "query 2", cardType: "TOKEN" },
      { query: "query 3", cardType: "CARDBACK" },
    ]);
  });

  test("two queries but one has search results", () => {
    const state = {
      project: {
        members: [
          {
            id: "t-0",
            front: {
              query: {
                query: "query 1",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
          {
            id: "t-1",
            front: {
              query: {
                query: "query 2",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
        ],
        nextMemberId: 2,
        cardback: null,
        mostRecentlySelectedSlot: null,
      },
      searchResults: {
        generation: 0,
        searchResults: {
          [computeSearchQueryHashKey({
            query: "query 1",
            cardType: "CARD" as CardType,
          })]: [],
        },
        status: "idle" as ThunkStatus,
        error: null,
      },
    };
    expect(
      selectQueriesWithoutSearchResults(setupStore(state).getState())
    ).toStrictEqual([{ query: "query 2", cardType: "CARD" }]);
  });

  test("duplicated query", () => {
    const state = {
      project: {
        members: [
          {
            id: "t-0",
            front: {
              query: {
                query: "query 1",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
          {
            id: "t-1",
            front: {
              query: {
                query: "query 1",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
        ],
        nextMemberId: 2,
        cardback: null,
        mostRecentlySelectedSlot: null,
      },
      searchResults: {
        generation: 0,
        searchResults: {},
        status: "idle" as ThunkStatus,
        error: null,
      },
    };
    expect(
      selectQueriesWithoutSearchResults(setupStore(state).getState())
    ).toStrictEqual([{ query: "query 1", cardType: "CARD" }]);
  });

  test("duplicated query but across multiple types", () => {
    const state = {
      project: {
        members: [
          {
            id: "t-0",
            front: {
              query: {
                query: "query 1",
                cardType: "CARD" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
          {
            id: "t-1",
            front: {
              query: {
                query: "query 1",
                cardType: "TOKEN" as CardType,
              },
              selectedImage: undefined,
              selected: false,
            },
            back: null,
          },
        ],
        nextMemberId: 2,
        cardback: null,
        mostRecentlySelectedSlot: null,
      },
      searchResults: {
        generation: 0,
        searchResults: {},
        status: "idle" as ThunkStatus,
        error: null,
      },
    };
    expect(
      selectQueriesWithoutSearchResults(setupStore(state).getState())
    ).toStrictEqual([
      { query: "query 1", cardType: "CARD" },
      { query: "query 1", cardType: "TOKEN" },
    ]);
  });
});

test("search results update all matching slots in one project change", () => {
  const query = { query: "query 1", cardType: "CARD" as CardType };
  const store = setupStore({
    project: {
      members: Array.from({ length: 30 }, (_, index) => ({
        id: `t-${index}`,
        front: { query, selected: false },
        back: null,
      })),
      nextMemberId: 30,
      cardback: null,
      mostRecentlySelectedSlot: null,
    },
  });
  const projects = new Set([store.getState().project]);
  store.subscribe(() => projects.add(store.getState().project));

  store.dispatch(
    fetchSearchResults.fulfilled(
      { [computeSearchQueryHashKey(query)]: ["image"] },
      "request",
      undefined
    )
  );

  expect(projects.size).toBe(2);
  for (const member of store.getState().project.members) {
    expect(member.front?.selectedImage).toBe("image");
  }
});

test("replacing the project cardback only changes backs using its previous image", () => {
  const query = { query: null, cardType: "CARD" as CardType };
  const front = { query, selectedImage: "old", selected: false };
  const back = { query, selectedImage: "old", selected: true };
  const members = [
    { id: "a", front, back },
    { id: "b", front: null, back: { ...back, selectedImage: "custom" } },
    { id: "c", front: null, back: null },
  ];
  const store = setupStore({
    project: {
      members,
      cardback: "old",
      nextMemberId: 3,
      mostRecentlySelectedSlot: null,
    },
  });

  store.dispatch(replaceProjectCardback("new"));

  const project = store.getState().project;
  expect(project.cardback).toBe("new");
  expect(project.members[0].front).toBe(front);
  expect(project.members[0].back).toEqual({ ...back, selectedImage: "new" });
  expect(project.members[1]).toBe(members[1]);
  expect(project.members[2]).toBe(members[2]);
});
