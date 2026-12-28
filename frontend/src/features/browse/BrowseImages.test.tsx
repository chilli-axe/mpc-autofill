import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
import { setupStore } from "@/store/store";

import { BrowseImages } from "./BrowseImages";

function renderBrowser() {
  const store = setupStore({
    backend: localBackend,
    searchSettings: defaultSettings,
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
  fireEvent.click(screen.getByRole("button", { name: "All cards" }));
  const add = await screen.findByRole("button", {
    name: "Add Alternate frame from Source 1",
  });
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
  await screen.findByText("1–12 of 13 images");
  expect(requests.at(-1)).toMatchObject({
    query: "Island",
    pageStart: 0,
    pageSize: 12,
    searchSettings: { sourceSettings: { sources: [[0, true]] } },
  });
  fireEvent.click(button("Next images"));
  await screen.findByText("13–13 of 13 images");
  expect(requests.at(-1)?.pageStart).toBe(12);
  fireEvent.click(button("Filters"));
  fireEvent.change(screen.getAllByRole("slider")[0], {
    target: { value: 400 },
  });
  fireEvent.click(button("Apply filters"));
  await screen.findByText("1–12 of 13 images");
  expect(requests.at(-1)).toMatchObject({
    pageStart: 0,
    query: "Island",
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
      count: 1,
      children: new Map([
        ["/Deck", { name: "Deck", count: 1, children: new Map() }],
      ]),
    },
    drive: { count: 0, children: new Map() },
  });
  const search = jest
    .spyOn(clientSearchService, "browseImages")
    .mockResolvedValue({ cards: [], count: 0 });
  renderBrowser();
  fireEvent.click(
    await screen.findByRole("button", {
      name: "On this device",
      expanded: false,
    })
  );
  fireEvent.click(screen.getByRole("button", { name: "Deck" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search Deck" }), {
    target: { value: "Mountain" },
  });
  await screen.findByText("No matches in Deck.", { exact: false });
  expect(search).toHaveBeenLastCalledWith(
    "local",
    expect.objectContaining({ query: "Mountain" }),
    "/Deck"
  );
  expect(remote).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Search all sources" }));
  await waitFor(() => expect(remote).toHaveBeenCalledTimes(1));
});
