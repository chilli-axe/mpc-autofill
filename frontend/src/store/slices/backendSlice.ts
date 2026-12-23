/**
 * State management for the backend that the store should communicate with as configured by the user.
 */

import { PayloadAction } from "@reduxjs/toolkit";

import { ProjectName } from "@/common/constants";
import { BackendState, createAppSlice, useAppSelector } from "@/common/types";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import {
  useHasGoogleDriveIndex,
  useLocalFilesDirectoryHandle,
} from "@/features/clientSearch/clientSearchHooks";
import { useGetBackendInfoQuery } from "@/store/api";
import { RootState } from "@/store/store";

//# region slice configuration

const initialState: BackendState = {
  url: null,
  googleDriveInput: "",
};

export const backendSlice = createAppSlice({
  name: "backend",
  initialState,
  reducers: {
    setGoogleDriveInput: (state, action: PayloadAction<string>) => {
      state.googleDriveInput = action.payload;
    },
    setURL: (state, action) => {
      state.url = action.payload;
    },
    clearURL: (state) => {
      state.url = null;
    },
  },
});

export const { setURL, clearURL, setGoogleDriveInput } = backendSlice.actions;
export default backendSlice.reducer;

//# endregion

//# region selectors

export const selectGoogleDriveInput = (state: RootState) =>
  state.backend.googleDriveInput;
export const selectRemoteBackendURL = (state: RootState) => state.backend.url;
export const selectRemoteBackendConfigured = (state: RootState) =>
  selectRemoteBackendURL(state) != null;

//# endregion

//# region hooks

export const useRemoteBackendConfigured = (): boolean => {
  return useAppSelector(selectRemoteBackendConfigured);
};

export const useLocalBackendConfigured = (): boolean => {
  const directoryHandle = useLocalFilesDirectoryHandle();
  return directoryHandle !== undefined;
};

export const useGoogleDriveBackendConfigured = (): boolean => {
  return useHasGoogleDriveIndex();
};

export const useAnyBackendConfigured = (): boolean => {
  const remoteBackendConfigured = useRemoteBackendConfigured();
  const localBackendConfigured = useLocalBackendConfigured();
  const googleDriveBackendConfigured = useGoogleDriveBackendConfigured();
  return (
    remoteBackendConfigured ||
    localBackendConfigured ||
    googleDriveBackendConfigured
  );
};

export function useProjectName() {
  const backendInfoQuery = useGetBackendInfoQuery();
  return (
    (backendInfoQuery.isSuccess ? backendInfoQuery.data?.name : null) ??
    ProjectName
  );
}

//# endregion
