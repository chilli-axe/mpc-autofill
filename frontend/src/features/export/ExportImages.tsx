import React from "react";
import Dropdown from "react-bootstrap/Dropdown";

import { useAppSelector } from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import { useDownloadImages } from "@/features/download/downloadImages";
import { useCardDocumentsByIdentifier } from "@/store/slices/cardDocumentsSlice";
import { selectAnyImagesDownloadable } from "@/store/slices/projectSlice";

export function ExportImages() {
  const anyImagesDownloadable = useAppSelector(selectAnyImagesDownloadable);
  const downloadImages = useDownloadImages();
  const cardDocumentsByIdentifier = useCardDocumentsByIdentifier();

  return (
    <Dropdown.Item
      disabled={!anyImagesDownloadable}
      onClick={() => downloadImages(Object.values(cardDocumentsByIdentifier))}
      data-testid="export-images-button"
    >
      <RightPaddedIcon bootstrapIconName="image" /> Card Images
    </Dropdown.Item>
  );
}
