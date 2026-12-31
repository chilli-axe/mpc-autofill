import styled from "@emotion/styled";
import { useEffect, useMemo, useRef, useState } from "react";
import Button from "react-bootstrap/Button";

import { processQuery } from "@/common/processing";
import { CanonicalCardName } from "@/common/schema_types";
import { Blurrable } from "@/components/Blurrable";
import { Icon } from "@/components/icon";
import { Spinner, useLoadingIndicator } from "@/components/Spinner";
import { api } from "@/store/api";

import { FilterEditor, hasFilters } from "./BrowseFilters";
import { BrowseHeading } from "./BrowseHeading";
import { Browser, SearchControls, useBrowseSearch } from "./BrowsePanel";
import { ResultPages } from "./BrowseResults";
import {
  browseCriteria,
  BrowseFilters,
  browseRefinements,
  printingDefaults,
} from "./browseSearch";
import { PrintingList } from "./PrintingList";

const namesPerPage = 8;
const printingsPerPage = 6;

const Results = styled(Blurrable)`
  display: flex;
  flex-direction: column;
  min-height: 0;
  h3 {
    font-size: 1.1rem;
    font-weight: bold;
    overflow-wrap: anywhere;
  }
`;

const List = styled.div`
  overflow-y: auto;
  scrollbar-width: thin;
  overscroll-behavior: contain;
`;

const Choice = styled.button`
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  border: 0;
  background: var(--bs-secondary);
  color: inherit;
  text-align: left;
  padding: 14px;
  overflow-wrap: anywhere;
  & + & {
    border-top: 1px solid #ffffff25;
  }
  &:hover {
    background: #ffffff10;
  }
  small {
    white-space: nowrap;
    margin-left: auto;
  }
  @container (max-width: 300px) {
    padding: 10px;
    gap: 6px;
  }
`;

function printingCount(count: number) {
  return count.toLocaleString() + (count === 1 ? " printing" : " printings");
}

export function BrowsePrintings({ onBack }: { onBack: () => void }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<CanonicalCardName>();
  const [nameStart, setNameStart] = useState(0);
  const [printingStart, setPrintingStart] = useState(0);
  const [selection, setSelection] = useState(printingDefaults);
  const [editing, setEditing] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const { global, url, filters, tags, favorites, term, debouncing } =
    useBrowseSearch(processQuery(query), selection);
  const filtered = hasFilters(filters, printingDefaults);
  const criteria = useMemo(() => {
    const { searchSettings, cardIdentifiers } = browseCriteria(
      filters,
      global,
      undefined,
      favorites,
      tags
    );
    return {
      searchSettings,
      cardIdentifiers: cardIdentifiers?.filter((id) => !id.startsWith("./")),
      cardTypes: [],
      sortBy: filters.sort,
    };
  }, [filters, global, favorites, tags]);
  const excluded =
    criteria.cardIdentifiers?.length === 0 ||
    criteria.searchSettings.sourceSettings.sources.length === 0;
  const skip = !url || debouncing || excluded;
  const names = api.endpoints.postCanonicalCardSearch.useQuery(
    {
      ...criteria,
      query: term || null,
      pageStart: nameStart,
      pageSize: namesPerPage,
    },
    { skip: skip || !!selected }
  );
  const group =
    selected ??
    (names.currentData?.count === 1 ? names.currentData.names?.[0] : undefined);
  const printings = api.endpoints.postCanonicalCardSearch.useQuery(
    {
      ...criteria,
      canonicalId: group?.canonicalId,
      pageStart: printingStart,
      pageSize: printingsPerPage,
    },
    { skip: skip || !group }
  );
  const result = group ? printings : names;
  const loading = debouncing || result.isFetching;
  const showSpinner = useLoadingIndicator(loading, { immediate: debouncing });
  const busy = loading || showSpinner;
  const page = result.currentData ?? (busy ? result.data : undefined);

  useEffect(() => {
    searchInput.current?.focus({ preventScroll: true });
  }, [url]);

  function search(value: string) {
    setQuery(value);
    setSelected(undefined);
    setNameStart(0);
    setPrintingStart(0);
  }
  function closeFilters() {
    setEditing(false);
    requestAnimationFrame(() => filterButton.current?.focus());
  }
  function apply(next: BrowseFilters) {
    setSelection(browseRefinements(next, global));
    setPrintingStart(0);
    setNameStart(0);
    if (editing) closeFilters();
  }
  function back() {
    if (editing) return closeFilters();
    if (!selected) return onBack();
    setSelected(undefined);
    setPrintingStart(0);
    searchInput.current?.focus();
  }

  function renderResults() {
    if (result.isError && !busy) {
      return (
        <p role="alert">
          Couldn’t load printings.{" "}
          <Button variant="link" onClick={() => result.refetch()}>
            Retry
          </Button>
        </p>
      );
    }
    if (excluded || page?.count === 0) {
      return (
        <p role="status">
          {filtered
            ? "No printings match these filters."
            : "No matching printings."}
        </p>
      );
    }
    if (!page) return null;

    const start = group ? printingStart : nameStart;
    const size = group ? printingsPerPage : namesPerPage;
    const setStart = group ? setPrintingStart : setNameStart;
    return (
      <>
        {group && (
          <div className="d-flex align-items-center gap-2 mb-2">
            <h3 className="me-auto mb-0">{group.name}</h3>
            {page.count <= size && (
              <small className="text-nowrap">{printingCount(page.count)}</small>
            )}
          </div>
        )}
        <ResultPages
          label={group ? "printings" : "names"}
          size={size}
          start={start}
          count={page.count}
          busy={busy}
          showSpinner={showSpinner}
          previous={() => setStart(start - size)}
          next={() => setStart(start + size)}
        />
        <List key={`${group?.canonicalId ?? term}:${start}`}>
          {group ? (
            <PrintingList printings={page.printings ?? []} />
          ) : (
            page.names?.map((entry) => (
              <Choice
                key={entry.canonicalId}
                onClick={() => setSelected(entry)}
              >
                {entry.name}
                <small>{printingCount(entry.printingCount)}</small>
                <span aria-hidden="true">
                  <Icon bootstrapIconName="chevron-right" />
                </span>
              </Choice>
            ))
          )}
        </List>
      </>
    );
  }

  return (
    <Browser
      aria-label="Browse Printings"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          (editing || !query || event.target !== searchInput.current)
        )
          back();
      }}
    >
      {editing && (
        <FilterEditor
          printings
          filters={filters}
          apply={apply}
          onBack={closeFilters}
          showSources
          showFavorites
        />
      )}
      <div hidden={editing} className="browse-content">
        <BrowseHeading
          title="Browse Printings"
          onBack={back}
          autoFocus={!url}
          backLabel={
            selected ? "Back to matching names" : "Back to project tools"
          }
        />
        {!url ? (
          <p>
            Connect a community server in Browse Images to browse printings.
          </p>
        ) : (
          <>
            <SearchControls
              printings
              searchLabel="Search by card name"
              query={query}
              setQuery={search}
              searchInput={searchInput}
              filterButton={filterButton}
              openFilters={() => setEditing(true)}
              filters={filters}
              apply={apply}
            />
            <div
              className="position-relative d-flex flex-column flex-grow-1"
              style={{ minHeight: "6rem" }}
              aria-busy={busy}
            >
              {showSpinner && <Spinner size={6} zIndex={3} positionAbsolute />}
              <Results disabled={showSpinner} inert={busy}>
                {renderResults()}
              </Results>
            </div>
          </>
        )}
      </div>
    </Browser>
  );
}
