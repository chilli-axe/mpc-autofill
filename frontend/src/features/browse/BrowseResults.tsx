import styled from "@emotion/styled";
import Button from "react-bootstrap/Button";

import { CanonicalCardPrinting } from "@/common/schema_types";
import { CardDocument, useAppDispatch } from "@/common/types";
import { Blurrable } from "@/components/Blurrable";
import { Icon } from "@/components/icon";
import { MemoizedCard } from "@/features/card/Card";
import { useAddCardToProject } from "@/features/card/useAddCardToProject";
import { addCardDocuments } from "@/store/slices/cardDocumentsSlice";
import { switchToFront } from "@/store/slices/viewSettingsSlice";

export const BrowseGrid = styled(Blurrable)`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: max-content;
  .mpccard {
    content-visibility: visible;
  }
  .mpccard:hover {
    z-index: auto;
    box-shadow: none;
  }
  @container (max-width: 279px) {
    grid-template-columns: minmax(0, 1fr);
    .card-body {
      padding-inline: 6px;
    }
    .mpccard-name {
      font-size: 0.9rem;
    }
  }
`;

const AddImage = styled.button`
  z-index: 3;
  border: 0;
  background: rgb(0 0 0 / 38%);
  color: white;
  display: grid;
  place-items: center;
  font-size: 4.5rem;
  text-shadow: 0 2px 6px #0009;
  opacity: 0;
  &:focus-visible,
  &:active {
    opacity: 1;
  }
  @media (hover: hover) {
    &:hover {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    transition: opacity 150ms ease-out;
  }
`;

export function useAddBrowseCard() {
  const dispatch = useAppDispatch();
  const addCardToProject = useAddCardToProject();
  return (card: CardDocument, printing?: CanonicalCardPrinting) => {
    dispatch(switchToFront());
    dispatch(addCardDocuments({ [card.identifier]: card }));
    addCardToProject(card, 1, printing);
  };
}

export function BrowseCards({
  cards,
  add,
  firstVersion,
}: {
  cards: CardDocument[];
  add: (card: CardDocument) => void;
  firstVersion?: number;
}) {
  return cards.map((card, index) => (
    <MemoizedCard
      key={card.sourceId + ":" + card.identifier}
      maybeCardDocument={card}
      noResultsFound={false}
      imageAction={
        <AddImage
          type="button"
          className="rounded-lg"
          aria-label={
            firstVersion
              ? `Add ${card.name}, version ${firstVersion + index} by ${
                  card.sourceName
                }`
              : `Add ${card.name} from ${card.sourceName}`
          }
          onClick={() => add(card)}
        >
          <Icon bootstrapIconName="plus" />
        </AddImage>
      }
    />
  ));
}

interface ResultPagesProps {
  label: "images" | "names" | "printings" | "versions";
  start: number;
  size: number;
  count: number;
  previous: () => void;
  next: () => void;
  busy?: boolean;
  showSpinner?: boolean;
}

export function ResultPages({
  label,
  start,
  size,
  count,
  previous,
  next,
  busy,
  showSpinner,
}: ResultPagesProps) {
  if (count <= size) return null;
  const end = Math.min(count, start + size);
  return (
    <nav
      className="d-flex align-items-center mb-2 small"
      aria-label={label === "images" ? "Image pages" : label}
    >
      <span className="me-auto" aria-live="polite">
        {!showSpinner && (
          <>
            <b>{(start + 1).toLocaleString()}</b>–<b>{end.toLocaleString()}</b>{" "}
            of <b>{count.toLocaleString()}</b>{" "}
            {label === "images" ? "results" : label}
          </>
        )}
      </span>
      <Button
        variant="link"
        size="sm"
        aria-label={`Previous ${label}`}
        disabled={busy || !start}
        onClick={previous}
      >
        <Icon bootstrapIconName="chevron-left" />
      </Button>
      <Button
        variant="link"
        size="sm"
        aria-label={`Next ${label}`}
        disabled={busy || end >= count}
        onClick={next}
      >
        <Icon bootstrapIconName="chevron-right" />
      </Button>
    </nav>
  );
}
