import { SortBy } from "@/common/schema_types";
import { cardDocument1, defaultSettings } from "@/common/test-constants";
import { ClientSearchService } from "@/features/clientSearch/clientSearchService.worker";
import { folderMimeType } from "@/features/googleDrive/GoogleDriveService";

import {
  browseRefinements,
  browseRequest,
  defaults,
  initialOffsets,
  mergePages,
  pageSize,
} from "./browseSearch";

jest.mock("image-dimensions", () => ({}));
jest.mock("comlink", () => ({ expose: jest.fn() }));
afterEach(() => jest.restoreAllMocks());

test("browsing Drive narrows the index by ancestor, language, favorites and query before paging", async () => {
  const root = { id: "root", name: "Deck", mimeType: folderMimeType };
  const child = { ...root, id: "lands", name: "Lands" };
  const image = {
    mimeType: "image/png",
    name: "Island.png",
    id: "first",
    size: "12345",
    modifiedTime: "2023-01-01",
    imageMediaMetadata: { height: 2220 },
  };
  jest
    .spyOn(global, "fetch")
    .mockResolvedValueOnce(Response.json(root))
    .mockResolvedValueOnce(Response.json({ files: [child, image] }))
    .mockResolvedValueOnce(
      Response.json({
        files: [
          { ...image, id: "second", name: "Island Dawn.png" },
          { ...image, id: "third", name: "{FR} Island.png" },
          { ...image, id: "fourth", name: "Forest.png" },
        ],
      })
    );
  const service = new ClientSearchService();
  const resources = await service.resolveGoogleDriveResources([{ id: "root" }]);
  await service.indexGoogleDrive([], resources);
  expect(service.getImageFolders().drive.connected).toBe(true);
  const deck = service.getImageFolders().drive.children.get("root");
  expect(deck?.count).toBe(4);
  expect(deck?.children.get("lands")?.count).toBe(3);

  const request = browseRequest(
    "Island",
    defaults,
    defaultSettings,
    undefined,
    undefined
  );
  expect(service.browseImages("local", request).count).toBe(0);
  expect(service.browseImages("drive", request, "root").count).toBe(3);
  expect(service.browseImages("drive", request, "lands").count).toBe(2);
  const result = service.browseImages(
    "drive",
    { ...request, pageSize: 1, pageStart: 1 },
    "lands"
  );
  expect(result.count).toBe(2);
  expect(result.cards).toHaveLength(1);
  const mixed = mergePages(
    {
      local: { cards: [], count: 0 },
      drive: {
        ...result,
        cards: [{ ...result.cards[0], dateModified: "1. Januar 2023" }],
      },
      remote: { cards: [cardDocument1], count: 1 },
    },
    initialOffsets,
    SortBy.DateModifiedDescending
  );
  expect(mixed.cards.map((card) => card.identifier)).toEqual([
    result.cards[0].identifier,
    cardDocument1.identifier,
  ]);
  expect(
    service
      .browseImages(
        "drive",
        { ...request, cardIdentifiers: ["second"] },
        "lands"
      )
      .cards.map((c) => c.identifier)
  ).toEqual(["second"]);
  const french = browseRequest(
    "",
    { ...defaults, languages: ["fr"] },
    defaultSettings,
    undefined,
    undefined
  );
  expect(
    service.browseImages("drive", french, "root").cards.map((c) => c.identifier)
  ).toEqual(["third"]);
  await service.clearGoogleDriveIndex();
  expect(service.getImageFolders().drive).toMatchObject({
    connected: false,
    count: 0,
  });
});

test("mixed pages advance each source independently without dropping any images", () => {
  const stream = (offset: number) =>
    Array.from({ length: 15 }, (_, i) => ({
      ...cardDocument1,
      searchq: String(3 * i + offset).padStart(2, "0"),
    }));
  const local = stream(0),
    drive = stream(1),
    remote = stream(2);
  const slice = (cards: typeof local, offset: number) => ({
    cards: cards.slice(offset, offset + pageSize),
    count: cards.length,
  });
  let offsets = initialOffsets;
  const seen: string[] = [];
  for (let page = 0; page < 4; page++) {
    const result = mergePages(
      {
        local: slice(local, offsets.local),
        drive: slice(drive, offsets.drive),
        remote: slice(remote, offsets.remote),
      },
      offsets,
      SortBy.NameAscending
    );
    offsets = result.next;
    expect(result.count).toBe(45);
    seen.push(...result.cards.map((c) => c.searchq));
  }
  expect(seen.map(Number)).toEqual(Array.from({ length: 45 }, (_, i) => i));
});

test("browse filters narrow global limits and never enable disabled sources", () => {
  const global = {
    ...defaultSettings,
    filterSettings: { ...defaultSettings.filterSettings, minimumDPI: 400 },
    sourceSettings: {
      sources: [
        [1, true],
        [2, false],
        [3, true],
      ],
    },
  };
  const request = browseRequest(
    "Island",
    {
      ...defaults,
      disabledSources: [1],
      excludesTags: ["Borderless"],
      minimumDPI: 250,
    },
    global,
    undefined,
    new Set(["favorite"])
  );
  expect(request).toMatchObject({
    cardIdentifiers: ["favorite"],
    searchSettings: {
      filterSettings: { minimumDPI: 400, excludesTags: ["NSFW", "Borderless"] },
      sourceSettings: { sources: [[3, true]] },
    },
  });
});

test("a tighter global range supersedes stale browse filters", () => {
  const global = {
    ...defaultSettings,
    filterSettings: {
      ...defaultSettings.filterSettings,
      minimumDPI: 800,
      maximumDPI: 1000,
      maximumSize: 10,
    },
  };
  const filters = browseRefinements(
    {
      ...defaults,
      minimumDPI: 400,
      maximumDPI: 600,
      maximumSize: 20,
      precise: true,
    },
    global
  );
  expect(filters).toEqual(defaults);
  expect(
    browseRequest("", filters, global, undefined, undefined).searchSettings
      .filterSettings
  ).toEqual(global.filterSettings);
});

test("a globally included tag can be refined to its children and disjoint filters never match everything", () => {
  const tags = [
    {
      name: "Finish",
      parent: null,
      children: [
        { name: "Foil", parent: "Finish", children: [] },
        { name: "Matte", parent: "Finish", children: [] },
      ],
    },
    { name: "Borderless", parent: null, children: [] },
  ];
  const global = {
    ...defaultSettings,
    searchTypeSettings: { fuzzySearch: true, filterCardbacks: false },
    filterSettings: {
      ...defaultSettings.filterSettings,
      languages: ["EN", "FR"],
      includesTags: ["Finish"],
      excludesTags: ["Matte"],
    },
  };
  const request = (includesTags: string[], languages: string[]) =>
    browseRequest(
      "Island",
      { ...defaults, includesTags, languages, precise: true },
      global,
      undefined,
      undefined,
      tags
    );
  expect(
    request(["Foil", "Matte", "Borderless"], ["FR", "DE"]).searchSettings
  ).toMatchObject({
    filterSettings: {
      includesTags: ["Foil"],
      languages: ["FR"],
      excludesTags: ["Matte"],
    },
    searchTypeSettings: { fuzzySearch: false },
  });
  expect(request(["Borderless"], []).cardIdentifiers).toEqual([]);
  expect(request([], ["DE"]).cardIdentifiers).toEqual([]);
});
