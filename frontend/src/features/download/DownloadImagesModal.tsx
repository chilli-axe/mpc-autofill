import React from "react";
import Button from "react-bootstrap/Button";
import Modal from "react-bootstrap/Modal";

import { CardDocument, Slots, useAppSelector } from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import {
  useDeselectSlots,
  useQueueImageDownloads,
} from "@/features/download/downloadImages";
import { useDoImagesZipDownload } from "@/features/download/downloadImagesZip";
import { selectIsImagesZipDownloading } from "@/store/slices/fileDownloadsSlice";

interface DownloadImagesModalProps {
  cardDocuments: Array<CardDocument>;
  slots: Slots;
  show: boolean;
  handleClose: {
    (): void;
    (event: React.MouseEvent<HTMLButtonElement, MouseEvent>): void;
  };
}

export function DownloadImagesModal({
  cardDocuments,
  slots,
  show,
  handleClose,
}: DownloadImagesModalProps) {
  const isImagesZipDownloading = useAppSelector(selectIsImagesZipDownloading);
  const queueImageDownloads = useQueueImageDownloads();
  const doImagesZipDownload = useDoImagesZipDownload();
  const deselectSlots = useDeselectSlots();

  const n = cardDocuments.length;

  const downloadIndividually = () => {
    queueImageDownloads(cardDocuments);
    deselectSlots(slots);
    handleClose();
  };
  const downloadZip = () => {
    doImagesZipDownload(cardDocuments, () => deselectSlots(slots));
    handleClose();
  };

  return (
    <Modal show={show} onHide={handleClose} data-testid="download-images-modal">
      <Modal.Header closeButton>
        <Modal.Title>Download Images</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        How would you like to download <b>{n}</b> image{n !== 1 ? "s" : ""}?
        {isImagesZipDownloading && (
          <p className="mt-3 mb-0 text-muted">
            You can download another ZIP once the current one has finished.
          </p>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button
          variant="secondary"
          disabled={!show}
          onClick={downloadIndividually}
        >
          <RightPaddedIcon bootstrapIconName="images" /> Individual Files
        </Button>
        <Button
          variant="primary"
          disabled={!show || isImagesZipDownloading}
          onClick={downloadZip}
        >
          <RightPaddedIcon bootstrapIconName="file-zip" /> ZIP
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
