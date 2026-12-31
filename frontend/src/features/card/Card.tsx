/**
 * This component is a fundamental UI building block for displaying cards.
 * Displays a card's image, some extra information (its name, its source's name, and its DPI),
 * and has optional props for extending the component to include extra functionality.
 * If being used in a gallery, the previous and next images can be cached for visual smoothness.
 */

import styled from "@emotion/styled";
import Image from "next/image";
import React, {
  memo,
  PropsWithChildren,
  ReactElement,
  Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import BSCard from "react-bootstrap/Card";
import Col from "react-bootstrap/Col";

import {
  getBucketImageURL,
  getImageKey,
  getWorkerImageURL,
} from "@/common/image";
import { SourceType } from "@/common/schema_types";
import { SearchQuery, useAppDispatch, useAppSelector } from "@/common/types";
import { CardDocument } from "@/common/types";
import { Icon } from "@/components/icon";
import { Spinner } from "@/components/Spinner";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { selectCardDocumentByIdentifier } from "@/store/slices/cardDocumentsSlice";
import { selectIsFavoriteRender } from "@/store/slices/favoritesSlice";
import { showCardDetailedViewModal } from "@/store/slices/modalsSlice";
import { RootState } from "@/store/store";

const HiddenImage = styled(Image)`
  z-index: 0;
  opacity: 0;
`;

const VisibleImage = styled(Image, {
  shouldForwardProp: (prop) =>
    !["imageIsLoading", "showDetailedViewOnClick", "zIndex"].includes(prop),
})<{
  imageIsLoading?: boolean;
  showDetailedViewOnClick?: boolean;
  zIndex?: number;
}>`
  z-index: ${(props) => props.zIndex ?? 1};
  &:hover {
    cursor: ${(props) => (props.showDetailedViewOnClick ? "pointer" : "auto")};
  }
  opacity: ${(props) => (props.imageIsLoading ? 0 : 1)};
`;

const OutlinedBSCardSubtitle = styled(BSCard.Subtitle)`
  outline-style: dashed;
  outline-width: 1px;
  outline-color: #999999;
  transition:
    outline-style 0.2s ease-in-out,
    outline-color 0.2s ease-in-out;
  &:hover {
    outline-style: solid;
    outline-color: #ffffff;
    cursor: pointer;
  }
`;

const CardIcon = styled(Icon)`
  width: auto;
  height: auto;
  top: unset;
  left: unset;
  bottom: 8px;
  right: 8px;
  z-index: 2;
  -webkit-text-stroke: 2px black;
`;

type ImageState =
  | "loading-from-bucket"
  | "loading-from-fallback"
  | "loading-from-local-file"
  | "loaded-from-bucket"
  | "loaded-from-fallback"
  | "loaded-from-local-file"
  | "errored";

const useLocalFileImageSrc = (
  cardDocument: CardDocument,
  setImageState: (imageState: ImageState) => void
): string | undefined => {
  const { clientSearchService } = useClientSearchContext();
  const [blobURL, setBlobURL] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (cardDocument.sourceType !== SourceType.LocalFile) return;

    let cancelled = false;
    let url: string | undefined;
    const loadFile = async () => {
      const card = await clientSearchService.getByID(cardDocument.identifier);
      if (cancelled || card?.params?.sourceType !== SourceType.LocalFile)
        return;
      setImageState("loading-from-local-file");
      const file = await card.params.fileHandle.getFile();
      if (cancelled) return;
      url = URL.createObjectURL(file);
      setBlobURL(url);
    };
    loadFile();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [
    cardDocument.identifier,
    cardDocument.sourceType,
    clientSearchService,
    setImageState,
  ]);
  return blobURL;
};

export const useImageSrc = (
  cardDocument: CardDocument,
  small: boolean
): {
  imageSrc: string | undefined;
  onLoad: () => void;
  onError: React.ReactEventHandler<HTMLImageElement>;
  imageIsLoading: boolean;
  imageRef: Ref<HTMLImageElement>;
  imageState: string;
} => {
  const [imageState, setImageState] = useState<ImageState>(
    "loading-from-bucket"
  );
  const imageRef = useRef<HTMLImageElement>(null);
  const localFileImageSrc = useLocalFileImageSrc(cardDocument, setImageState);

  const imageIsLoading =
    imageState === "loading-from-bucket" ||
    imageState === "loading-from-fallback" ||
    imageState === "loading-from-local-file";

  /**
   * Ensure that the small thumbnail fades in each time the selected image changes.
   * Next.js seems to not fire `onLoad` when opening a page with a cached image.
   * This implementation was retrieved from https://stackoverflow.com/a/59809184
   */
  useEffect(() => {
    setImageState(
      imageRef.current == null || !imageRef.current.complete
        ? "loading-from-bucket"
        : "loaded-from-bucket"
    );
  }, [cardDocument.identifier]);

  const onLoad = () => {
    if (imageState === "loading-from-bucket") {
      setImageState("loaded-from-bucket");
    } else if (imageState === "loading-from-fallback") {
      setImageState("loaded-from-fallback");
    } else if (imageState === "loading-from-local-file") {
      setImageState("loaded-from-local-file");
    }
  };
  const onError: React.ReactEventHandler<HTMLImageElement> = (img) => {
    img.preventDefault();
    img.currentTarget.onerror = null;
    setImageState((value) =>
      value === "loading-from-bucket" || value === "loaded-from-bucket"
        ? "loading-from-fallback"
        : "errored"
    );
  };

  if (localFileImageSrc !== undefined) {
    return {
      imageSrc: localFileImageSrc,
      onLoad,
      onError,
      imageIsLoading,
      imageRef,
      imageState,
    };
  }

  // attempt to load directly from bucket first
  const thumbnailBucketURL = getBucketImageURL(
    cardDocument,
    small ? "small" : "large"
  );
  const imageBucketURLValid = thumbnailBucketURL !== undefined;
  const loadFromBucket =
    imageBucketURLValid &&
    (imageState === "loading-from-bucket" ||
      imageState === "loaded-from-bucket");

  // if image is unavailable in bucket, fall back on loading from worker if possible
  const imageWorkerURL = getWorkerImageURL(
    cardDocument,
    small ? "small" : "large"
  );
  const imageWorkerURLValid = imageWorkerURL !== undefined;
  const smallThumbnailURL = imageWorkerURLValid
    ? imageWorkerURL
    : cardDocument?.smallThumbnailUrl;
  const mediumThumbnailURL = imageWorkerURLValid
    ? imageWorkerURL
    : cardDocument?.mediumThumbnailUrl;

  const thumbnailFallbackURL = small ? smallThumbnailURL : mediumThumbnailURL;
  const imageSrc =
    loadFromBucket && !!thumbnailBucketURL
      ? thumbnailBucketURL
      : thumbnailFallbackURL;

  return {
    imageSrc,
    onLoad,
    onError,
    imageIsLoading,
    imageRef,
    imageState,
  };
};

interface CardImageProps {
  cardDocument: CardDocument;
  hidden: boolean;
  small: boolean;
  showDetailedViewOnClick: boolean;
}

function CardImage({
  cardDocument, // cardDocument reference *must* be stable at call site for memoization to work!
  hidden,
  small,
  showDetailedViewOnClick,
}: CardImageProps) {
  const dispatch = useAppDispatch();
  const handleShowDetailedView = () => {
    if (showDetailedViewOnClick) {
      dispatch(showCardDetailedViewModal({ card: cardDocument }));
    }
  };

  const { imageSrc, onLoad, onError, imageIsLoading, imageRef, imageState } =
    useImageSrc(cardDocument, small);

  // if loading from fallback fails, display a 404 error image
  const errorImageSrc = small ? "/error_404.png" : "/error_404_med.png";

  // a few other computed constants
  const imageAlt = cardDocument.name ?? "Unnamed Card";
  const showSpinner = imageIsLoading && !hidden;

  const isFavorite = useAppSelector((state: RootState) =>
    selectIsFavoriteRender(
      state,
      cardDocument?.searchq ?? "",
      cardDocument?.identifier ?? ""
    )
  );

  //# endregion

  return (
    <>
      {showSpinner && <Spinner zIndex={2} />}
      {imageSrc != null &&
        (hidden ? (
          <HiddenImage
            ref={imageRef}
            className="card-img"
            loading="lazy"
            src={imageSrc}
            onLoad={onLoad}
            onErrorCapture={onError}
            alt={imageAlt}
            fill={true}
          />
        ) : (
          <>
            {imageState === "errored" ? (
              <VisibleImage
                ref={imageRef}
                className="card-img card-img-fade-in"
                loading="lazy"
                src={errorImageSrc}
                alt={""}
                fill={true}
              />
            ) : (
              <>
                {isFavorite && small && (
                  <CardIcon bootstrapIconName="heart-fill" />
                )}
                <VisibleImage
                  ref={imageRef}
                  className="card-img card-img-fade-in"
                  loading="lazy"
                  imageIsLoading={imageIsLoading}
                  showDetailedViewOnClick={showDetailedViewOnClick}
                  src={imageSrc}
                  onLoad={onLoad}
                  onErrorCapture={onError}
                  onClick={handleShowDetailedView}
                  alt={imageAlt}
                  fill={true}
                />
              </>
            )}
          </>
        ))}
    </>
  );
}

export const MemoizedCardImage = memo(CardImage);

interface CardProportionWrapperProps {
  small: boolean;
  bordered?: boolean;
}

const CardProportionWrapperStyle = styled.div<{ $borderWidth?: number }>`
  z-index: 0;
  background: #4e5d6c;
  border: solid ${(props) => props.$borderWidth ?? 0}px black;
`;

function CardProportionWrapper({
  small,
  bordered = false,
  children,
}: PropsWithChildren<CardProportionWrapperProps>) {
  return (
    <CardProportionWrapperStyle
      $borderWidth={bordered ? 2 : 0}
      className={`rounded-${small ? "lg" : "xl"} shadow-lg ratio ratio-7x5`}
    >
      {children}
    </CardProportionWrapperStyle>
  );
}

export const MemoizedCardProportionWrapper = memo(CardProportionWrapper);

interface CardProps {
  /** The card image identifier to display. */
  maybeCardDocument: CardDocument | undefined;
  /** If this `Card` is part of a gallery, use this prop to cache the previous image for visual smoothness. */
  maybePreviousCardDocument?: CardDocument | undefined;
  /** If this `Card` is part of a gallery, use this prop to cache the next image for visual smoothness. */
  maybeNextCardDocument?: CardDocument | undefined;
  /** The string to display in the `Card` header. */
  cardHeaderTitle?: string;
  imageAction?: ReactElement;
  /** An element (intended for use with a series of buttons) to include in the `Card` header.  */
  cardHeaderButtons?: ReactElement;
  /** An element (e.g. prev/next buttons) to display in the card footer. If not passed, no footer will be rendered. */
  cardFooter?: ReactElement;
  /** A callback function for when the `Card` (the HTML surrounding the image) is clicked. */
  cardOnClick?: React.MouseEventHandler<HTMLElement>;
  /** A callback function for when the card name is clicked. */
  nameOnClick?: React.MouseEventHandler<HTMLElement>;
  /** The `SearchQuery` specified when searching for this card. */
  searchQuery?: SearchQuery | undefined;
  /** Whether no search results were found when searching for `searchQuery` under the configured search settings. */
  noResultsFound: boolean;
  /** Whether to highlight this card by showing a glowing border around it. */
  highlight?: boolean;
  /** When true, suppresses the card header and footer, showing only the image. */
  compressed?: boolean;
  /** Ref to attach to the card header for use as a drag handle. */
  handleRef?: (element: Element | null) => void;
}

const deduplicateCards = (
  cardDocuments: Array<CardDocument | undefined>
): Array<CardDocument> => {
  const ids = new Set();
  return cardDocuments.filter(
    (cardDocument) =>
      cardDocument !== undefined &&
      !ids.has(cardDocument.identifier) &&
      ids.add(cardDocument.identifier)
  ) as Array<CardDocument>;
};

/**
 * This component enables displaying cards with auxiliary information in a flexible, consistent way.
 */
export function Card({
  // CardDocument references must be stable for memoization to work!
  maybeCardDocument,
  maybePreviousCardDocument,
  maybeNextCardDocument,
  cardHeaderTitle,
  imageAction,
  cardHeaderButtons,
  cardFooter,
  cardOnClick,
  nameOnClick,
  searchQuery,
  noResultsFound,
  highlight,
  compressed = false,
  handleRef,
}: CardProps) {
  //# region computed constants

  const cardImageElements =
    maybeCardDocument != null ? (
      <>
        {deduplicateCards([
          maybeCardDocument,
          maybePreviousCardDocument,
          maybeNextCardDocument,
        ]).map(
          (cardDocument) =>
            cardDocument !== undefined && (
              <MemoizedCardImage
                key={cardDocument.identifier}
                cardDocument={cardDocument}
                hidden={
                  cardDocument?.identifier !== maybeCardDocument.identifier
                }
                small={true}
                showDetailedViewOnClick={
                  cardDocument?.identifier === maybeCardDocument.identifier &&
                  imageAction == null &&
                  cardOnClick == null
                }
              />
            )
        )}
      </>
    ) : noResultsFound ? (
      <Image
        className="card-img card-img-fade-in"
        loading="lazy"
        style={{ zIndex: 1 }}
        src="/blank.png"
        alt="Card not found"
        fill={true}
      />
    ) : (
      <Spinner />
    );

  // @ts-ignore // TODO
  const BSCardSubtitle: typeof BSCard.Subtitle =
    nameOnClick != null ? OutlinedBSCardSubtitle : BSCard.Subtitle;

  //# endregion

  return (
    <BSCard
      className={`mpccard ${highlight ? "mpccard-highlight" : "mpccard-hover"}`}
      onClick={cardOnClick}
    >
      {!compressed && cardHeaderTitle != null && (
        <BSCard.Header
          ref={handleRef as React.Ref<HTMLDivElement>}
          className="pb-0 text-center"
          style={{ cursor: handleRef ? "grab" : undefined }}
        >
          <p className="mpccard-slot">{cardHeaderTitle}</p>
          {cardHeaderButtons}
        </BSCard.Header>
      )}
      <div>
        <MemoizedCardProportionWrapper small={true}>
          {cardImageElements}
          {imageAction}
        </MemoizedCardProportionWrapper>
        {!compressed && (
          <BSCard.Body className="mb-0 text-center">
            <BSCardSubtitle className="mpccard-name" onClick={nameOnClick}>
              {maybeCardDocument != null && maybeCardDocument.name}
              {maybeCardDocument == null &&
                searchQuery != undefined &&
                searchQuery.query}
            </BSCardSubtitle>
            <div className="mpccard-spacing">
              <BSCard.Text className="mpccard-source">
                {maybeCardDocument != null &&
                  `${maybeCardDocument.sourceName} [${maybeCardDocument.dpi} DPI]`}
                {maybeCardDocument == null &&
                  searchQuery != undefined &&
                  "Your search query"}
              </BSCard.Text>
            </div>
          </BSCard.Body>
        )}
      </div>
      {!compressed && cardFooter != null && (
        <BSCard.Footer
          className="padding-top"
          style={{ paddingTop: 50 + "px" }}
        >
          {cardFooter}
        </BSCard.Footer>
      )}
    </BSCard>
  );
}

export const MemoizedCard = memo(Card);

interface EditorCardProps {
  /** The card image identifier to display. */
  imageIdentifier: string | undefined;
  /** If this `Card` is part of a gallery, use this prop to cache the previous image for visual smoothness. */
  previousImageIdentifier?: string | undefined;
  /** If this `Card` is part of a gallery, use this prop to cache the next image for visual smoothness. */
  nextImageIdentifier?: string | undefined;
  /** The string to display in the `Card` header. */
  cardHeaderTitle: string;
  /** An element (intended for use with a series of buttons) to include in the `Card` header.  */
  cardHeaderButtons?: ReactElement;
  /** An element (e.g. prev/next buttons) to display in the card footer. If not passed, no footer will be rendered. */
  cardFooter?: ReactElement;
  /** A callback function for when the `Card` (the HTML surrounding the image) is clicked. */
  cardOnClick?: React.MouseEventHandler<HTMLElement>;
  /** A callback function for when the card name is clicked. */
  nameOnClick?: React.MouseEventHandler<HTMLElement>;
  /** The `SearchQuery` specified when searching for this card. */
  searchQuery?: SearchQuery | undefined;
  /** Whether no search results were found when searching for `searchQuery` under the configured search settings. */
  noResultsFound: boolean;
  /** Whether to highlight this card by showing a glowing border around it. */
  highlight?: boolean;
  /** When true, suppresses the card header and footer, showing only the image. */
  compressed?: boolean;
  /** Ref to attach to the card header for use as a drag handle. */
  handleRef?: (element: Element | null) => void;
}

/**
 * This component is a thin layer on top of `Card` that retrieves `CardDocument` items by their identifiers
 * from the Redux store (used in the project editor).
 * We have this layer because search results are returned as a list of image identifiers
 * (to minimise the quantity of data stored in Elasticsearch), so the full `CardDocument` items must be looked up.
 */
export function EditorCard({
  imageIdentifier,
  previousImageIdentifier,
  nextImageIdentifier,
  cardHeaderTitle,
  cardHeaderButtons,
  cardFooter,
  cardOnClick,
  nameOnClick,
  searchQuery,
  noResultsFound,
  highlight,
  compressed,
  handleRef,
}: EditorCardProps) {
  //# region queries and hooks

  const maybeCardDocument = useAppSelector((state: RootState) =>
    selectCardDocumentByIdentifier(state, imageIdentifier)
  );
  const maybePreviousCardDocument = useAppSelector((state: RootState) =>
    selectCardDocumentByIdentifier(state, previousImageIdentifier)
  );
  const maybeNextCardDocument = useAppSelector((state: RootState) =>
    selectCardDocumentByIdentifier(state, nextImageIdentifier)
  );

  //# endregion

  return (
    <MemoizedCard
      maybeCardDocument={maybeCardDocument}
      maybePreviousCardDocument={maybePreviousCardDocument}
      maybeNextCardDocument={maybeNextCardDocument}
      cardHeaderTitle={cardHeaderTitle}
      cardHeaderButtons={cardHeaderButtons}
      cardFooter={cardFooter}
      cardOnClick={cardOnClick}
      nameOnClick={nameOnClick}
      searchQuery={searchQuery}
      noResultsFound={noResultsFound}
      highlight={highlight}
      compressed={compressed}
      handleRef={handleRef}
    />
  );
}

export const MemoizedEditorCard = memo(EditorCard);

interface DatedCardProps {
  cardDocument: CardDocument;
  headerDate: "created" | "modified";
  compressed?: boolean;
}
/**
 * This component is a thin layer on top of `Card` for use in the What's New page.
 */
export function DatedCard({
  cardDocument,
  headerDate = "created",
  compressed,
}: DatedCardProps) {
  return (
    <Col>
      <MemoizedCard
        key={`new-cards-${cardDocument.identifier}`}
        maybeCardDocument={cardDocument}
        cardHeaderTitle={
          headerDate === "created"
            ? cardDocument.dateCreated
            : cardDocument.dateModified
        }
        noResultsFound={false}
        compressed={compressed}
      />
    </Col>
  );
}
