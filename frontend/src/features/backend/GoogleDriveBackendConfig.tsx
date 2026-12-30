import React, { useState } from "react";
import Alert from "react-bootstrap/Alert";
import Button from "react-bootstrap/Button";
import Form from "react-bootstrap/Form";

import { ProjectName } from "@/common/constants";
import {
  GoogleDriveResource,
  useAppDispatch,
  useAppSelector,
  useAppStore,
} from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import {
  BackendConfigStep,
  BackendConfigSteps,
  evaluateSteps,
  ValidationState,
} from "@/features/backend/BackendConfigSteps";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import {
  useGoogleDriveIndexSize,
  useHasGoogleDriveIndex,
} from "@/features/clientSearch/clientSearchHooks";
import { DriveMetadata } from "@/features/googleDrive/GoogleDriveService";
import { parseGoogleDriveResources } from "@/features/googleDrive/parseGoogleDriveResources";
import { useGetTagsQuery } from "@/store/api";
import {
  selectGoogleDriveInput,
  setGoogleDriveInput,
} from "@/store/slices/backendSlice";
import { setNotification } from "@/store/slices/toastsSlice";

export const GoogleDriveBackendConfig = () => {
  const { clientSearchService, forceUpdate } = useClientSearchContext();
  const hasGoogleDriveIndex = useHasGoogleDriveIndex();
  const googleDriveIndexSize = useGoogleDriveIndexSize();
  const getTagsQuery = useGetTagsQuery();
  const dispatch = useAppDispatch();
  const store = useAppStore();

  const [validationStatus, setValidationStatus] = useState<
    Array<ValidationState>
  >([]);
  const input = useAppSelector(selectGoogleDriveInput);
  const connecting = validationStatus.includes(ValidationState.IN_PROGRESS);

  const steps: Array<BackendConfigStep> = [
    {
      label: "Validating Google Drive links and IDs",
      callable: async () => ({
        success: true,
        nextArg: parseGoogleDriveResources(input),
      }),
    },
    {
      label: "Checking public access",
      callable: async (resources: GoogleDriveResource[]) => ({
        success: true,
        nextArg: await clientSearchService.resolveGoogleDriveResources(
          resources
        ),
      }),
    },
    {
      label: "Indexing images",
      callable: async (files: DriveMetadata[]) => {
        await clientSearchService.indexGoogleDrive(
          dispatch,
          forceUpdate,
          getTagsQuery.data,
          files
        );
        return { success: true };
      },
    },
  ];

  const connectGoogleDriveResources = () =>
    evaluateSteps(steps, setValidationStatus, (error) =>
      dispatch(
        setNotification([
          Math.random().toString(),
          {
            name: "Google Drive error",
            message: error.message,
            level: "error",
          },
        ])
      )
    );
  const clearGoogleDriveResources = async () => {
    await clientSearchService.clearGoogleDriveIndex(store.getState(), dispatch);
    forceUpdate();
    if (hasGoogleDriveIndex) {
      dispatch(
        setNotification([
          Math.random().toString(),
          {
            name: `Removed Google Drive resources`,
            message: null,
            level: "info",
          },
        ])
      );
    }
    dispatch(setGoogleDriveInput(""));
    setValidationStatus([]);
  };

  return (
    <>
      <h4>Google Drive</h4>
      {hasGoogleDriveIndex && (
        <Alert variant="success">
          You have <b>{(googleDriveIndexSize ?? 0).toLocaleString()}</b> Google
          Drive images indexed.
          <br />
          <br />
          <div className="d-grid gap-0">
            <Button
              disabled={connecting}
              variant="danger"
              onClick={clearGoogleDriveResources}
            >
              <RightPaddedIcon bootstrapIconName="eject" />
              Disconnect
            </Button>
          </div>
        </Alert>
      )}
      <Form.Group controlId="google-drive-resources" className="mb-3">
        <p id="google-drive-instructions">
          Enter Google Drive links or URLs for files and folders you&apos;d like
          to connect {ProjectName} to. Files must be publicly accessible to be
          indexed (&quot;Anyone with the link&quot;). One link or URL per line.
        </p>
        <Form.Control
          as="textarea"
          aria-label="Google Drive links or IDs"
          aria-describedby="google-drive-instructions"
          rows={4}
          spellCheck={false}
          value={input}
          disabled={connecting}
          onChange={(event) => {
            dispatch(setGoogleDriveInput(event.target.value));
            setValidationStatus([]);
          }}
        />
      </Form.Group>
      <BackendConfigSteps validationStatus={validationStatus} steps={steps} />
      <div className="d-grid">
        <Button
          variant="outline-primary"
          disabled={connecting || !input.trim()}
          onClick={connectGoogleDriveResources}
        >
          <RightPaddedIcon bootstrapIconName="plus-circle" />
          {hasGoogleDriveIndex ? "Reindex Resources" : "Index Resources"}
        </Button>
      </div>
    </>
  );
};
