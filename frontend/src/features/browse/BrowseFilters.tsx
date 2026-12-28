import styled from "@emotion/styled";
import { ReactElement, useState } from "react";
import Button from "react-bootstrap/Button";

import { SortByOptions } from "@/common/constants";
import { FilterSettings as FilterValues, useAppSelector } from "@/common/types";
import { getSourceRowsFromSourceSettings } from "@/common/utils";
import { AutofillCollapse } from "@/components/AutofillCollapse";
import { Icon } from "@/components/icon";
import { NullableSortByFilter } from "@/features/filters/SortByFilter";
import { FilterSettings } from "@/features/searchSettings/FilterSettings";
import { SearchTypeSettings } from "@/features/searchSettings/SearchTypeSettings";
import { SourceSettings } from "@/features/searchSettings/SourceSettings";
import { useGetLanguagesQuery } from "@/store/api";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";
import { selectSourceDocuments } from "@/store/slices/sourceDocumentsSlice";
import { Toggle } from "@/vendor/react-bootstrap-toggle";

import { BrowseHeading } from "./BrowseHeading";
import { BrowseFilters, defaults, withinLimits } from "./browseSearch";

const Sections = styled.div`
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
  overscroll-behavior: contain;
  .react-dropdown-tree-select .dropdown {
    display: block;
  }
  .dropdown-content,
  .dropdown-trigger,
  .tree-viewport {
    max-width: 100%;
  }
  .tree-viewport .node,
  .tree-viewport .node > label {
    display: flex;
    align-items: center;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  @container (max-width: 300px) {
    .col-md-6 {
      width: 100%;
    }
    .toggle,
    table {
      font-size: 0.85rem;
    }
    th:empty,
    td:empty {
      display: none;
    }
  }
`;

function Section({
  title,
  children,
  zIndex,
  expanded = false,
}: {
  title: string;
  children: ReactElement;
  zIndex: number;
  expanded?: boolean;
}) {
  const [open, setOpen] = useState(expanded);
  return (
    <AutofillCollapse
      title={<h5>{title}</h5>}
      expanded={open}
      onClick={() => setOpen(!open)}
      zIndex={zIndex}
      pad={2}
    >
      {children}
    </AutofillCollapse>
  );
}

interface FilterProps {
  filters: BrowseFilters;
  apply: (next: BrowseFilters) => void;
}

export function FilterEditor({
  filters,
  apply,
  onBack,
  showSources,
}: FilterProps & { onBack: () => void; showSources: boolean }) {
  const [draft, setDraft] = useState(filters);
  const [reset, setReset] = useState(0);
  const { filterSettings: limits, sourceSettings } =
    useAppSelector(selectSearchSettings);
  const sources = getSourceRowsFromSourceSettings(sourceSettings).filter(
    ([, enabled]) => enabled
  );
  const update = (changes: Partial<BrowseFilters>) =>
    setDraft((previous) => ({ ...previous, ...changes }));
  const values = withinLimits(draft, limits);
  const updateFilters = (next: FilterValues) => {
    update({
      ...next,
      minimumDPI:
        next.minimumDPI === limits.minimumDPI
          ? defaults.minimumDPI
          : next.minimumDPI,
      maximumDPI:
        next.maximumDPI === limits.maximumDPI
          ? defaults.maximumDPI
          : next.maximumDPI,
      maximumSize:
        next.maximumSize === limits.maximumSize
          ? defaults.maximumSize
          : next.maximumSize,
    });
  };
  return (
    <>
      <BrowseHeading title="Filters" onBack={onBack} />
      <Sections className="px-1">
        <Section title="Search" zIndex={3}>
          <>
            <SearchTypeSettings
              searchTypeSettings={{
                fuzzySearch: !draft.precise,
                filterCardbacks: false,
              }}
              setSearchTypeSettings={({ fuzzySearch }) =>
                update({ precise: !fuzzySearch })
              }
              enableFiltersApplyToCardbacks={false}
            />
            <div className="mt-2 px-1">
              <Toggle
                active={draft.favorites}
                onChange={(favorites) => update({ favorites })}
                on="Favorites only"
                off="All images"
              />
            </div>
          </>
        </Section>
        <Section title="Sort" zIndex={2}>
          <NullableSortByFilter
            sortBy={draft.sort}
            setSortBy={(sort) => update({ sort })}
          />
        </Section>
        <Section title="Filter" zIndex={1} expanded>
          <>
            <FilterSettings
              key={reset}
              filterSettings={values}
              setFilterSettings={updateFilters}
              minDPILowerBound={limits.minimumDPI}
              maxDPIUpperBound={limits.maximumDPI}
              maxSizeUpperBound={limits.maximumSize}
              allowedLanguages={limits.languages}
              showBoilerplate={false}
            />
            {showSources && sources.length > 1 && (
              <SourceSettings
                sourceSettings={{
                  sources: sources.map(([id]) => [
                    id,
                    !draft.disabledSources.includes(id),
                  ]),
                }}
                setSourceSettings={(next) =>
                  update({
                    disabledSources: getSourceRowsFromSourceSettings(next)
                      .filter(([, active]) => !active)
                      .map(([id]) => id),
                  })
                }
                enableReorderingSources={false}
                showBoilerplate={false}
              />
            )}
          </>
        </Section>
      </Sections>
      <footer className="d-flex gap-2 py-3">
        <Button
          variant="secondary"
          onClick={() => {
            setDraft(defaults);
            setReset(reset + 1);
          }}
        >
          Reset
        </Button>
        <Button className="flex-fill" onClick={() => apply(draft)}>
          Apply filters
        </Button>
      </footer>
    </>
  );
}

export function hasFilters(filters: BrowseFilters) {
  return Object.entries(filters).some(([key, value]) =>
    Array.isArray(value)
      ? value.length > 0
      : value !== defaults[key as keyof BrowseFilters]
  );
}

export function ActiveFilters({ filters, apply }: FilterProps) {
  const { data: languages } = useGetLanguagesQuery();
  const sources = useAppSelector(selectSourceDocuments);
  const chips: { label: string; change: Partial<BrowseFilters> }[] = [];
  if (filters.precise)
    chips.push({ label: "Precise Search", change: { precise: false } });
  if (filters.favorites)
    chips.push({ label: "Favorites", change: { favorites: false } });
  if (filters.sort)
    chips.push({
      label: SortByOptions[filters.sort],
      change: { sort: undefined },
    });
  if (filters.minimumDPI !== defaults.minimumDPI)
    chips.push({
      label: filters.minimumDPI + "+ DPI",
      change: { minimumDPI: defaults.minimumDPI },
    });
  if (filters.maximumDPI !== defaults.maximumDPI)
    chips.push({
      label: "Up to " + filters.maximumDPI + " DPI",
      change: { maximumDPI: defaults.maximumDPI },
    });
  if (filters.maximumSize !== defaults.maximumSize)
    chips.push({
      label: "Up to " + filters.maximumSize + " MB",
      change: { maximumSize: defaults.maximumSize },
    });
  for (const key of ["languages", "includesTags", "excludesTags"] as const) {
    for (const item of filters[key]) {
      const label =
        key === "languages"
          ? languages?.find((lang) => lang.code === item)?.name ?? item
          : key === "excludesTags"
          ? "No " + item
          : item;
      chips.push({
        label,
        change: { [key]: filters[key].filter((value) => value !== item) },
      });
    }
  }
  const disabled = filters.disabledSources;
  if (disabled.length)
    chips.push({
      label:
        disabled.length === 1
          ? "No " + sources?.[disabled[0]]?.name
          : disabled.length + " sources off",
      change: { disabledSources: [] },
    });
  return (
    <div
      className="d-flex flex-wrap gap-1 mt-2 overflow-y-auto"
      style={{ maxHeight: 88 }}
    >
      {chips.map(({ label, change }, index) => (
        <Button
          key={index}
          size="sm"
          variant="secondary"
          className="rounded-pill text-break"
          aria-label={"Remove " + label}
          onClick={() => apply({ ...filters, ...change })}
        >
          {label} <Icon bootstrapIconName="x" />
        </Button>
      ))}
      {chips.length > 1 && (
        <Button size="sm" variant="link" onClick={() => apply(defaults)}>
          Clear all
        </Button>
      )}
    </div>
  );
}
