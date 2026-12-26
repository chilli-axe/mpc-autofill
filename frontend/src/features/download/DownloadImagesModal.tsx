import React, { useEffect, useState } from "react";
import Button from "react-bootstrap/Button";
import Modal from "react-bootstrap/Modal";

import { Cardback } from "@/common/constants";
import { Slots, useAppSelector } from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import { useQueueImageDownloads } from "@/features/download/downloadImages";
import {
  openZipTarget,
  ZipTooLargeMessage,
} from "@/features/download/zipTargets";
import { selectCardDocumentsByIdentifiers } from "@/store/slices/cardDocumentsSlice";
import { selectIsImagesZipDownloading } from "@/store/slices/fileDownloadsSlice";
import { Toggle } from "@/vendor/react-bootstrap-toggle";

interface DownloadImagesModalProps {
  identifiers: Array<string>;
  slots: Slots;
  show: boolean;
  handleClose: {
    (): void;
    (event: React.MouseEvent<HTMLButtonElement, MouseEvent>): void;
  };
}

export function DownloadImagesModal({
  identifiers,
  slots,
  show,
  handleClose,
}: DownloadImagesModalProps) {
  const cardDocumentsByIdentifier = useAppSelector((state) =>
    selectCardDocumentsByIdentifiers(state, identifiers)
  );
  const isImagesZipDownloading = useAppSelector(selectIsImagesZipDownloading);
  const queueImageDownloads = useQueueImageDownloads();
  const [preparing, setPreparing] = useState(false);
  const [zipError, setZipError] = useState<string>();

  const [includeCardback, setIncludeCardback] = useState<boolean>(true);
  useEffect(() => {
    if (show) {
      setIncludeCardback(true);
      setZipError(undefined);
    }
  }, [show]);
  const cardDocuments = identifiers
    .map((identifier) => cardDocumentsByIdentifier[identifier])
    .filter((cardDocument) => cardDocument != null);
  const nonCardbacks = cardDocuments.filter(
    ({ cardType }) => cardType !== Cardback
  );
  const canExcludeCardback =
    nonCardbacks.length > 0 && nonCardbacks.length < cardDocuments.length;
  const includedCardDocuments =
    canExcludeCardback && !includeCardback ? nonCardbacks : cardDocuments;
  const n = includedCardDocuments.length;

  const downloadIndividually = () => {
    queueImageDownloads(includedCardDocuments, slots);
    handleClose();
  };
  const downloadZip = async () => {
    setPreparing(true);
    const size = includedCardDocuments.reduce(
      (total, card) => total + card.size,
      0
    );
    try {
      const zip = await openZipTarget(size);
      queueImageDownloads(includedCardDocuments, slots, zip);
      handleClose();
    } catch (error) {
      setZipError(
        error instanceof DOMException && error.name === "QuotaExceededError"
          ? ZipTooLargeMessage
          : "Temporary storage is unavailable. Try downloading individual files instead."
      );
    } finally {
      setPreparing(false);
    }
  };

  return (
    <Modal
      show={show}
      onHide={preparing ? undefined : handleClose}
      data-testid="download-images-modal"
    >
      <Modal.Header closeButton={!preparing}>
        <Modal.Title>Download Images</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        How would you like to download <b>{n}</b> image{n !== 1 ? "s" : ""}?
        {zipError && <p role="alert">{zipError}</p>}
        {isImagesZipDownloading && (
          <p className="mt-3 mb-0 text-muted">
            You can download another ZIP once the current one has finished.
          </p>
        )}
      </Modal.Body>
      <Modal.Footer>
        {canExcludeCardback && (
          <div className="me-auto">
            <Toggle
              disabled={preparing}
              onChange={(value) => {
                setIncludeCardback(value);
                setZipError(undefined);
              }}
              on="Include Cardback"
              off="Exclude Cardback"
              active={includeCardback}
              width={190}
            />
          </div>
        )}
        <Button
          variant="secondary"
          disabled={!show || preparing}
          onClick={downloadIndividually}
        >
          <RightPaddedIcon bootstrapIconName="images" /> Individual Files
        </Button>
        <Button
          variant="primary"
          disabled={!show || preparing || isImagesZipDownloading || !!zipError}
          onClick={downloadZip}
        >
          <RightPaddedIcon bootstrapIconName="file-zip" /> ZIP
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
