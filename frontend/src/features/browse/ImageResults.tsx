import styled from "@emotion/styled";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Button from "react-bootstrap/Button";
import { usePreviousDistinct } from "react-use";

import { ExploreSearchRequest, SortBy } from "@/common/schema_types";
import {
  CardDocument,
  ClientImageSource,
  ImagePage,
  useAppDispatch,
} from "@/common/types";
import { Blurrable } from "@/components/Blurrable";
import { Icon } from "@/components/icon";
import { Spinner, useLoadingIndicator } from "@/components/Spinner";
import { MemoizedCard } from "@/features/card/Card";
import { useAddCardToProject } from "@/features/card/useAddCardToProject";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { api } from "@/store/api";
import { useRemoteBackendConfigured } from "@/store/slices/backendSlice";
import { addCardDocuments } from "@/store/slices/cardDocumentsSlice";
import { setNotification } from "@/store/slices/toastsSlice";
import { switchToFront } from "@/store/slices/viewSettingsSlice";

import { initialOffsets, Location, mergePages, pageSize } from "./browseSearch";

const Results = styled.div`
  flex: 1;
  min-height: 6rem;
  position: relative;
  overflow: hidden;
`;

const Grid = styled(Blurrable)`
  position: absolute;
  inset: 0;
  &[inert] {
    overflow-y: hidden;
  }
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: max-content;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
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

export function BrowseCard({
  card,
  onAdd,
}: {
  card: CardDocument;
  onAdd: () => void;
}) {
  return (
    <MemoizedCard
      maybeCardDocument={card}
      noResultsFound={false}
      imageAction={
        <AddImage
          type="button"
          className="rounded-lg"
          aria-label={`Add ${card.name} from ${card.sourceName}`}
          onClick={onAdd}
        >
          <Icon bootstrapIconName="plus" />
        </AddImage>
      }
    />
  );
}

const empty: ImagePage = { cards: [], count: 0 };

function useClientPage(
  source: ClientImageSource,
  request: ExploreSearchRequest | undefined,
  offset: number,
  location?: Location
) {
  const { clientSearchService } = useClientSearchContext();
  const dispatch = useAppDispatch();
  const enabled = !location || location.source === source;
  const folder = location?.path.at(-1);
  const [result, setResult] = useState<{
    request: ExploreSearchRequest;
    offset: number;
    page: ImagePage;
  }>();
  useEffect(() => {
    if (!enabled || !request) return;
    let cancelled = false;
    clientSearchService
      .browseImages(source, { ...request, pageStart: offset }, folder)
      .then((page) => {
        if (!cancelled) setResult({ request, offset, page: page ?? empty });
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setResult({ request, offset, page: empty });
        dispatch(
          setNotification([
            "browse-" + source,
            {
              name: "Unable to search indexed images",
              message: error.message,
              level: "error",
            },
          ])
        );
      });
    return () => {
      cancelled = true;
    };
  }, [clientSearchService, dispatch, enabled, folder, source, request, offset]);
  if (!enabled) return empty;
  return result?.offset === offset && result.request === request
    ? result.page
    : undefined;
}

interface ResultsProps {
  debouncing: boolean;
  request: ExploreSearchRequest;
  location?: Location;
  sort?: SortBy;
  children: React.ReactNode;
}

export function ImageResults({
  debouncing,
  request,
  location,
  sort,
  children,
}: ResultsProps) {
  const dispatch = useAppDispatch();
  const addCardToProject = useAddCardToProject();
  const add = (card: CardDocument) => {
    dispatch(switchToFront());
    dispatch(addCardDocuments({ [card.identifier]: card }));
    addCardToProject(card);
  };

  const [pagination, setPagination] = useState({
    request,
    history: [initialOffsets],
  });
  const history =
    pagination.request === request ? pagination.history : [initialOffsets];
  const offsets = history[history.length - 1];
  const activeRequest = debouncing ? undefined : request;
  const local = useClientPage("local", activeRequest, offsets.local, location);
  const drive = useClientPage("drive", activeRequest, offsets.drive, location);
  const remoteIds = request.cardIdentifiers?.filter(
    (id) => !id.startsWith("./")
  );
  const remoteEnabled =
    useRemoteBackendConfigured() &&
    !debouncing &&
    remoteIds?.length !== 0 &&
    (!location || location.source === "remote") &&
    request.searchSettings.sourceSettings.sources.length > 0;
  const remoteQuery = api.endpoints.postExploreSearch.useQuery(
    { ...request, cardIdentifiers: remoteIds, pageStart: offsets.remote },
    { skip: !remoteEnabled }
  );
  const remote =
    remoteEnabled && !remoteQuery.isError ? remoteQuery.currentData : empty;
  const start = (history.length - 1) * pageSize;
  const loading = debouncing || (remoteEnabled && remoteQuery.isFetching);
  const page = useMemo(() => {
    if (loading || !local || !drive || !remote) return;
    return {
      request,
      start,
      ...mergePages({ local, drive, remote }, offsets, sort),
    };
  }, [loading, local, drive, remote, request, start, offsets, sort]);
  const showSpinner = useLoadingIndicator(!page, { immediate: debouncing });
  const busy = !page || showSpinner;
  const previous = usePreviousDistinct(page);
  const displayed = page ?? previous;
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0;
  }, [displayed?.request, displayed?.start]);

  return (
    <>
      {!busy && remoteQuery.isError && (
        <p role="alert">
          Couldn’t load server images.{" "}
          <Button variant="link" onClick={() => remoteQuery.refetch()}>
            Retry
          </Button>
        </p>
      )}
      {!busy && !page.cards.length && !remoteQuery.isError && children}
      {displayed && displayed.count > pageSize && (
        <nav
          className="d-flex align-items-center mb-2 small"
          aria-label="Image pages"
        >
          <span className="me-auto" aria-live="polite">
            {!showSpinner && (
              <>
                <b>{(displayed.start + 1).toLocaleString()}</b>–
                <b>
                  {(displayed.start + displayed.cards.length).toLocaleString()}
                </b>{" "}
                of <b>{displayed.count.toLocaleString()}</b> results
              </>
            )}
          </span>
          <Button
            variant="link"
            size="sm"
            aria-label="Previous images"
            disabled={busy || !start}
            onClick={() =>
              setPagination({ request, history: history.slice(0, -1) })
            }
          >
            <Icon bootstrapIconName="chevron-left" />
          </Button>
          <Button
            variant="link"
            size="sm"
            aria-label="Next images"
            disabled={busy || start + page.cards.length >= page.count}
            onClick={() =>
              setPagination({ request, history: [...history, displayed.next] })
            }
          >
            <Icon bootstrapIconName="chevron-right" />
          </Button>
        </nav>
      )}
      <Results aria-busy={busy}>
        {showSpinner && <Spinner size={6} zIndex={3} positionAbsolute />}
        <Grid ref={grid} disabled={showSpinner} inert={busy}>
          {displayed?.cards.map((card) => (
            <BrowseCard
              key={card.sourceId + ":" + card.identifier}
              card={card}
              onAdd={() => add(card)}
            />
          ))}
        </Grid>
      </Results>
    </>
  );
}
