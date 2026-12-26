import {
  CardDocument,
  FileDownloadStatus,
  Notification,
  useAppDispatch,
} from "@/common/types";
import {
  getFullImageURL,
  getImageFileName,
} from "@/features/download/downloadImages";
import { writeImageZip } from "@/features/download/imageZip";
import { openZipTarget } from "@/features/download/zipTargets";
import { useRecordDownloadCounts } from "@/store/api";
import {
  enqueueDownload,
  setDownloadProgress,
  startDownload,
  stopDownload,
} from "@/store/slices/fileDownloadsSlice";
import { setNotification } from "@/store/slices/toastsSlice";

const ZipName = "images.zip";

const abortControllers = new Map<string, AbortController>();

export const cancelImagesZipDownload = (downloadId: string) =>
  abortControllers.get(downloadId)?.abort();

/**
 * This doesn't go through the download queue because the user is asked where to save the zip as soon as they click.
 */
export function useDoImagesZipDownload(): (
  cardDocuments: Array<CardDocument>,
  onStart: () => void
) => Promise<void> {
  const dispatch = useAppDispatch();
  const recordDownloadCounts = useRecordDownloadCounts();

  return async (cardDocuments, onStart) => {
    const downloadId = Math.random().toString();
    const notify = (notification: Notification) =>
      dispatch(
        setNotification([`download-${downloadId}-failed`, notification])
      );
    const notifyFailure = (error: Error) =>
      notify({
        name: "Download Failed",
        message: error.message,
        level: "error",
      });

    const estimatedSize = cardDocuments.reduce(
      (total, { size }) => total + size,
      0
    );
    const target = await openZipTarget(ZipName, estimatedSize).catch(
      (error) => {
        notifyFailure(error);
        return null;
      }
    );
    if (target === null) {
      return;
    }
    onStart();
    recordDownloadCounts(cardDocuments.map((card) => card.identifier));

    const abortController = new AbortController();
    abortControllers.set(downloadId, abortController);
    const total = cardDocuments.length;
    const now = new Date().toString();
    dispatch(
      enqueueDownload({
        id: downloadId,
        type: "image-zip",
        name: ZipName,
        enqueuedTimestamp: now,
      })
    );
    dispatch(startDownload({ id: downloadId, startedTimestamp: now }));

    const setCompleted = (completed: number) =>
      dispatch(
        setDownloadProgress({ id: downloadId, progress: { completed, total } })
      );
    const stop = (
      status: FileDownloadStatus,
      missingFileNames?: Array<string>
    ) =>
      dispatch(
        stopDownload({
          id: downloadId,
          status,
          completedTimestamp: new Date().toString(),
          missingFileNames,
        })
      );

    setCompleted(0);
    try {
      const failedImages = await writeImageZip(
        target,
        cardDocuments.map((cardDocument) => ({
          fileName: getImageFileName(cardDocument),
          url: getFullImageURL(cardDocument),
        })),
        { signal: abortController.signal, onProgress: setCompleted }
      );
      if (failedImages.length === total) {
        throw new Error("None of your images could be downloaded.");
      }
      const missingFileNames = failedImages.map(({ fileName }) => fileName);
      stop("success", missingFileNames);
      if (missingFileNames.length > 0) {
        notify({
          name: "Some Images Are Missing",
          message:
            `Failed to download ${missingFileNames.length} of ${total} images: ` +
            missingFileNames.join(", "),
          level: "warning",
        });
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        stop("terminated");
      } else {
        stop("failed");
        notifyFailure(error as Error);
      }
    } finally {
      abortControllers.delete(downloadId);
    }
  };
}
