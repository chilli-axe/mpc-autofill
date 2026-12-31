import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import React, { useCallback, useEffect, useMemo, useRef } from "react";
import Card from "react-bootstrap/Card";
import Row from "react-bootstrap/Row";

import {
  FavouritesSourceKey,
  Unknown,
  UnknownSourceKey,
} from "@/common/constants";
import {
  CardDocuments,
  FacetBy,
  useAppDispatch,
  useAppSelector,
} from "@/common/types";
import { AutofillCollapseHeader } from "@/components/AutofillCollapse";
import { MemoizedCard } from "@/features/card/Card";
import { useGridColumns } from "@/features/card/useGridColumns";
import { selectSourceNamesByKey } from "@/store/slices/sourceDocumentsSlice";
import {
  selectCompressed,
  selectFacetBy,
  selectFacetsVisible,
  setFacetInvisible,
  setFacetKeys,
  setFacetVisible,
} from "@/store/slices/viewSettingsSlice";

const rowColumns = { xs: 2, md: 3, lg: 4, xl: 6 };

interface Section {
  key: string;
  title: string;
  items: string[];
}

function groupResults(
  facetBy: FacetBy,
  identifiers: string[],
  favorites: string[],
  documents: CardDocuments,
  sourceNames: Record<string, string>
): Section[] {
  if (facetBy === "None") return [];

  const groups = new Map<string, Section>();
  const unknown: string[] = [];
  for (const id of identifiers) {
    const card = documents[id];
    if (!card) continue;
    const key =
      facetBy === "Source"
        ? card.source
        : facetBy === "Printing"
          ? card.canonicalCard?.expansionName
          : card.canonicalArtist?.name;
    if (key == null) {
      unknown.push(id);
      continue;
    }
    let section = groups.get(key);
    if (!section) {
      const title = facetBy === "Source" ? (sourceNames[key] ?? key) : key;
      section = { key, title, items: [] };
      groups.set(key, section);
    }
    section.items.push(id);
  }

  const sections = Array.from(groups.values());
  if (favorites.length) {
    sections.unshift({
      key: FavouritesSourceKey,
      title: "Favourites",
      items: favorites,
    });
  }
  if (unknown.length) {
    sections.push({ key: UnknownSourceKey, title: Unknown, items: unknown });
  }
  return sections;
}

type ResultRow =
  | { type: "header"; section: Section; expanded: boolean }
  | { type: "cards"; headerIndex?: number; items: string[] };

interface CardResultSetProps {
  overscan: number;
  scrollElement: HTMLDivElement | null;
  imageIdentifiers: string[];
  cardDocuments: CardDocuments;
  selectedImage?: string;
  handleClick: (identifier: string) => void;
  favoriteIdentifiers: string[];
  optionNumbers: Map<string, number>;
}

const CardOptions = React.memo(function CardOptions({
  items,
  cardDocuments,
  optionNumbers,
  handleClick,
  selectedImage,
  compressed,
}: Pick<
  CardResultSetProps,
  "cardDocuments" | "optionNumbers" | "handleClick" | "selectedImage"
> & {
  items: string[];
  compressed: boolean;
}) {
  return (
    <>
      {items.map((identifier) => (
        <MemoizedCard
          key={identifier}
          maybeCardDocument={cardDocuments[identifier]}
          cardHeaderTitle={`Option ${optionNumbers.get(identifier)}`}
          cardOnClick={() => handleClick(identifier)}
          noResultsFound={false}
          highlight={identifier === selectedImage}
          compressed={compressed}
        />
      ))}
    </>
  );
});

export const CardResultSet = React.memo(function CardResultSet({
  overscan,
  scrollElement,
  imageIdentifiers,
  cardDocuments,
  selectedImage,
  handleClick,
  favoriteIdentifiers,
  optionNumbers,
}: CardResultSetProps) {
  const dispatch = useAppDispatch();
  const facetBy = useAppSelector(selectFacetBy);
  const compressed = useAppSelector(selectCompressed);
  const sourceNames = useAppSelector(selectSourceNamesByKey);
  const facetsVisible = useAppSelector(selectFacetsVisible);
  const { columns, measurementRef } = useGridColumns(rowColumns.xs);

  const sections = useMemo(
    () =>
      groupResults(
        facetBy,
        imageIdentifiers,
        favoriteIdentifiers,
        cardDocuments,
        sourceNames
      ),
    [facetBy, imageIdentifiers, favoriteIdentifiers, cardDocuments, sourceNames]
  );

  useEffect(() => {
    if (facetBy !== "None")
      dispatch(setFacetKeys(sections.map(({ key }) => key)));
  }, [dispatch, facetBy, sections]);

  const rows = useMemo(() => {
    const result: ResultRow[] = [];
    function addCards(items: string[], headerIndex?: number) {
      for (let i = 0; i < items.length; i += columns) {
        result.push({
          type: "cards",
          headerIndex,
          items: items.slice(i, i + columns),
        });
      }
    }
    if (facetBy === "None") addCards(imageIdentifiers);
    for (const section of sections) {
      const expanded = facetsVisible[section.key] ?? true;
      const headerIndex = result.length;
      result.push({ type: "header", section, expanded });
      if (expanded) addCards(section.items, headerIndex);
    }
    return result;
  }, [columns, facetBy, facetsVisible, imageIdentifiers, sections]);

  const cardHeight = useRef(compressed ? 197 : 300);
  const cardRow = useRef<HTMLDivElement>(null);
  const getItemKey = useCallback(
    (index: number) => {
      const row = rows[index];
      return row.type === "header" ? `section-${row.section.key}` : index;
    },
    [rows]
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollElement,
    getItemKey,
    estimateSize: (index) =>
      rows[index].type === "header" ? 60 : cardHeight.current,
    overscan,
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range);
      const first = rows[range.startIndex];
      if (
        first.type === "cards" &&
        first.headerIndex != null &&
        first.headerIndex < indices[0]
      ) {
        indices.unshift(first.headerIndex);
      }
      return indices;
    },
  });
  const visibleRows = virtualizer.getVirtualItems();
  const firstCardRow = visibleRows.find(
    ({ index }) => rows[index].type === "cards"
  )?.index;

  // Card rows share a height. Keep individual measurements for wrapping headings.
  useEffect(() => {
    if (!cardRow.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const { height } = entry.contentRect;
      if (height > 0 && height !== cardHeight.current) {
        cardHeight.current = height;
        virtualizer.measure({ keepMeasured: true });
      }
    });
    observer.observe(cardRow.current);
    return () => observer.disconnect();
  }, [firstCardRow, virtualizer]);

  function toggleSection(
    section: Section,
    expanded: boolean,
    index: number,
    start: number
  ) {
    if (expanded && start < (scrollElement?.scrollTop ?? 0)) {
      virtualizer.scrollToIndex(index, { align: "start" });
    }
    dispatch(
      expanded ? setFacetInvisible(section.key) : setFacetVisible(section.key)
    );
  }

  return (
    <div
      className="position-relative"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {visibleRows.map(({ index, key, start, size }) => {
        const row = rows[index];
        if (row.type === "header") {
          const { section, expanded } = row;
          const cardRows = expanded
            ? Math.ceil(section.items.length / columns)
            : 0;
          return (
            <div
              key={key}
              className="position-absolute w-100 pe-none"
              style={{
                top: start,
                height: size + cardRows * cardHeight.current,
                zIndex: 2,
              }}
            >
              <Card
                className="position-sticky top-0 pe-auto"
                data-index={index}
                ref={virtualizer.measureElement}
              >
                <AutofillCollapseHeader
                  expanded={expanded}
                  onClick={() => toggleSection(section, expanded, index, start)}
                  title={
                    <h3 className="orpheus prevent-select fst-italic">
                      {section.title}
                    </h3>
                  }
                  subtitle={`${section.items.length} version${
                    section.items.length !== 1 ? "s" : ""
                  }`}
                />
              </Card>
            </div>
          );
        }

        return (
          <Row
            key={key}
            ref={index === firstCardRow ? cardRow : null}
            className="card-result-row g-0 px-1 position-absolute w-100"
            {...rowColumns}
            style={{ top: start }}
          >
            <CardOptions
              items={row.items}
              cardDocuments={cardDocuments}
              optionNumbers={optionNumbers}
              handleClick={handleClick}
              selectedImage={selectedImage}
              compressed={compressed}
            />
          </Row>
        );
      })}
      <Row
        {...rowColumns}
        ref={measurementRef}
        aria-hidden="true"
        className="g-0 invisible"
      >
        <div />
      </Row>
    </div>
  );
});
