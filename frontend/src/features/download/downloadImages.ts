import { getWorkerImageURL } from "@/common/image";
import { SourceType } from "@/common/schema_types";
import { CardDocument, Slots, useAppDispatch } from "@/common/types";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { downloadFile, useDoFileDownload } from "@/features/download/download";
import { useRecordDownloadCounts } from "@/store/api";
import { showDownloadImagesModal } from "@/store/slices/modalsSlice";
import { bulkSetMemberSelection } from "@/store/slices/projectSlice";
import { setNotification } from "@/store/slices/toastsSlice";

export const getFullImageURL = (
  cardDocument: CardDocument
): string | undefined => getWorkerImageURL(cardDocument, "full", 1500);

export const getImageFileName = (cardDocument: CardDocument): string =>
  `${cardDocument.name} (${cardDocument.identifier}).${cardDocument.extension}`;

export function useDoImageDownload(): (
  cardDocument: CardDocument
) => Promise<void> {
  const doFileDownload = useDoFileDownload();
  const { clientSearchService } = useClientSearchContext();

  async function doImageDownload(cardDocument: CardDocument): Promise<boolean> {
    try {
      const imageURL = getFullImageURL(cardDocument);
      if (!imageURL) {
        return Promise.reject(
          `Failed to formulate download URL for ${cardDocument.name} (${cardDocument.identifier})`
        );
      }
      try {
        await downloadFile(
          undefined,
          new URL(imageURL),
          getImageFileName(cardDocument),
          clientSearchService
        );
      } catch (err) {
        return Promise.reject(
          `Failed to download ${cardDocument.name} (${cardDocument.identifier})`
        );
      }
      return true;
    } catch (e) {
      return Promise.reject(
        `Failed to download ${cardDocument.name} (${cardDocument.identifier})`
      );
    }
  }

  return (cardDocument) =>
    doFileDownload("image", cardDocument.name, () =>
      doImageDownload(cardDocument)
    );
}

export function useQueueImageDownloads(): (
  cardDocuments: Array<CardDocument>
) => void {
  const dispatch = useAppDispatch();
  const queueImageDownload = useDoImageDownload();
  const recordDownloadCounts = useRecordDownloadCounts();

  return (cardDocuments) => {
    cardDocuments.map(queueImageDownload);
    recordDownloadCounts(cardDocuments.map((card) => card.identifier));
    const n = cardDocuments.length;
    dispatch(
      setNotification([
        Math.random().toString(),
        {
          name: "Enqueued Downloads",
          message: `Enqueued ${n} image download${n != 1 ? "s" : ""}!`,
          level: "info",
        },
      ])
    );
  };
}

export function useDeselectSlots(): (slots: Slots) => void {
  const dispatch = useAppDispatch();

  return (slots) => {
    if (slots.length > 0) {
      dispatch(bulkSetMemberSelection({ selectedStatus: false, slots }));
    }
  };
}

/**
 * Only images from Google Drive can be downloaded, so any others are ignored.
 * If there are multiple images, this asks the user whether to download them individually or as a zip.
 * Any `slots` specified are deselected once the download starts.
 */
export function useDownloadImages(): (
  cardDocuments: Array<CardDocument>,
  slots?: Slots
) => void {
  const dispatch = useAppDispatch();
  const queueImageDownloads = useQueueImageDownloads();
  const deselectSlots = useDeselectSlots();

  return (cardDocuments, slots = []) => {
    const downloadableCardDocuments = cardDocuments.filter(
      (cardDocument) => cardDocument?.sourceType === SourceType.GoogleDrive
    );
    if (downloadableCardDocuments.length > 1) {
      dispatch(
        showDownloadImagesModal({
          identifiers: downloadableCardDocuments.map(
            ({ identifier }) => identifier
          ),
          slots,
        })
      );
    } else {
      queueImageDownloads(downloadableCardDocuments);
      deselectSlots(slots);
    }
  };
}
