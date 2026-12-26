import { SourceType } from "@/common/schema_types";
import { CardDocument, Slots, useAppDispatch } from "@/common/types";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { downloadFile, useDoFileDownload } from "@/features/download/download";
import { useDoImagesZipDownload } from "@/features/download/downloadImagesZip";
import {
  fetchImage,
  getFullImageURL,
  getImageFileName,
} from "@/features/download/imageDownload";
import { StoredZip } from "@/features/download/zipTargets";
import { useRecordDownloadCounts } from "@/store/api";
import { showDownloadImagesModal } from "@/store/slices/modalsSlice";
import { bulkSetMemberSelection } from "@/store/slices/projectSlice";
import { setNotification } from "@/store/slices/toastsSlice";

export function useDoImageDownload() {
  const doFileDownload = useDoFileDownload();
  const { clientSearchService } = useClientSearchContext();

  return (card: CardDocument) =>
    doFileDownload("image", card.name, async () => {
      const image = await fetchImage(getFullImageURL(card))
        .then((response) => response.blob())
        .catch(() => {
          throw new Error(
            `Failed to download ${card.name} (${card.identifier})`
          );
        });
      await downloadFile(
        image,
        undefined,
        getImageFileName(card),
        clientSearchService
      );
      return true;
    });
}

export function useQueueImageDownloads() {
  const dispatch = useAppDispatch();
  const queueImageDownload = useDoImageDownload();
  const downloadZip = useDoImagesZipDownload();
  const recordDownloadCounts = useRecordDownloadCounts();

  return (
    cardDocuments: Array<CardDocument>,
    slots: Slots,
    zip?: StoredZip
  ) => {
    recordDownloadCounts(cardDocuments.map((card) => card.identifier));
    if (slots.length > 0) {
      dispatch(bulkSetMemberSelection({ selectedStatus: false, slots }));
    }
    if (zip) return downloadZip(cardDocuments, zip);
    cardDocuments.forEach(queueImageDownload);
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
      queueImageDownloads(downloadableCardDocuments, slots);
    }
  };
}
