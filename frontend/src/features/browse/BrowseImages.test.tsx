import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Provider } from "react-redux";

import { ExploreSearchRequest } from "@/common/schema_types";
import {
  cardDocument1,
  cardDocument4,
  defaultSettings,
  localBackend,
  localBackendURL,
  sourceDocuments,
} from "@/common/test-constants";
import { ClientSearchContextProvider } from "@/features/clientSearch/clientSearchContext";
import { clientSearchService } from "@/features/clientSearch/clientSearchService";
import {
  cardDocumentsSixResults,
  defaultHandlers,
  dfcPairsMatchingCards1And4,
  searchResultsForDFCMatchedCards1And4,
} from "@/mocks/handlers";
import { server } from "@/mocks/server";
import { setAllFavoriteRenders } from "@/store/slices/favoritesSlice";
import { setupStore } from "@/store/store";

import { BrowseImages } from "./BrowseImages";

function renderBrowser(searchSettings = defaultSettings) {
  const store = setupStore({
    backend: localBackend,
    searchSettings,
    sourceDocuments: { status: "succeeded", error: null, sourceDocuments },
  });
  render(
    <Provider store={store}>
      <ClientSearchContextProvider
        value={{
          clientSearchService,
          forceUpdate: jest.fn(),
          forceUpdateValue: 0,
        }}
      >
        <BrowseImages onBack={jest.fn()} />
      </ClientSearchContextProvider>
    </Provider>
  );
  return store;
}

test("Browse Images adds the chosen version and resolves its back without a toast", async () => {
  const card = {
    ...cardDocument1,
    name: "Alternate frame",
    smallThumbnailUrl: "/thumbnail.png",
    searchq: "my search query",
  };
  server.use(
    http.get(`${localBackendURL}/2/contributions/`, () =>
      HttpResponse.json({ sources: [] })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, () =>
      HttpResponse.json({ count: 1, cards: [card] })
    ),
    cardDocumentsSixResults,
    dfcPairsMatchingCards1And4,
    searchResultsForDFCMatchedCards1And4,
    ...defaultHandlers
  );
  jest.spyOn(clientSearchService, "editorSearch").mockResolvedValue({});
  jest.spyOn(clientSearchService, "getCardDocuments").mockResolvedValue({});
  jest.spyOn(clientSearchService, "searchCardbacks").mockResolvedValue([]);
  const store = renderBrowser();
  expect(screen.getByRole("button", { name: "All cards" })).toHaveAttribute(
    "aria-current",
    "true"
  );
  expect(screen.getByRole("searchbox")).toHaveFocus();
  const add = await screen.findByRole("button", {
    name: "Add Alternate frame from Source 1",
  });
  expect(screen.getByRole("status")).toHaveTextContent("Loading...");
  await act(async () => {
    fireEvent.load(screen.getByAltText(card.name));
  });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.click(add);
  await waitFor(() =>
    expect(store.getState().project.members[0]).toMatchObject({
      front: { query: { query: card.searchq }, selectedImage: card.identifier },
      back: {
        query: { query: cardDocument4.searchq },
        selectedImage: cardDocument4.identifier,
      },
    })
  );
  expect(store.getState().toasts.notifications).toEqual({});
});

test("Browse Images sends only the final printing query after typing", async () => {
  const requests: ExploreSearchRequest[] = [];
  server.use(
    http.get(`${localBackendURL}/2/contributions/`, () =>
      HttpResponse.json({ sources: [] })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      requests.push((await request.json()) as ExploreSearchRequest);
      return HttpResponse.json({ count: 0, cards: [] });
    }),
    ...defaultHandlers
  );
  renderBrowser();
  await screen.findByText("No images available.");
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "Brainstorm (ice)" } });
  fireEvent.change(input, { target: { value: "Brainstorm (ice) 61" } });
  await screen.findByText(/No matches in/);
  expect(requests).toMatchObject([
    { query: null, cardTypes: [] },
    {
      query: "brainstorm",
      cardTypes: ["CARD"],
      expansionCode: "ICE",
      collectorNumber: "61",
    },
  ]);
});

test("Favorites searches saved versions across sources and keeps local IDs off the server", async () => {
  const requests: ExploreSearchRequest[] = [];
  server.use(
    http.get(`${localBackendURL}/2/contributions/`, () =>
      HttpResponse.json({ sources: [] })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      requests.push((await request.json()) as ExploreSearchRequest);
      return HttpResponse.json({ count: 1, cards: [cardDocument1] });
    }),
    ...defaultHandlers
  );
  const search = jest
    .spyOn(clientSearchService, "browseImages")
    .mockResolvedValue({ count: 0, cards: [] });
  const store = renderBrowser();
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  await screen.findByRole("button", {
    name: `Add ${cardDocument1.name} from Source 1`,
  });
  click("Favorites");
  expect(screen.getByText("No favorites yet.")).toBeInTheDocument();
  expect(requests).toHaveLength(1);
  const ids = [cardDocument1.identifier, "./Island.png"];
  act(() => {
    store.dispatch(setAllFavoriteRenders({ island: ids }));
  });
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search Favorites" }),
    { target: { value: "Island" } }
  );
  await waitFor(() =>
    expect(requests.at(-1)).toMatchObject({
      query: "island",
      cardIdentifiers: [cardDocument1.identifier],
    })
  );
  expect(search).toHaveBeenCalledWith(
    "local",
    expect.objectContaining({ query: "island", cardIdentifiers: ids }),
    undefined
  );
  expect(screen.getByRole("button", { name: "Sources" })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  expect(screen.getByRole("button", { name: "Favorites" })).toHaveTextContent(
    "2"
  );
  click("All cards");
  expect(screen.getByRole("button", { name: "All cards" })).toHaveAttribute(
    "aria-current",
    "true"
  );
  await waitFor(() => expect(requests.at(-1)?.cardIdentifiers).toBeUndefined());
  expect(
    screen.getByRole("searchbox", { name: "Search all sources" })
  ).toHaveValue("Island");
});

test("tag folders respect global limits and search across all image sources", async () => {
  const requests: ExploreSearchRequest[] = [];
  server.use(
    http.get(`${localBackendURL}/2/contributions/`, () =>
      HttpResponse.json({ sources: [] })
    ),
    http.get(`${localBackendURL}/2/tags/`, () =>
      HttpResponse.json({
        tags: [
          { name: "Borderless", parent: null, children: [] },
          {
            name: "Finish",
            parent: null,
            children: [
              { name: "Foil", parent: "Finish", children: [] },
              { name: "Matte", parent: "Finish", children: [] },
            ],
          },
        ],
      })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      requests.push((await request.json()) as ExploreSearchRequest);
      return HttpResponse.json({ count: 0, cards: [] });
    }),
    ...defaultHandlers
  );
  const search = jest
    .spyOn(clientSearchService, "browseImages")
    .mockResolvedValue({ count: 0, cards: [] });
  renderBrowser({
    ...defaultSettings,
    filterSettings: {
      ...defaultSettings.filterSettings,
      includesTags: ["Finish"],
      excludesTags: ["Matte"],
    },
  });
  const tags = await screen.findByRole("button", { name: "Tags" });
  expect(search).toHaveBeenCalledTimes(2);
  fireEvent.click(tags);
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  expect(screen.queryByText("Borderless")).not.toBeInTheDocument();
  expect(screen.queryByText("Matte")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Foil" }));
  await waitFor(() =>
    expect(requests.at(-1)?.searchSettings.filterSettings).toMatchObject({
      includesTags: ["Foil"],
      excludesTags: ["Matte"],
    })
  );
  expect(search).toHaveBeenCalledWith("local", requests.at(-1), undefined);
  expect(search).toHaveBeenCalledWith("drive", requests.at(-1), undefined);
});

test("filters and paged searches remain scoped to the contributor and leave global filters unchanged", async () => {
  const requests: ExploreSearchRequest[] = [];
  server.use(
    http.get(`${localBackendURL}/2/contributions/`, () =>
      HttpResponse.json({ sources: [] })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      const body = (await request.json()) as ExploreSearchRequest;
      requests.push(body);
      const cards = Array.from(
        { length: body.pageStart ? 1 : 12 },
        (_, index) => ({
          ...cardDocument1,
          identifier: String(body.pageStart + index),
        })
      );
      return HttpResponse.json({ count: 13, cards });
    }),
    ...defaultHandlers
  );
  const store = renderBrowser();
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Community"));
  fireEvent.click(button("Source 1"));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search Source 1" }), {
    target: { value: "Island" },
  });
  const pages = () => screen.getByRole("navigation", { name: "Image pages" });
  await waitFor(() => expect(pages()).toHaveTextContent("1–12 of 13 results"));
  expect(requests.at(-1)).toMatchObject({
    query: "island",
    pageStart: 0,
    pageSize: 12,
    searchSettings: { sourceSettings: { sources: [[0, true]] } },
  });
  fireEvent.click(button("Next images"));
  await waitFor(() => expect(pages()).toHaveTextContent("13–13 of 13 results"));
  expect(requests.at(-1)?.pageStart).toBe(12);
  fireEvent.click(button("Filters"));
  fireEvent.change(screen.getAllByRole("slider")[0], {
    target: { value: 400 },
  });
  fireEvent.click(button("Apply filters"));
  expect(button("Sources")).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(pages()).toHaveTextContent("1–12 of 13 results"));
  expect(requests.at(-1)).toMatchObject({
    pageStart: 0,
    query: "island",
    searchSettings: { filterSettings: { minimumDPI: 400 } },
  });
  expect(store.getState().searchSettings).toEqual(defaultSettings);
  fireEvent.click(button("Remove 400+ DPI"));
  await waitFor(() =>
    expect(requests.at(-1)?.searchSettings.filterSettings.minimumDPI).toBe(0)
  );
});

test("typing inside a local folder never sends that search to the server", async () => {
  const remote = jest.fn();
  server.use(
    http.get(`${localBackendURL}/2/contributions/`, () =>
      HttpResponse.json({ sources: [] })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, () => {
      remote();
      return HttpResponse.json({ count: 0, cards: [] });
    }),
    ...defaultHandlers
  );
  jest.spyOn(clientSearchService, "getImageFolders").mockResolvedValue({
    local: {
      connected: true,
      count: 1,
      children: new Map([
        ["/Deck", { name: "Deck", count: 1, children: new Map() }],
      ]),
    },
    drive: { connected: false, count: 0, children: new Map() },
  });
  const searchFinished = Promise.withResolvers<void>();
  const search = jest
    .spyOn(clientSearchService, "browseImages")
    .mockImplementation(async (source, request) => {
      if (request.query) await searchFinished.promise;
      const cards = source === "local" && !request.query ? [cardDocument1] : [];
      return { cards, count: cards.length };
    });
  renderBrowser();
  await waitFor(() => expect(remote).toHaveBeenCalledTimes(1));
  remote.mockClear();
  fireEvent.click(
    await screen.findByRole("button", {
      name: "On this device",
      expanded: false,
    })
  );
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  const input = screen.getByRole("searchbox", { name: "Search Deck" });
  expect(input).toHaveFocus();
  const image = await screen.findByRole("button", {
    name: `Add ${cardDocument1.name} from Source 1`,
  });
  const sources = screen.getByRole("button", {
    name: "Sources",
    expanded: true,
  });
  fireEvent.change(input, {
    target: { value: "Mountain" },
  });
  expect(image.closest("[inert]")).toHaveStyle({ filter: "blur(8px)" });
  const searchStatus = screen
    .getAllByRole("status")
    .find((status) => !status.closest("[inert]"));
  expect(searchStatus).toHaveTextContent("Loading...");
  await waitFor(() =>
    expect(search).toHaveBeenLastCalledWith(
      "local",
      expect.objectContaining({ query: "mountain" }),
      "/Deck"
    )
  );
  expect(image.closest('[aria-busy="true"]')).toBeInTheDocument();
  searchFinished.resolve();
  await screen.findByText("No matches in Deck.", { exact: false });
  expect(image).not.toBeInTheDocument();
  expect(sources).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "Deck" })).toHaveAttribute(
    "aria-current",
    "true"
  );
  expect(remote).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Search all sources" }));
  expect(sources).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(remote).toHaveBeenCalledTimes(1));
});

test("browse controls and both search paths stay inside Global Filters after reset", async () => {
  const global = {
    ...defaultSettings,
    filterSettings: {
      minimumDPI: 800,
      maximumDPI: 1200,
      maximumSize: 15,
      languages: ["EN"],
      includesTags: ["Finish"],
      excludesTags: ["NSFW"],
    },
    sourceSettings: {
      sources: [
        [0, true],
        [1, false],
        [2, true],
      ],
    },
  };
  const requests: ExploreSearchRequest[] = [];
  server.use(
    http.get(`${localBackendURL}/2/contributions/`, () =>
      HttpResponse.json({ sources: [] })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      requests.push((await request.json()) as ExploreSearchRequest);
      return HttpResponse.json({ count: 0, cards: [] });
    }),
    ...defaultHandlers
  );
  const search = jest
    .spyOn(clientSearchService, "browseImages")
    .mockResolvedValue({ cards: [], count: 0 });
  const store = renderBrowser(global);
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  await waitFor(() => expect(requests).toHaveLength(1));
  click("Filters");
  const [min, max, size] = screen.getAllByRole("slider");
  for (const control of [min, max]) {
    expect(control).toHaveAttribute("min", "800");
    expect(control).toHaveAttribute("max", "1200");
  }
  expect(size).toHaveAttribute("max", "15");
  expect(screen.getByText("Source 1")).toBeInTheDocument();
  expect(screen.queryByText("Source 2")).toBeNull();
  fireEvent.change(min, { target: { value: "950" } });
  fireEvent.change(max, { target: { value: "900" } });
  expect(max).toHaveValue("950");
  fireEvent.change(max, { target: { value: "1100" } });
  fireEvent.change(size, { target: { value: "10" } });
  click("Apply filters");
  await waitFor(() =>
    expect(requests.at(-1)?.searchSettings.filterSettings).toEqual({
      ...global.filterSettings,
      minimumDPI: 950,
      maximumDPI: 1100,
      maximumSize: 10,
    })
  );
  click("Filters");
  click("Reset");
  expect(
    screen.getAllByRole("slider").map((el) => el.getAttribute("value"))
  ).toEqual(["800", "1200", "15"]);
  click("Apply filters");
  await screen.findByText("No images available.");
  expect(requests[0].searchSettings).toEqual({
    filterSettings: global.filterSettings,
    sourceSettings: {
      sources: [
        [0, true],
        [2, true],
      ],
    },
    searchTypeSettings: { fuzzySearch: false, filterCardbacks: true },
  });
  for (const source of ["local", "drive"]) {
    expect(search).toHaveBeenCalledWith(source, requests[0], undefined);
  }
  expect(store.getState().searchSettings).toEqual(global);
  expect(screen.queryByRole("button", { name: /Remove .*DPI/ })).toBeNull();
});
