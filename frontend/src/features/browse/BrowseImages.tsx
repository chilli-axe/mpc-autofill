import styled from "@emotion/styled";
import { useMemo, useRef, useState } from "react";
import Button from "react-bootstrap/Button";
import { useDebounce } from "use-debounce";

import { NavbarHeight } from "@/common/constants";
import { useAppSelector } from "@/common/types";
import { Icon } from "@/components/icon";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { selectRemoteBackendURL } from "@/store/slices/backendSlice";
import { selectFavoriteIdentifiersSet } from "@/store/slices/favoritesSlice";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";

import { ActiveFilters, FilterEditor, hasFilters } from "./BrowseFilters";
import { BrowseHeading } from "./BrowseHeading";
import {
  BrowseFilters,
  browseRequest,
  defaults,
  ImageSource,
  Location,
} from "./browseSearch";
import { ImageResults } from "./ImageResults";
import {
  canConnect,
  ImageSources,
  locationNames,
  SourceSettingsPanel,
  useImageSources,
} from "./ImageSources";

const Browser = styled.section`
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

interface Props {
  onBack: () => void;
}

export function BrowseImages({ onBack }: Props) {
  const [showTree, setShowTree] = useState(true);
  const [location, setLocation] = useState<Location>();
  const [browseAll, setBrowseAll] = useState(false);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<ImageSource | "filters">();
  const [filters, setFilters] = useState(defaults);
  const filterButton = useRef<HTMLButtonElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const roots = useImageSources();
  const names = locationNames(roots, location);
  const name = names[names.length - 1];
  const global = useAppSelector(selectSearchSettings);
  const url = useAppSelector(selectRemoteBackendURL);
  const favorites = useAppSelector((state) =>
    filters.favorites ? selectFavoriteIdentifiersSet(state) : undefined
  );
  const { forceUpdateValue } = useClientSearchContext();
  const value = query.trim();
  const [debounced] = useDebounce(value, 300);
  const term = value ? debounced : "";
  const waiting = !location && !browseAll && !value;
  const searchLabel = location ? "Search " + name : "Search all sources";
  const filtered = hasFilters(filters);
  const request = useMemo(
    () => browseRequest(term, filters, global, location, favorites),
    [term, filters, global, location, favorites]
  );

  function choose(next?: Location, expand = false) {
    setLocation(next);
    setBrowseAll(!next);
    setShowTree(expand);
    if (filters.disabledSources.length)
      setFilters({ ...filters, disabledSources: [] });
  }

  function closeMenu() {
    setMenu(undefined);
    if (location && names.length <= location.path.length)
      choose({ source: location.source, path: [] }, true);
    const button = menu === "filters" ? filterButton : sourceButton;
    requestAnimationFrame(() => button.current?.focus());
  }

  function apply(next: BrowseFilters) {
    setFilters(next);
    if (!location) setBrowseAll(true);
    setShowTree(false);
    if (menu) closeMenu();
  }

  const empty = (
    <p role="status">
      {filtered
        ? "No images match these filters."
        : term
        ? "No matches in " + name + "."
        : "No images available."}
      {term && location && (
        <Button variant="link" onClick={() => choose()}>
          Search all sources
        </Button>
      )}
      {!term && !filtered && location && canConnect(location.source) && (
        <Button variant="link" onClick={() => setMenu(location.source)}>
          Connect
        </Button>
      )}
    </p>
  );

  return (
    <Browser
      aria-label="Browse Images"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          if (menu) closeMenu();
          else if (!query) onBack();
        }
      }}
    >
      {menu === "filters" ? (
        <FilterEditor
          filters={filters}
          apply={apply}
          onBack={closeMenu}
          showSources={
            !location || (location.source === "remote" && !location.path.length)
          }
        />
      ) : menu ? (
        <SourceSettingsPanel
          source={menu}
          onBack={closeMenu}
          hasImages={menu === "remote" ? !!url : !!roots[menu].count}
          onView={() => {
            setMenu(undefined);
            setQuery("");
            choose({ source: menu, path: [] });
            requestAnimationFrame(() => sourceButton.current?.focus());
          }}
        />
      ) : null}
      <div hidden={!!menu} className="browse-content">
        <BrowseHeading
          title="Browse Images"
          backLabel="Back to project tools"
          onBack={onBack}
        />
        <button
          ref={sourceButton}
          type="button"
          className="d-flex align-items-center gap-2 py-2 mb-2 bg-transparent text-white border-0"
          title={names.join(" / ")}
          onClick={() => setShowTree(!showTree)}
          aria-expanded={showTree}
        >
          <Icon bootstrapIconName={showTree ? "folder2-open" : "folder2"} />
          <span className="text-truncate">
            {showTree ? "Sources" : waiting ? "Choose a source" : name}
          </span>
          <Icon bootstrapIconName={showTree ? "chevron-up" : "chevron-down"} />
        </button>
        {showTree && (
          <ImageSources
            roots={roots}
            active={!waiting}
            selected={location}
            choose={choose}
            connect={setMenu}
          />
        )}
        <div className="mb-2 search-controls">
          <div className="input-group">
            <input
              type="search"
              className="form-control"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setShowTree(
                  !event.target.value.trim() && !location && !browseAll
                );
              }}
            />
            <Button
              ref={filterButton}
              variant={filtered ? "primary" : "secondary"}
              title="Filters"
              aria-label="Filters"
              onClick={() => setMenu("filters")}
            >
              <Icon bootstrapIconName="sliders" />
            </Button>
          </div>
          {filtered && <ActiveFilters filters={filters} apply={apply} />}
        </div>
        {waiting ? (
          <p className="small">
            Choose a source to browse its images or search across all sources.
          </p>
        ) : term !== value ? (
          <p role="status">Searching…</p>
        ) : request.cardIdentifiers?.length === 0 ? (
          empty
        ) : (
          <ImageResults
            key={JSON.stringify([location, request, url, forceUpdateValue])}
            location={location}
            request={request}
            sort={filters.sort}
          >
            {empty}
          </ImageResults>
        )}
      </div>
    </Browser>
  );
}
