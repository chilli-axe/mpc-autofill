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

import { Icon } from "@/components/icon";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";

import { FilterEditor, hasFilters } from "./BrowseFilters";
import { BrowseHeading } from "./BrowseHeading";
import { Browser, SearchControls, useBrowseSearch } from "./BrowsePanel";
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
  const folder = inFavorites ? undefined : selected;
  const tagPath = folder?.source === "tags" ? folder.path : undefined;
  const location = folder?.source === "tags" ? undefined : folder;
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<ImageSource | "filters">();
  const [selection, setSelection] = useState<BrowseFilters>(defaults);
  const treeId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const { global, url, filters, tags, favorites, term, debouncing } =
    useBrowseSearch(query, selection, { inFavorites, showTagTree: true });
  const roots = useImageSources(filters, tags);
  const disconnected = !!location && roots[location.source].connected === false;
  const names = locationNames(roots, selected);
  const name = names[names.length - 1];
  if (
    tagPath &&
    (!roots.tags.children.size || names.length <= tagPath.length)
  ) {
    setSelected(undefined);
  }
  const { forceUpdateValue } = useClientSearchContext();
  const searchLabel = selected ? "Search " + name : "Search all sources";
  const filtered = hasFilters(filters);
  const scopedFilters = useMemo(() => {
    if (!tagPath) return filters;
    const tag = tagPath.at(-1);
    const includesTags = tag ? [tag] : Array.from(roots.tags.children.keys());
    return { ...filters, includesTags };
  }, [filters, tagPath, roots.tags]);
  const searchTags =
    scopedFilters.includesTags.length &&
    global.filterSettings.includesTags.length
      ? tags
      : undefined;
  const request = useMemo(
    () =>
      browseRequest(
        term,
        scopedFilters,
        global,
        location,
        favorites,
        searchTags
      ),
    [term, scopedFilters, global, location, favorites, searchTags]
  );

  useEffect(() => {
    searchInput.current?.focus({ preventScroll: true });
  }, [disconnected]);

  const choose = useCallback((next?: BrowseLocation, focusSearch = true) => {
    setSelected(next);
    setSelection((current) => {
      if (next && next !== "favorites" && next.source === "tags")
        return current;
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
            <SearchControls
              searchLabel={searchLabel}
              query={query}
              setQuery={setQuery}
              searchInput={searchInput}
              filterButton={filterButton}
              openFilters={() => setMenu("filters")}
              filters={filters}
              apply={apply}
            />
            {request.cardIdentifiers?.length === 0 ? (
              empty
            ) : (
              <ImageResults
                key={JSON.stringify([url, forceUpdateValue])}
                debouncing={debouncing}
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
