import Image from "next/image";
import React, { useState } from "react";

import { CardDocument, useAppDispatch, useAppSelector } from "@/common/types";
import { Icon } from "@/components/icon";
import { useImageSrc } from "@/features/card/Card";
import { GridSelectorModal } from "@/features/gridSelector/GridSelectorModal";
import { SidebarAction } from "@/features/project/SidebarAction";
import { selectCardbacks } from "@/store/slices/cardbackSlice";
import { selectCardDocumentByIdentifier } from "@/store/slices/cardDocumentsSlice";
import {
  replaceProjectCardback,
  selectProjectCardback,
} from "@/store/slices/projectSlice";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";

function CardbackThumbnail({ card }: { card: CardDocument }) {
  const { imageSrc, imageRef, onLoad, onError, imageState } = useImageSrc(
    card,
    true
  );
  if (!imageSrc || imageState === "errored") {
    return <Icon bootstrapIconName="image" />;
  }

  return (
    <Image
      ref={imageRef}
      src={imageSrc}
      width={30}
      height={42}
      style={{ borderRadius: 3 }}
      alt=""
      onLoad={onLoad}
      onErrorCapture={onError}
    />
  );
}

export function CommonCardback() {
  const dispatch = useAppDispatch();
  const [showGridSelector, setShowGridSelector] = useState(false);
  const selectedImage = useAppSelector(selectProjectCardback);
  const card = useAppSelector((state) =>
    selectCardDocumentByIdentifier(state, selectedImage)
  );
  const filterCardbacks = useAppSelector(
    (state) => selectSearchSettings(state).searchTypeSettings.filterCardbacks
  );
  const cardbacks = useAppSelector(selectCardbacks);
  const status = useAppSelector((state) => state.cardbacks.status);
  const unavailable =
    cardbacks.length === 0 && (status === "succeeded" || status === "failed");

  return (
    <>
      <SidebarAction
        data-testid="common-cardback"
        aria-haspopup="dialog"
        label="Cardback"
        description={
          card?.name ?? (unavailable ? "No cardbacks available" : undefined)
        }
        icon={
          card ? (
            <CardbackThumbnail key={card.identifier} card={card} />
          ) : (
            <Icon bootstrapIconName="image" />
          )
        }
        disabled={cardbacks.length === 0}
        onClick={() => setShowGridSelector(true)}
      />
      {showGridSelector && (
        <GridSelectorModal
          title="Select Cardback"
          testId="cardback-grid-selector"
          imageIdentifiers={cardbacks}
          selectedImage={selectedImage}
          show={showGridSelector}
          handleClose={() => setShowGridSelector(false)}
          onClick={(identifier) => dispatch(replaceProjectCardback(identifier))}
          applySearchSettings={filterCardbacks}
        />
      )}
    </>
  );
}
