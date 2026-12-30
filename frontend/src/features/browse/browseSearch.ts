import { MaximumDPI, MaximumSize, MinimumDPI } from "@/common/constants";
import { processSearchQuery } from "@/common/processing";
import {
  ExploreSearchRequest,
  FilterSettings,
  SearchSettings,
  SortBy,
  Tag,
} from "@/common/schema_types";
import { CardDocument, ClientImageSource, ImagePage } from "@/common/types";
import {
  getSourceRowsFromSourceSettings,
  parseDjangoDate,
} from "@/common/utils";
import { flattenTags, restrictTags } from "@/features/clientSearch/tags";

export type ImageSource = ClientImageSource | "remote";
export type Location = { source: ImageSource; path: string[] };
export type FolderLocation = Location | { source: "tags"; path: string[] };
export type BrowseLocation = FolderLocation | "favorites";
export type BrowseFilters = FilterSettings & {
  favorites: boolean;
  precise: boolean;
  sort: SortBy;
  disabledSources: number[];
};

export const defaults: BrowseFilters & { sort: SortBy } = {
  minimumDPI: MinimumDPI,
  maximumDPI: MaximumDPI,
  maximumSize: MaximumSize,
  languages: [],
  includesTags: [],
  excludesTags: [],
  favorites: false,
  precise: false,
  disabledSources: [],
  sort: SortBy.DateCreatedDescending,
};

export const printingDefaults: BrowseFilters = {
  ...defaults,
  sort: SortBy.DateCreatedDescending,
};

export function withinLimits(
  filters: BrowseFilters,
  global: FilterSettings
): FilterSettings {
  return {
    minimumDPI: Math.max(filters.minimumDPI, global.minimumDPI),
    maximumDPI: Math.min(filters.maximumDPI, global.maximumDPI),
    maximumSize: Math.min(filters.maximumSize, global.maximumSize),
    languages: filters.languages,
    includesTags: filters.includesTags,
    excludesTags: filters.excludesTags,
  };
}

export function browseRefinements(
  filters: BrowseFilters,
  global: SearchSettings
): BrowseFilters {
  const { minimumDPI, maximumDPI, maximumSize } = global.filterSettings;
  const enabled = getSourceRowsFromSourceSettings(global.sourceSettings)
    .filter(([, active]) => active)
    .map(([id]) => id);
  return {
    ...filters,
    minimumDPI:
      filters.minimumDPI > minimumDPI && filters.minimumDPI <= maximumDPI
        ? filters.minimumDPI
        : defaults.minimumDPI,
    maximumDPI:
      filters.maximumDPI < maximumDPI && filters.maximumDPI >= minimumDPI
        ? filters.maximumDPI
        : defaults.maximumDPI,
    maximumSize:
      filters.maximumSize < maximumSize
        ? filters.maximumSize
        : defaults.maximumSize,
    precise: global.searchTypeSettings.fuzzySearch && filters.precise,
    disabledSources: filters.disabledSources.filter((id) =>
      enabled.includes(id)
    ),
  };
}

function restrict(selected: string[], allowed: string[]) {
  if (!selected.length) return allowed;
  if (!allowed.length) return selected;
  return selected.filter((value) => allowed.includes(value));
}

export const pageSize = 12;
export function browseRequest(
  term: string,
  filters: BrowseFilters,
  global: SearchSettings,
  location: Location | undefined,
  favorites: Set<string> | undefined,
  tags: Tag[] = []
): ExploreSearchRequest {
  const query = term ? processSearchQuery(term) : null;
  return {
    ...browseCriteria(filters, global, location, favorites, tags),
    query: query?.query ?? null,
    cardTypes: query ? [query.cardType] : [],
    collectorNumber: query?.collectorNumber,
    expansionCode: query?.expansionCode,
    pageStart: 0,
    pageSize,
    sortBy: filters.sort ?? defaults.sort,
  };
}

export function browseCriteria(
  filters: BrowseFilters,
  global: SearchSettings,
  location: Location | undefined,
  favorites: Set<string> | undefined,
  tags: Tag[] = []
) {
  const limits = global.filterSettings;
  const languages = restrict(filters.languages, limits.languages);
  const allowedTags =
    filters.includesTags.length && limits.includesTags.length
      ? [
          ...limits.includesTags,
          ...flattenTags(
            restrictTags(tags, limits.includesTags, limits.excludesTags)
          ).map((tag) => tag.name),
        ]
      : limits.includesTags;
  const includesTags = restrict(filters.includesTags, allowedTags);
  const contributor =
    location?.source === "remote" ? location.path[0] : undefined;
  const sources = getSourceRowsFromSourceSettings(global.sourceSettings).filter(
    ([pk, enabled]) =>
      enabled &&
      !filters.disabledSources.includes(pk) &&
      (!contributor || String(pk) === contributor)
  );
  const noMatches =
    (filters.languages.length > 0 && !languages.length) ||
    (filters.includesTags.length > 0 && !includesTags.length);
  return {
    cardIdentifiers: noMatches ? [] : favorites && Array.from(favorites),
    searchSettings: {
      searchTypeSettings: {
        fuzzySearch: global.searchTypeSettings.fuzzySearch && !filters.precise,
        filterCardbacks: true,
      },
      filterSettings: {
        ...withinLimits(filters, limits),
        languages,
        includesTags,
        excludesTags: Array.from(
          new Set([...limits.excludesTags, ...filters.excludesTags])
        ),
      },
      sourceSettings: { sources },
    },
  };
}

export const initialOffsets = { local: 0, drive: 0, remote: 0 };
export type Offsets = typeof initialOffsets;

function sortValue(page: ImagePage, card: CardDocument, sort: SortBy) {
  switch (sort) {
    case SortBy.NameAscending:
    case SortBy.NameDescending:
      return card.searchq;
    case SortBy.DateCreatedAscending:
    case SortBy.DateCreatedDescending:
      return (
        page.timestamps?.get(card.identifier)?.created ??
        parseDjangoDate(card.dateCreated).valueOf()
      );
    case SortBy.DateModifiedAscending:
    case SortBy.DateModifiedDescending:
      return (
        page.timestamps?.get(card.identifier)?.modified ??
        parseDjangoDate(card.dateModified).valueOf()
      );
    case SortBy.PopularityTodayDescending:
      return card.downloads?.today ?? 0;
    case SortBy.PopularityWeekDescending:
      return card.downloads?.thisWeek ?? 0;
    case SortBy.PopularityMonthDescending:
      return card.downloads?.thisMonth ?? 0;
    case SortBy.PopularityAllTimeDescending:
      return card.downloads?.total ?? 0;
  }
}

// Advance each source only by the number of its images displayed on this page.
export function mergePages(
  pages: Record<ImageSource, ImagePage>,
  offsets: Offsets,
  sort?: SortBy
) {
  const next = { ...offsets };
  const sources: ImageSource[] = ["local", "drive", "remote"];
  const cards: CardDocument[] = [];
  const descending = sort?.endsWith("Descending");
  while (cards.length < pageSize) {
    let first: ImageSource | undefined;
    let best: string | number | undefined;
    for (const source of sources) {
      const page = pages[source];
      const card = page.cards[next[source] - offsets[source]];
      if (!card) continue;
      if (!sort) {
        first = source;
        break;
      }
      const value = sortValue(page, card, sort);
      if (best === undefined || (descending ? value > best : value < best)) {
        best = value;
        first = source;
      }
    }
    if (!first) break;
    cards.push(pages[first].cards[next[first] - offsets[first]]);
    next[first]++;
  }
  const count = sources.reduce(
    (total, source) => total + pages[source].count,
    0
  );
  return { cards, count, next };
}
