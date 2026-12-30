import styled from "@emotion/styled";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Button from "react-bootstrap/Button";
import { usePreviousDistinct } from "react-use";

import { ExploreSearchRequest, SortBy } from "@/common/schema_types";
import { ClientImageSource, ImagePage, useAppDispatch } from "@/common/types";
import { Spinner, useLoadingIndicator } from "@/components/Spinner";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { api } from "@/store/api";
import { useRemoteBackendConfigured } from "@/store/slices/backendSlice";
import { setNotification } from "@/store/slices/toastsSlice";

import {
  BrowseCards,
  BrowseGrid,
  ResultPages,
  useAddBrowseCard,
} from "./BrowseResults";
import { initialOffsets, Location, mergePages, pageSize } from "./browseSearch";

const Results = styled.div`
  flex: 1;
  min-height: 6rem;
  position: relative;
  overflow: hidden;
`;

const Grid = styled(BrowseGrid)`
  position: absolute;
  inset: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  &[inert] {
    overflow-y: hidden;
  }
`;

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
  const add = useAddBrowseCard();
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
        <ResultPages
          label="images"
          start={start}
          count={displayed.count}
          size={pageSize}
          busy={busy}
          showSpinner={showSpinner}
          previous={() =>
            setPagination({ request, history: history.slice(0, -1) })
          }
          next={() =>
            setPagination({ request, history: [...history, displayed.next] })
          }
        />
      )}
      <Results aria-busy={busy}>
        {showSpinner && <Spinner size={6} zIndex={3} positionAbsolute />}
        <Grid ref={grid} disabled={showSpinner} inert={busy}>
          {displayed && <BrowseCards cards={displayed.cards} add={add} />}
        </Grid>
      </Results>
    </>
  );
}
