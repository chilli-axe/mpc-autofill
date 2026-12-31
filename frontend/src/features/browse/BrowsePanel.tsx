import styled from "@emotion/styled";
import { Ref, useMemo } from "react";
import Button from "react-bootstrap/Button";
import { useDebounce } from "use-debounce";

import { NavbarHeight } from "@/common/constants";
import { processQuery } from "@/common/processing";
import { useAppSelector } from "@/common/types";
import { Icon } from "@/components/icon";
import { api } from "@/store/api";
import { selectRemoteBackendURL } from "@/store/slices/backendSlice";
import { selectFavoriteIdentifiersSet } from "@/store/slices/favoritesSlice";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";

import { ActiveFilters, hasFilters } from "./BrowseFilters";
import {
  BrowseFilters,
  browseRefinements,
  defaults,
  printingDefaults,
} from "./browseSearch";

export const Browser = styled.section`
  display: flex;
  flex-direction: column;
  container-type: inline-size;
  height: 100%;
  scrollbar-width: thin;
  overflow: auto;
  overscroll-behavior: contain;
  .browse-content:not([hidden]) {
    display: contents;
  }
  header,
  nav,
  .input-group,
  .search-controls {
    flex-shrink: 0;
  }
  @media (max-width: 767px) {
    height: calc(100dvh - ${NavbarHeight}px);
  }
  @container (max-width:250px) {
    h2 {
      font-size: 1rem;
    }
    .input-group > * {
      font-size: 0.875rem;
      padding-inline: 6px;
    }
    header {
      flex-wrap: wrap;
    }
    footer {
      flex-wrap: wrap;
    }
    footer .btn {
      padding-inline: 6px;
    }
  }
`;

export function useBrowseSearch(
  query: string,
  selection: BrowseFilters,
  { inFavorites = false, showTagTree = false } = {}
) {
  const global = useAppSelector(selectSearchSettings);
  const url = useAppSelector(selectRemoteBackendURL);
  const filters = useMemo(
    () => browseRefinements(selection, global),
    [selection, global]
  );
  const { currentData: tags } = api.endpoints.getTags.useQuery(undefined, {
    skip:
      !url ||
      (!showTagTree &&
        (!filters.includesTags.length ||
          !global.filterSettings.includesTags.length)),
  });
  const favorites = useAppSelector((state) =>
    inFavorites || filters.favorites
      ? selectFavoriteIdentifiersSet(state)
      : undefined
  );
  const value = processQuery(query);
  const [debounced] = useDebounce(value, 300);
  const term = value ? debounced : "";
  return {
    global,
    url,
    filters,
    tags,
    favorites,
    term,
    debouncing: term !== value,
  };
}

interface SearchControlsProps {
  searchLabel: string;
  query: string;
  setQuery: (query: string) => void;
  searchInput: Ref<HTMLInputElement>;
  filterButton: Ref<HTMLButtonElement>;
  openFilters: () => void;
  filters: BrowseFilters;
  apply: (filters: BrowseFilters) => void;
  printings?: boolean;
}

export function SearchControls({
  searchLabel,
  query,
  setQuery,
  searchInput,
  filterButton,
  openFilters,
  filters,
  apply,
  printings,
}: SearchControlsProps) {
  const filtered = hasFilters(filters, printings ? printingDefaults : defaults);
  return (
    <div className="mb-2 search-controls">
      <div className="input-group">
        <input
          ref={searchInput}
          type="search"
          className="form-control"
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button
          ref={filterButton}
          variant={filtered ? "primary" : "secondary"}
          title="Filters"
          aria-label="Filters"
          onClick={openFilters}
        >
          <Icon bootstrapIconName="sliders" />
        </Button>
      </div>
      {filtered && (
        <ActiveFilters filters={filters} apply={apply} printings={printings} />
      )}
    </div>
  );
}
