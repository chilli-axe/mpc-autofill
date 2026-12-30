import React, { useState } from "react";
import Alert from "react-bootstrap/Alert";
import Button from "react-bootstrap/Button";
import Col from "react-bootstrap/Col";
import Row from "react-bootstrap/Row";

import { ProjectName } from "@/common/constants";
import { useAppDispatch, useAppStore } from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import { MakePlayingCardsLink } from "@/components/MakePlayingCardsLink";
import {
  BackendConfigStep,
  BackendConfigSteps,
  evaluateSteps,
  ValidationState,
} from "@/features/backend/BackendConfigSteps";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import {
  useLocalFilesDirectoryHandle,
  useLocalFilesDirectoryIndexSize,
} from "@/features/clientSearch/clientSearchHooks";
import { api, useGetTagsQuery } from "@/store/api";
import { useRemoteBackendConfigured } from "@/store/slices/backendSlice";
import { setNotification } from "@/store/slices/toastsSlice";

export function useChooseLocalFolder() {
  const { clientSearchService, forceUpdate } = useClientSearchContext();
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const remote = useRemoteBackendConfigured();
  const prefetchTags = api.usePrefetch("getTags");

  const [validationStatus, setValidationStatus] = useState<
    Array<ValidationState>
  >([]);
  const steps: Array<BackendConfigStep> = [
    {
      label: "Choosing directory",
      callable: async () => {
        if (remote) prefetchTags(undefined);
        try {
          const handle: FileSystemDirectoryHandle =
            // @ts-ignore
            await window.showDirectoryPicker({ mode: "readwrite" });
          return { success: true, nextArg: handle };
        } catch (error) {
          if (!(error instanceof DOMException)) {
            dispatch(
              setNotification([
                Math.random().toString(),
                {
                  name: "Opening Local Folders is Unsupported",
                  message:
                    "Your browser doesn't support opening local folders. Sorry about that!",
                  level: "warning",
                },
              ])
            );
          }
          return { success: false };
        }
      },
    },
    {
      label: "Indexing files",
      callable: async (handle: FileSystemDirectoryHandle) => {
        const state = store.getState();
        await clientSearchService.setDirectoryHandle(
          handle,
          state,
          dispatch,
          forceUpdate,
          remote ? api.endpoints.getTags.select()(state).data : undefined
        );
        return { success: true };
      },
    },
  ];

  const chooseDirectory = () =>
    evaluateSteps(steps, setValidationStatus, (error) =>
      dispatch(
        setNotification([
          Math.random().toString(),
          {
            name: "Local folder error",
            message: error.message,
            level: "error",
          },
        ])
      )
    );

  return {
    chooseDirectory,
    choosing: validationStatus.includes(ValidationState.IN_PROGRESS),
    steps,
    validationStatus,
    reset: () => setValidationStatus([]),
  };
}

export const LocalFolderBackendConfig = () => {
  const { clientSearchService, forceUpdate } = useClientSearchContext();
  const directoryHandle = useLocalFilesDirectoryHandle();
  const directoryIndexSize = useLocalFilesDirectoryIndexSize();
  const getTagsQuery = useGetTagsQuery();
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const { chooseDirectory, choosing, steps, validationStatus, reset } =
    useChooseLocalFolder();

  const clearDirectoryChoice = async () => {
    await clientSearchService.clearLocalFilesIndex(store.getState(), dispatch);
    forceUpdate();
    if (directoryHandle !== undefined) {
      dispatch(
        setNotification([
          Math.random().toString(),
          {
            name: `Removed ${directoryHandle.name}`,
            message: null,
            level: "info",
          },
        ])
      );
    }
    reset();
  };
  return (
    <>
      <h4>Local Folder</h4>
      {directoryHandle !== undefined && (
        <Alert variant="success">
          You&apos;re connected to <b>{directoryHandle.name}</b>, with{" "}
          <b>{directoryIndexSize ?? 0}</b> images indexed.
          <Row className="gx-1 pt-2">
            <Col xs={6}>
              <div className="d-grid gap-0">
                <Button
                  variant="primary"
                  onClick={async () =>
                    clientSearchService.indexDirectory(
                      dispatch,
                      forceUpdate,
                      getTagsQuery.data
                    )
                  }
                >
                  <RightPaddedIcon bootstrapIconName="arrow-repeat" />
                  Synchronise
                </Button>
              </div>
            </Col>
            <Col xs={6}>
              <div className="d-grid gap-0">
                <Button variant="danger" onClick={clearDirectoryChoice}>
                  <RightPaddedIcon bootstrapIconName="eject" />
                  Disconnect
                </Button>
              </div>
            </Col>
          </Row>
        </Alert>
      )}
      <p>
        Choose a folder on your computer you&apos;d like to connect{" "}
        {ProjectName} to.
      </p>
      <ul>
        <li>
          Image files in this folder are searchable in the {ProjectName} editor.
        </li>
        <li>
          You can generate XML files referring to images in this folder to
          upload to <MakePlayingCardsLink />.
        </li>
        <li>Any files you download will go into this folder.</li>
      </ul>
      <p>
        This feature only works in <b>Google Chrome</b>.
      </p>
      <BackendConfigSteps validationStatus={validationStatus} steps={steps} />
      <Row className="g-0">
        <Button
          variant="outline-primary"
          onClick={chooseDirectory}
          disabled={choosing || directoryHandle !== undefined}
        >
          <RightPaddedIcon bootstrapIconName="plus-circle" />
          Choose Folder
        </Button>
      </Row>
    </>
  );
};
