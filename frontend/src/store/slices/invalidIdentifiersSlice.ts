import { createSelector, PayloadAction } from "@reduxjs/toolkit";

import {
  createAppSlice,
  Faces,
  InvalidIdentifiersState,
  SearchQuery,
} from "@/common/types";
import { RootState } from "@/store/store";

//# region slice configuration

const initialState: InvalidIdentifiersState = { invalidIdentifiers: [] };

export interface InvalidIdentifier {
  slot: number;
  face: Faces;
  searchQuery: SearchQuery;
  identifier: string;
}

export const invalidIdentifiersSlice = createAppSlice({
  name: "invalidIdentifiers",
  initialState,
  reducers: {
    recordInvalidIdentifiers: (
      state,
      action: PayloadAction<InvalidIdentifier[]>
    ) => {
      for (const { slot, face, searchQuery, identifier } of action.payload) {
        state.invalidIdentifiers[slot] ??= { front: null, back: null };
        state.invalidIdentifiers[slot][face] = [searchQuery, identifier];
      }
    },
    clearInvalidIdentifiers: (state) => {
      state.invalidIdentifiers = [];
    },
  },
});

export default invalidIdentifiersSlice.reducer;
export const { recordInvalidIdentifiers, clearInvalidIdentifiers } =
  invalidIdentifiersSlice.actions;

//# endregion

//# region selectors

export const selectInvalidIdentifiers = createSelector(
  (state: RootState) => state.invalidIdentifiers.invalidIdentifiers,
  (invalidIdentifiers) => invalidIdentifiers.filter((item) => item != null)
);
export const selectInvalidIdentifiersCount = createSelector(
  (state: RootState) => selectInvalidIdentifiers(state),
  (invalidIdentifiers) => invalidIdentifiers.length
);

//# endregion
