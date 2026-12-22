import { useEffect } from "react";

import { BackendType } from "@/common/types";
import {
  useGoogleDriveBackendConfigured,
  useLocalBackendConfigured,
  useRemoteBackendConfigured,
} from "@/store/slices/backendSlice";
import { Toggle } from "@/vendor/react-bootstrap-toggle";

interface SourceBackendFilterProps {
  backendType: BackendType;
  setBackendType: (value: BackendType) => void;
}

export const SourceBackendFilter = ({
  backendType,
  setBackendType,
}: SourceBackendFilterProps) => {
  const remoteBackendConfigured = useRemoteBackendConfigured();
  const localFilesBackendConfigured = useLocalBackendConfigured();
  const googleDriveBackendConfigured = useGoogleDriveBackendConfigured();
  const localBackendConfigured =
    localFilesBackendConfigured || googleDriveBackendConfigured;

  useEffect(() => {
    if (localBackendConfigured && !remoteBackendConfigured)
      setBackendType("local");
    else if (!localBackendConfigured && remoteBackendConfigured)
      setBackendType("remote");
  }, [localBackendConfigured, remoteBackendConfigured]);

  return (
    <>
      <h5>Source Backend</h5>
      <Toggle
        onChange={(remote) => setBackendType(remote ? "remote" : "local")}
        on="Remote"
        off="Local"
        active={backendType === "remote"}
        disabled={!(remoteBackendConfigured && localBackendConfigured)}
      />
    </>
  );
};
