import styled from "@emotion/styled";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import Button from "react-bootstrap/Button";
import Card from "react-bootstrap/Card";
import Collapse from "react-bootstrap/Collapse";
import { useDebounce } from "use-debounce";

import { NavbarHeight } from "@/common/constants";
import { useAppSelector } from "@/common/types";
import { Icon } from "@/components/icon";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { api } from "@/store/api";
import { selectRemoteBackendURL } from "@/store/slices/backendSlice";
import { selectFavoriteIdentifiersSet } from "@/store/slices/favoritesSlice";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";

import { ActiveFilters, FilterEditor, hasFilters } from "./BrowseFilters";
import { BrowseHeading } from "./BrowseHeading";
import {
  BrowseFilters,
  BrowseLocation,
  browseRefinements,
  browseRequest,
  defaults,
  ImageSource,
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
  initialSource?: ImageSource;
}

export function BrowseImages({ onBack, initialSource }: Props) {
  const [showTree, setShowTree] = useState(true);
  const [selected, setSelected] = useState<BrowseLocation | undefined>(
    () => initialSource && { source: initialSource, path: [] }
  );
  const inFavorites = selected === "favorites";
  const location = inFavorites ? undefined : selected;
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<ImageSource | "filters">();
  const [selection, setSelection] = useState(defaults);
  const treeId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const roots = useImageSources();
  const disconnected = !!location && roots[location.source].connected === false;
  const names = locationNames(roots, selected);
  const name = names[names.length - 1];
  const global = useAppSelector(selectSearchSettings);
  const url = useAppSelector(selectRemoteBackendURL);
  const filters = useMemo(
    () => browseRefinements(selection, global),
    [selection, global]
  );
  const { currentData: tags } = api.endpoints.getTags.useQuery(undefined, {
    skip:
      !url ||
      !filters.includesTags.length ||
      !global.filterSettings.includesTags.length,
  });
  const favorites = useAppSelector((state) =>
    inFavorites || filters.favorites
      ? selectFavoriteIdentifiersSet(state)
      : undefined
  );
  const { forceUpdateValue } = useClientSearchContext();
  const value = query.trim();
  const [debounced] = useDebounce(value, 300);
  const term = value ? debounced : "";
  const searchLabel = selected ? "Search " + name : "Search all sources";
  const filtered = hasFilters(filters);
  const request = useMemo(
    () => browseRequest(term, filters, global, location, favorites, tags),
    [term, filters, global, location, favorites, tags]
  );

  useEffect(() => {
    searchInput.current?.focus({ preventScroll: true });
  }, [disconnected]);

  const choose = useCallback((next?: BrowseLocation, focusSearch = true) => {
    setSelected(next);
    setSelection((current) => {
      const favorites = !!next && next !== "favorites" && current.favorites;
      if (!current.disabledSources.length && favorites === current.favorites)
        return current;
      return { ...current, disabledSources: [], favorites };
    });
    if (focusSearch) searchInput.current?.focus({ preventScroll: true });
  }, []);

  function closeMenu() {
    setMenu(undefined);
    if (location && names.length <= location.path.length)
      choose({ source: location.source, path: [] }, false);
    const button = menu === "filters" ? filterButton : sourceButton;
    requestAnimationFrame(() => button.current?.focus());
  }

  function apply(next: BrowseFilters) {
    setSelection(browseRefinements(next, global));
    if (menu) closeMenu();
  }

  const empty = (
    <p role="status">
      {inFavorites && !favorites?.size
        ? "No favorites yet."
        : filtered
        ? "No images match these filters."
        : term
        ? "No matches in " + name + "."
        : "No images available."}
      {term && selected && (
        <Button variant="link" onClick={() => choose()}>
          Search all sources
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
          else if (disconnected || !query) onBack();
        }
      }}
    >
      {menu === "filters" ? (
        <FilterEditor
          filters={filters}
          apply={apply}
          onBack={closeMenu}
          showFavorites={!inFavorites}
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
            choose({ source: menu, path: [] }, false);
            requestAnimationFrame(() => searchInput.current?.focus());
          }}
        />
      ) : null}
      <div hidden={!!menu} className="browse-content">
        <BrowseHeading
          title="Browse Images"
          backLabel="Back to project tools"
          autoFocus={false}
          onBack={onBack}
        />
        <Card bg="secondary" className="flex-shrink-0 mb-2">
          <Card.Header
            as="button"
            ref={sourceButton}
            type="button"
            className="d-flex align-items-center gap-2 text-white border-0 px-2 py-2"
            title={names.join(" / ")}
            onClick={() => setShowTree(!showTree)}
            aria-label={showTree ? "Sources" : `Sources, ${name}`}
            aria-controls={treeId}
            aria-expanded={showTree}
          >
            <Icon bootstrapIconName={showTree ? "folder2-open" : "folder2"} />
            <span className="fw-semibold">Sources</span>
            {!showTree && <small className="text-truncate">{name}</small>}
            <span className="ms-auto">
              <Icon
                bootstrapIconName={showTree ? "chevron-up" : "chevron-down"}
              />
            </span>
          </Card.Header>
          <Collapse in={showTree}>
            <div id={treeId} inert={!showTree}>
              <ImageSources
                roots={roots}
                selected={selected}
                choose={choose}
                connect={setMenu}
              />
            </div>
          </Collapse>
        </Card>
        {disconnected ? (
          <p role="status">
            This source is disconnected.
            {canConnect(location.source) && (
              <Button variant="link" onClick={() => setMenu(location.source)}>
                Connect
              </Button>
            )}
          </p>
        ) : (
          <>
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
                  onClick={() => setMenu("filters")}
                >
                  <Icon bootstrapIconName="sliders" />
                </Button>
              </div>
              {filtered && <ActiveFilters filters={filters} apply={apply} />}
            </div>
            {request.cardIdentifiers?.length === 0 ? (
              empty
            ) : (
              <ImageResults
                key={JSON.stringify([url, forceUpdateValue])}
                debouncing={term !== value}
                location={location}
                request={request}
                sort={filters.sort}
              >
                {empty}
              </ImageResults>
            )}
          </>
        )}
      </div>
    </Browser>
  );
}
