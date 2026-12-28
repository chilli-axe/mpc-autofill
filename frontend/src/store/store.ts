import { isAction, MiddlewareAPI } from "@reduxjs/toolkit";
import {
  combineReducers,
  configureStore,
  isRejectedWithValue,
  Tuple,
  UnknownAction,
} from "@reduxjs/toolkit";

import { clientSearchService } from "@/features/clientSearch/clientSearchService";
import { api } from "@/store/api";
import { listenerMiddleware } from "@/store/listenerMiddleware";
import { emptyHistory, updateProjectHistory } from "@/store/projectHistory";
import backendReducer, {
  selectRemoteBackendConfigured,
} from "@/store/slices/backendSlice";
import cardbacksReducer from "@/store/slices/cardbackSlice";
import cardDocumentsReducer from "@/store/slices/cardDocumentsSlice";
import favoritesReducer from "@/store/slices/favoritesSlice";
import fileDownloadsReducer from "@/store/slices/fileDownloadsSlice";
import finishSettingsReducer from "@/store/slices/finishSettingsSlice";
import invalidIdentifiersReducer from "@/store/slices/invalidIdentifiersSlice";
import modalsReducer from "@/store/slices/modalsSlice";
import projectReducer from "@/store/slices/projectSlice";
import searchResultsReducer from "@/store/slices/searchResultsSlice";
import searchSettingsReducer from "@/store/slices/searchSettingsSlice";
import sourceDocumentsReducer from "@/store/slices/sourceDocumentsSlice";
import toastsReducer, { setNotification } from "@/store/slices/toastsSlice";
import viewSettingsReducer from "@/store/slices/viewSettingsSlice";

const appReducer = combineReducers({
  [api.reducerPath]: api.reducer,
  viewSettings: viewSettingsReducer,
  finishSettings: finishSettingsReducer,
  searchSettings: searchSettingsReducer,
  searchResults: searchResultsReducer,
  cardDocuments: cardDocumentsReducer,
  cardbacks: cardbacksReducer,
  sourceDocuments: sourceDocumentsReducer,
  project: projectReducer,
  backend: backendReducer,
  toasts: toastsReducer,
  modals: modalsReducer,
  invalidIdentifiers: invalidIdentifiersReducer,
  fileDownloads: fileDownloadsReducer,
  favorites: favoritesReducer,
});

const initialState = {
  ...appReducer(undefined, { type: "@@INIT" }),
  projectHistory: emptyHistory,
};

export type RootState = typeof initialState;

function rootReducer(state = initialState, action: UnknownAction): RootState {
  const { projectHistory, ...current } = state;
  const next = appReducer(current, action);
  const updated = updateProjectHistory(state, next.project, action);
  if (next === current && updated.projectHistory === projectHistory)
    return state;
  return { ...next, ...updated };
}

//# region middleware

/**
 * Whenever a RTK Query API request fails, display the response's error message to the user as a toast.
 */
const rtkQueryErrorLogger =
  (api: MiddlewareAPI) =>
  (next: (action: unknown) => unknown) =>
  (action: unknown) => {
    if (!isAction(action)) {
      return;
    }

    const backendConfigured = selectRemoteBackendConfigured(api.getState());
    if (
      backendConfigured &&
      isRejectedWithValue(action) &&
      action.payload != null
    ) {
      // dispatch the error to the store for displaying in a toast to the user
      const data = (
        action.payload as {
          data?: { name?: string | null; message?: string | null };
        }
      )?.data;
      api.dispatch(
        setNotification([
          action.type,
          {
            name: data?.name ?? null,
            message: data?.message ?? null,
            level: "error",
          },
        ])
      );
    }

    return next(action);
  };

//# endregion

export const setupStore = (preloadedState?: Partial<RootState>) => {
  return configureStore({
    reducer: rootReducer,
    preloadedState: preloadedState && { ...initialState, ...preloadedState },
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({
        thunk: {
          extraArgument: { clientSearchService },
        },
      })
        .prepend(listenerMiddleware.middleware)
        .concat(new Tuple(api.middleware, rtkQueryErrorLogger)),
  });
};

const store = setupStore();

export type AppStore = ReturnType<typeof setupStore>;
export type AppDispatch = AppStore["dispatch"];

export default store;
