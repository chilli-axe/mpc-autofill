import { CardDocument, useAppDispatch } from "@/common/types";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { downloadFile, useManagedDownload } from "@/features/download/download";
import {
  getFullImageURL,
  getImageFileName,
} from "@/features/download/imageDownload";
import { writeImageZip } from "@/features/download/imageZip";
import { StoredZip, ZipTooLargeMessage } from "@/features/download/zipTargets";
import { setNotification } from "@/store/slices/toastsSlice";

const ZipName = "images.zip";

export function useDoImagesZipDownload() {
  const dispatch = useAppDispatch();
  const download = useManagedDownload();
  const { clientSearchService } = useClientSearchContext();

  return (cards: Array<CardDocument>, zip: StoredZip) =>
    download(
      "image-zip",
      ZipName,
      async ({ signal, setProgress, runTask }) => {
        const total = cards.length;
        setProgress(0, total);
        try {
          const failed = await writeImageZip(
            zip.writable,
            cards.map((card) => ({
              fileName: getImageFileName(card),
              url: getFullImageURL(card),
            })),
            {
              signal,
              runTask,
              onProgress: (completed) => setProgress(completed, total),
            }
          );
          if (failed.length === total)
            throw new Error("None of your images could be downloaded.");
          const file = await zip.handle.getFile();
          signal.throwIfAborted();
          await downloadFile(file, undefined, ZipName, clientSearchService);
          const missingFileNames = failed.map(({ fileName }) => fileName);
          if (missingFileNames.length > 0) {
            dispatch(
              setNotification([
                crypto.randomUUID(),
                {
                  name: "Some Images Are Missing",
                  message:
                    `Failed to download ${failed.length} of ${total} images: ` +
                    missingFileNames.join(", "),
                  level: "warning",
                },
              ])
            );
          }
          return { missingFileNames };
        } catch (error) {
          await zip.remove();
          if (
            error instanceof DOMException &&
            error.name === "QuotaExceededError"
          ) {
            throw new Error(ZipTooLargeMessage);
          }
          throw error;
        }
      },
      "coordinator"
    );
}
