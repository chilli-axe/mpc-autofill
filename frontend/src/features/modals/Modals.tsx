import React from "react";

import { useAppDispatch, useAppSelector } from "@/common/types";
import { MemoizedCardDetailedView } from "@/features/cardDetailedView/CardDetailedViewModal";
import { ChangeQueryModal } from "@/features/changeQuery/ChangeQueryModal";
import { DownloadImagesModal } from "@/features/download/DownloadImagesModal";
import { InvalidIdentifiersModal } from "@/features/invalidIdentifiers/InvalidIdentifiersModal";
import { PDFGeneratorModal } from "@/features/pdf/PDFGeneratorModal";
import { SupportBackendModal } from "@/features/support/SupportBackendModal";
import { SupportDeveloperModal } from "@/features/support/SupportDeveloperModal";
import {
  hideModal,
  selectModalProps,
  selectShownModal,
} from "@/store/slices/modalsSlice";

export function Modals() {
  //# region queries and hooks

  const dispatch = useAppDispatch();
  const modalProps = useAppSelector(selectModalProps);
  const shownModal = useAppSelector(selectShownModal);

  //# endregion

  //# region callbacks

  const handleClose = () => dispatch(hideModal());

  //# endregion

  // TODO: move the grid selector into here

  return (
    <>
      {modalProps !== null && (
        <>
          {"cardDetailedView" in modalProps && (
            <MemoizedCardDetailedView
              cardDocument={modalProps.cardDetailedView.card}
              show={shownModal === "cardDetailedView"}
              handleClose={handleClose}
            />
          )}
          {"changeQuery" in modalProps && (
            <ChangeQueryModal
              slots={modalProps.changeQuery.slots}
              query={modalProps.changeQuery.query}
              show={shownModal === "changeQuery"}
              handleClose={handleClose}
            />
          )}
          {"downloadImages" in modalProps && (
            <DownloadImagesModal
              cardDocuments={modalProps.downloadImages.cardDocuments}
              slots={modalProps.downloadImages.slots}
              show={shownModal === "downloadImages"}
              handleClose={handleClose}
            />
          )}
        </>
      )}
      <SupportDeveloperModal
        show={shownModal === "supportDeveloper"}
        handleClose={handleClose}
      />
      <SupportBackendModal
        show={shownModal === "supportBackend"}
        handleClose={handleClose}
      />
      <InvalidIdentifiersModal
        show={shownModal === "invalidIdentifiers"}
        handleClose={handleClose}
      />
      <PDFGeneratorModal
        show={shownModal === "PDFGenerator"}
        handleClose={handleClose}
      />
    </>
  );
}
