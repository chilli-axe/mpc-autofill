/**
 * This module contains a component which allows the user to select between
 * different card versions while seeing them all at once.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Button from "react-bootstrap/Button";
import Modal from "react-bootstrap/Modal";
import Row from "react-bootstrap/Row";
import { shallowEqual } from "react-redux";
import { useDebounce } from "use-debounce";

import { ExploreDebounceMS, Printing } from "@/common/constants";
import { SortBy } from "@/common/schema_types";
import {
  CardDocument,
  FilterSettings,
  SourceSettings,
  useAppSelector,
} from "@/common/types";
import { Blurrable } from "@/components/Blurrable";
import { OverflowCol } from "@/components/OverflowCol";
import { Spinner, useLoadingIndicator } from "@/components/Spinner";
import { CardResultSet } from "@/features/card/CardResultSet";
import { useGridSelectorIndex } from "@/features/clientSearch/clientSearchHooks";
import { GridSelectorFilters } from "@/features/gridSelector/GridSelectorFilters";
import { GenericErrorPage } from "@/features/ui/GenericErrorPage";
import { selectCardDocumentsByIdentifiers } from "@/store/slices/cardDocumentsSlice";
import { selectFavoriteIdentifiersSet } from "@/store/slices/favoritesSlice";
import {
  getDefaultSearchSettings,
  selectSearchSettings,
} from "@/store/slices/searchSettingsSlice";
import {
  selectDefaultExcludedTags,
  selectSourceDocuments,
} from "@/store/slices/sourceDocumentsSlice";

const HeightDelta = 200;

interface GridSelectorProps {
  title?: string;
  testId: string;
  imageIdentifiers: Array<string>;
  selectedImage?: string;
  show: boolean;
  handleClose: {
    (): void;
    (event: React.MouseEvent<HTMLButtonElement, MouseEvent>): void;
  };
  onClick: {
    (identifier: string): void;
  };
  searchq?: string;
  /** When false, ignore project-level search settings and use unconstrained defaults instead. */
  applySearchSettings?: boolean;
}

export function GridSelectorModal({
  title = "Select Version",
  testId,
  imageIdentifiers,
  selectedImage,
  show,
  handleClose,
  onClick,
  searchq,
  applySearchSettings = true,
}: GridSelectorProps) {
  //# region queries and hooks

  const favoriteIdentifiersSet = useAppSelector(selectFavoriteIdentifiersSet);
  const globalSearchSettings = useAppSelector(selectSearchSettings);
  const cardDocumentsByIdentifier = useAppSelector(
    (state) => selectCardDocumentsByIdentifiers(state, imageIdentifiers),
    shallowEqual
  );
  const cards = useMemo(
    () =>
      imageIdentifiers
        .map((id) => cardDocumentsByIdentifier[id])
        .filter((card): card is CardDocument => card !== undefined),
    [imageIdentifiers, cardDocumentsByIdentifier]
  );
  const index = useGridSelectorIndex(show ? cards : undefined);
  const sourceDocuments = useAppSelector(selectSourceDocuments);
  const defaultExcludedTags = useAppSelector(selectDefaultExcludedTags);

  //# endregion

  //# region state

  const [entered, setEntered] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState<boolean>(true);
  const [resultsElement, setResultsElement] = useState<HTMLDivElement | null>(
    null
  );
  const focusRef = useRef<HTMLInputElement>(null);

  const [initialSettings] = useState(() =>
    applySearchSettings
      ? {
          filterSettings: globalSearchSettings.filterSettings,
          sourceSettings: {
            sources: globalSearchSettings.sourceSettings.sources.filter(
              ([, enabled]) => enabled
            ),
          },
        }
      : getDefaultSearchSettings(sourceDocuments ?? {}, defaultExcludedTags)
  );
  const [filterSettings, setFilterSettings] = useState<FilterSettings>(
    initialSettings.filterSettings
  );
  const [sourceSettings, setSourceSettings] = useState<SourceSettings>(
    initialSettings.sourceSettings
  );
  const [sortBy, setSortBy] = useState<SortBy | undefined>(undefined);
  const [filteredIdentifiers, setFilteredIdentifiers] =
    useState<Array<string>>(imageIdentifiers);
  const [isFiltering, setIsFiltering] = useState(true);
  const [artists, setArtists] = useState<Array<string>>([]);
  const [printings, setPrintings] = useState<Array<Printing>>([]);

  const selectImage = useCallback(
    (identifier: string) => {
      onClick(identifier);
      handleClose();
    },
    [onClick, handleClose]
  );

  //# endregion

  //# region debouncing

  const filters = useMemo(
    () => ({ filterSettings, sourceSettings, sortBy, artists, printings }),
    [filterSettings, sourceSettings, sortBy, artists, printings]
  );
  const [debouncedFilter, debouncedFilterState] = useDebounce(
    filters,
    ExploreDebounceMS
  );

  //# endregion

  //# region effects

  useEffect(() => {
    if (index === undefined) return;
    if (index === null) {
      setFilteredIdentifiers(imageIdentifiers);
      setIsFiltering(false);
      return;
    }
    let cancelled = false;
    setIsFiltering(true);
    index
      .filter(
        {
          searchTypeSettings: globalSearchSettings.searchTypeSettings,
          filterSettings: debouncedFilter.filterSettings,
          sourceSettings: debouncedFilter.sourceSettings,
        },
        debouncedFilter.sortBy,
        debouncedFilter.artists,
        debouncedFilter.printings
      )
      .catch(() => imageIdentifiers)
      .then((ids) => {
        if (cancelled) return;
        setFilteredIdentifiers((previous) =>
          shallowEqual(previous, ids) ? previous : ids
        );
        setIsFiltering(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    index,
    debouncedFilter,
    imageIdentifiers,
    globalSearchSettings.searchTypeSettings,
  ]);

  //# endregion

  //# region computed constants

  const { favoriteIdentifiersInFilteredResults, sortedFilteredIdentifiers } =
    useMemo(() => {
      const favorites: string[] = [];
      const others: string[] = [];
      for (const id of filteredIdentifiers) {
        (favoriteIdentifiersSet.has(id) ? favorites : others).push(id);
      }
      return {
        favoriteIdentifiersInFilteredResults: favorites,
        sortedFilteredIdentifiers: favorites.length
          ? favorites.concat(others)
          : filteredIdentifiers,
      };
    }, [filteredIdentifiers, favoriteIdentifiersSet]);

  // Keep option numbers stable across filters, sorting and grouping.
  const optionNumbers = useMemo(() => {
    const map = new Map<string, number>();
    imageIdentifiers.forEach((id, index) => map.set(id, index + 1));
    return map;
  }, [imageIdentifiers]);

  const loading = index === undefined || isFiltering;
  const displaySpinner = useLoadingIndicator(show && entered && loading);
  const busy = loading || debouncedFilterState.isPending() || displaySpinner;

  // Constraints derived from the project-level search settings (only applied when applySearchSettings is true)
  const projectFilter = applySearchSettings
    ? globalSearchSettings.filterSettings
    : undefined;
  const modalTitle = `${title} — ${filteredIdentifiers.length.toLocaleString()} result${
    filteredIdentifiers.length !== 1 ? "s" : ""
  }`;

  const noSearchResults = sortedFilteredIdentifiers.length === 0 && !busy;

  //# endregion

  return (
    <Modal
      scrollable
      show={show}
      onEntered={() => {
        setEntered(true);
        if (focusRef.current) {
          focusRef.current.focus();
        }
      }}
      onHide={handleClose}
      size="xl"
      data-testid={testId}
    >
      <Modal.Header closeButton>
        <div className="d-flex align-items-center gap-2">
          <Modal.Title>{modalTitle}</Modal.Title>
          <Button
            variant="outline-primary"
            size="sm"
            onClick={() => setSettingsVisible((v) => !v)}
          >
            <i
              className={`bi bi-chevron-${settingsVisible ? "left" : "right"}`}
            />{" "}
            Filters
          </Button>
        </div>
      </Modal.Header>
      <Modal.Body className="p-0" style={{ overflowY: "hidden" }}>
        <Row className="g-0">
          {settingsVisible && (
            <OverflowCol
              lg={3}
              sm={4}
              xs={6}
              className="border-end p-0"
              heightDelta={HeightDelta}
            >
              <GridSelectorFilters
                imageIdentifiers={imageIdentifiers}
                focusRef={focusRef}
                selectImage={selectImage}
                sortBy={sortBy}
                setSortBy={setSortBy}
                printings={printings}
                setPrintings={setPrintings}
                artists={artists}
                setArtists={setArtists}
                filterSettings={filterSettings}
                setFilterSettings={setFilterSettings}
                sourceSettings={sourceSettings}
                setSourceSettings={setSourceSettings}
                projectFilter={projectFilter}
              />
            </OverflowCol>
          )}
          <OverflowCol
            ref={setResultsElement}
            data-testid="grid-selector-results"
            lg={settingsVisible ? 9 : 12}
            sm={settingsVisible ? 8 : 12}
            xs={settingsVisible ? 6 : 12}
            className="p-0"
            heightDelta={HeightDelta}
          >
            {displaySpinner && (
              <Spinner size={6} zIndex={3} positionAbsolute={true} />
            )}
            <Blurrable disabled={displaySpinner} inert={busy}>
              <CardResultSet
                overscan={entered ? 2 : 0}
                scrollElement={resultsElement}
                cardDocuments={cardDocumentsByIdentifier}
                imageIdentifiers={sortedFilteredIdentifiers}
                handleClick={selectImage}
                selectedImage={selectedImage}
                favoriteIdentifiers={favoriteIdentifiersInFilteredResults}
                optionNumbers={optionNumbers}
              />
            </Blurrable>
            {noSearchResults && (
              <GenericErrorPage
                title="No results :("
                text={["Your filters didn't match any results."]}
              />
            )}
          </OverflowCol>
        </Row>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={handleClose}>
          Close
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
