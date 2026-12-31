/**
 * State management for search results - what images are returned for what search queries.
 */

import { createSelector } from "@reduxjs/toolkit";

import { Back, SearchResultsEndpointPageSize } from "@/common/constants";
import { computeSearchQueryHashKey } from "@/common/processing";
import {
  CardType,
  createAppAsyncThunk,
  createAppSlice,
  Faces,
  SearchQuery,
  SearchResults,
  SearchResultsState,
  SearchSettings,
} from "@/common/types";
import { ClientSearchService } from "@/features/clientSearch/clientSearchService";
import { APIEditorSearch } from "@/store/api";
import { selectRemoteBackendURL } from "@/store/slices/backendSlice";
import { fetchCardbacks, selectCardbacks } from "@/store/slices/cardbackSlice";
import { selectQueriesWithoutSearchResults } from "@/store/slices/projectSlice";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";
import { setNotification } from "@/store/slices/toastsSlice";
import { AppDispatch, RootState } from "@/store/store";

//# region async thunk

const typePrefix = "searchResults/fetchCards";

export const mergeSearchResults = (
  a: SearchResults,
  b: SearchResults
): SearchResults => {
  const mergedResults: SearchResults = structuredClone(a);
  for (const [hashKey, searchResults] of Object.entries(b)) {
    if (Object.prototype.hasOwnProperty.call(mergedResults, hashKey)) {
      // initialize the array if it doesn't exist
      mergedResults[hashKey] ??= [];
      // merge the arrays
      const existingIds = new Set(mergedResults[hashKey]);
      mergedResults[hashKey] = [
        ...mergedResults[hashKey],
        ...searchResults.filter((id) => !existingIds.has(id)),
      ];
    } else {
      mergedResults[hashKey] = structuredClone(searchResults);
    }
  }
  return mergedResults;
};

export const doSearch = async (
  state: RootState,
  queriesToSearch: Array<SearchQuery>,
  searchSettings: SearchSettings,
  clientSearchService: ClientSearchService
) => {
  const backendURL = selectRemoteBackendURL(state);
  const localResultsPromise: Promise<SearchResults> =
    clientSearchService.editorSearch(searchSettings, queriesToSearch);
  const remoteResultsPromise: Promise<SearchResults> =
    queriesToSearch.length > 0 && backendURL != null
      ? Array.from(
          Array(
            Math.ceil(queriesToSearch.length / SearchResultsEndpointPageSize)
          ).keys()
        ).reduce(function (promiseChain: Promise<SearchResults>, page: number) {
          return promiseChain.then(async function (
            previousValue: SearchResults
          ) {
            const searchResults = await APIEditorSearch(
              backendURL,
              searchSettings,
              queriesToSearch.slice(
                page * SearchResultsEndpointPageSize,
                (page + 1) * SearchResultsEndpointPageSize
              )
            );
            return { ...previousValue, ...searchResults };
          });
        }, Promise.resolve({}))
      : new Promise(async (resolve) => resolve({}));
  return await Promise.all([localResultsPromise, remoteResultsPromise]).then(
    ([localResults, remoteResults]) =>
      mergeSearchResults(localResults, remoteResults)
  );
};

export const fetchSearchResults = createAppAsyncThunk(
  typePrefix,
  /**
   * concurrently resolve local and remote searches
   */
  async (arg, { getState, extra }) => {
    const state = getState();
    const { clientSearchService } = extra as {
      clientSearchService: ClientSearchService;
    };

    const searchSettings = selectSearchSettings(state);
    const queriesToSearch = selectQueriesWithoutSearchResults(state); // TODO: is there an edge case here when a local directory is added?
    if (queriesToSearch.length === 0) return {};
    return doSearch(
      state,
      queriesToSearch,
      searchSettings,
      clientSearchService
    );
  }
);

export async function fetchSearchResultsAndReportError(dispatch: AppDispatch) {
  try {
    await dispatch(fetchSearchResults()).unwrap();
  } catch (error: any) {
    console.log(error);
    dispatch(
      setNotification([
        typePrefix,
        { name: error.name, message: error.message, level: "error" },
      ])
    );
    return null;
  }
}

//# endregion

//# region slice configuration

const initialState: SearchResultsState = {
  generation: 0,
  searchResults: {},
  status: "idle",
  error: null,
};

export const searchResultsSlice = createAppSlice({
  name: "searchResults",
  initialState,
  reducers: {
    addSearchResults: (state, action) => {
      state.searchResults = { ...state.searchResults, ...action.payload };
    },
    clearSearchResults: (state) => {
      state.generation++;
      state.searchResults = {};
      state.status = "idle";
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchCardbacks.fulfilled, (state) => {
        state.generation++;
      })
      .addCase(fetchSearchResults.pending, (state, action) => {
        state.status = "loading";
      })
      .addCase(fetchSearchResults.fulfilled, (state, action) => {
        state.status = "succeeded";
        Object.assign(state.searchResults, action.payload);
      })
      .addCase(fetchSearchResults.rejected, (state, action) => {
        state.status = "failed";
        state.error = {
          name: action.error.name ?? null,
          message: action.error.message ?? null,
          level: "error",
        };
      });
  },
});

export const { addSearchResults, clearSearchResults } =
  searchResultsSlice.actions;

export default searchResultsSlice.reducer;

//# endregion

//# region selectors

const defaultEmptySearchResults: Array<string> = [];

/**
 * Handle the fallback logic where cardbacks with no query use the common cardback's list of cards.
 */
export const selectSearchResultsForQueryOrDefault = createSelector(
  // TODO: this pattern is awful
  (
    state: RootState,
    query: string | null | undefined,
    cardType: CardType | undefined,
    expansionCode: string | undefined,
    collectorNumber: string | undefined,
    face: Faces
  ) => state.searchResults.searchResults,
  (
    state: RootState,
    query: string | null | undefined,
    cardType: CardType | undefined,
    expansionCode: string | undefined,
    collectorNumber: string | undefined,
    face: Faces
  ) => query,
  (
    state: RootState,
    query: string | null | undefined,
    cardType: CardType | undefined,
    expansionCode: string | undefined,
    collectorNumber: string | undefined,
    face: Faces
  ) => cardType,
  (
    state: RootState,
    query: string | null | undefined,
    cardType: CardType | undefined,
    expansionCode: string | undefined,
    collectorNumber: string | undefined,
    face: Faces
  ) => expansionCode,
  (
    state: RootState,
    query: string | null | undefined,
    cardType: CardType | undefined,
    expansionCode: string | undefined,
    collectorNumber: string | undefined,
    face: Faces
  ) => collectorNumber,
  (
    state: RootState,
    query: string | null | undefined,
    cardType: CardType | undefined,
    expansionCode: string | undefined,
    collectorNumber: string | undefined,
    face: Faces
  ) => face,
  (
    state: RootState,
    query: string | null | undefined,
    cardType: CardType | undefined,
    expansionCode: string | undefined,
    collectorNumber: string | undefined,
    face: Faces
  ) => selectCardbacks(state),
  (
    searchResults,
    query,
    cardType,
    expansionCode,
    collectorNumber,
    face,
    cardbacks
  ) =>
    query != null && query.length > 0 && cardType !== undefined
      ? searchResults[
          computeSearchQueryHashKey({
            query,
            cardType,
            expansionCode,
            collectorNumber,
          })
        ]
      : face === Back
        ? cardbacks
        : defaultEmptySearchResults
);

//# endregion
