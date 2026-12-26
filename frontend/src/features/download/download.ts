import { saveAs } from "file-saver";
import { createContext, useContext } from "react";

import {
  FileDownloadStatus,
  FileDownloadType,
  useAppDispatch,
} from "@/common/types";
import { ClientSearchService } from "@/features/clientSearch/clientSearchService";
import { DownloadQueue } from "@/features/download/downloadQueue";
import {
  enqueueDownload,
  setDownloadProgress,
  startDownload,
  stopDownload,
} from "@/store/slices/fileDownloadsSlice";
import { setNotification } from "@/store/slices/toastsSlice";

const downloadContext = createContext<DownloadQueue | undefined>(undefined);
export const DownloadContextProvider = downloadContext.Provider;

export function useDownloadContext(): DownloadQueue {
  const context = useContext(downloadContext);
  if (!context) {
    throw new Error("Attempted to use downloadContext outside of provider");
  }
  return context;
}

export const downloadFile = async (
  fileContents: any | undefined,
  fileURL: URL | undefined,
  fileName: string,
  clientSearchService: ClientSearchService
) => {
  if (fileContents !== undefined && fileURL !== undefined) {
    throw new Error("cannot specify fileContents and fileURL");
  } else if (fileContents === undefined && fileURL === undefined) {
    throw new Error("cannot specify neither fileContents nor fileURL");
  }
  const fetchedFileContents =
    fileURL !== undefined
      ? await fetch(fileURL.href).then((response) => response.blob())
      : fileContents;

  if (await clientSearchService.hasLocalFilesDirectoryHandle()) {
    const fileHandle = await clientSearchService
      .getLocalFilesDirectoryHandle()
      .then((handle) =>
        handle!.getFileHandle(fileName, {
          create: true,
        })
      );
    const writable = await fileHandle.createWritable();
    await writable.write(fetchedFileContents);
    await writable.close();
  } else {
    saveAs(fetchedFileContents, fileName);
  }
};

interface DownloadWork {
  signal: AbortSignal;
  setProgress: (completed: number, total: number) => void;
  runTask: <T>(work: () => Promise<T>) => Promise<T>;
}

type DownloadResult = boolean | { missingFileNames: Array<string> };

export function useManagedDownload() {
  const queue = useDownloadContext();
  const dispatch = useAppDispatch();

  return async (
    type: FileDownloadType,
    name: string,
    work: (context: DownloadWork) => Promise<DownloadResult>,
    schedule: "queued" | "coordinator"
  ) => {
    const id = Math.random().toString();
    const controller = queue.register(id);
    const { signal } = controller;
    dispatch(
      enqueueDownload({
        id,
        type,
        name,
        enqueuedTimestamp: new Date().toString(),
      })
    );

    const start = () => {
      dispatch(startDownload({ id, startedTimestamp: new Date().toString() }));
      return work({
        signal,
        setProgress: (completed, total) =>
          dispatch(setDownloadProgress({ id, progress: { completed, total } })),
        runTask: (task) => queue.run(controller, task, "part"),
      });
    };

    let status: FileDownloadStatus;
    let missingFileNames: Array<string> | undefined;
    try {
      const result = await (schedule === "queued"
        ? queue.run(controller, start)
        : start());
      status = result ? "success" : "failed";
      if (typeof result === "object")
        missingFileNames = result.missingFileNames;
    } catch (error) {
      if (signal.aborted) {
        status = "terminated";
      } else {
        status = "failed";
        if (schedule === "coordinator") queue.cancel(id);
        dispatch(
          setNotification([
            `download-${id}-failed`,
            {
              name: "Download Failed",
              message: error instanceof Error ? error.message : String(error),
              level: "error",
            },
          ])
        );
      }
    } finally {
      queue.finish(id);
    }
    dispatch(
      stopDownload({
        id,
        status,
        missingFileNames,
        completedTimestamp: new Date().toString(),
      })
    );
  };
}

/**
 * This hook returns a function you can call to wrap file downloading functions.
 * Wrapping the function like this hooks your download into the download manager system.
 * When calling the returned function, you need to specify:
 *   1. The type of file you're downloading (so we can show the appropriate icon)
 *   2. The name of the file you're downloading
 *   3. An async function which accepts no arguments and does the actual downloading work,
 *      resolving to a boolean indicating whether the download was a success.
 */
export function useDoFileDownload(): (
  type: FileDownloadType,
  name: string,
  work: () => Promise<boolean>
) => Promise<void> {
  const download = useManagedDownload();
  return (type: FileDownloadType, name: string, work: () => Promise<boolean>) =>
    download(type, name, work, "queued");
}

export function useTerminateQueuedDownloads() {
  const queue = useDownloadContext();
  return () => queue.terminateQueuedDownloads();
}
