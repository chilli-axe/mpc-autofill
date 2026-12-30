import { expect, Page } from "@playwright/test";
import { http, HttpResponse } from "msw";

import { computeSearchQueryHashKey } from "@/common/processing";
import { CardType, ExploreSearchRequest } from "@/common/schema_types";
import {
  cardDocument1,
  cardDocument2,
  localBackendURL,
  sourceDocument1,
  sourceDocument2,
} from "@/common/test-constants";
import {
  cardDocumentsThreeResults,
  defaultHandlers,
  sourceDocumentsTwoResults,
} from "@/mocks/handlers";

import { test } from "../playwright.setup";
import { loadPageWithDefaultBackend } from "./test-utils";

async function openBrowser(page: Page) {
  await loadPageWithDefaultBackend(page);
  await page.getByRole("button", { name: /Browse images/ }).click();
  return page.getByRole("region", { name: "Browse Images" });
}

const contributions = http.get(`${localBackendURL}/2/contributions/`, () =>
  HttpResponse.json({
    sources: [sourceDocument1, sourceDocument2].map((s) => ({
      ...s,
      qtyCards: "1,000",
      qtyCardbacks: "1",
      qtyTokens: "2",
    })),
  })
);

test("tag folders show inherited matches and keep searches scoped to the selected tag", async ({
  page,
  network,
}) => {
  const requests: ExploreSearchRequest[] = [];
  const images = [
    { ...cardDocument1, name: "Island", tags: ["Finish"] },
    { ...cardDocument2, name: "Foil Island", tags: ["Finish", "Foil"] },
    { ...cardDocument1, identifier: "plain", name: "Plain Island", tags: [] },
  ];
  network.use(
    sourceDocumentsTwoResults,
    contributions,
    http.get(`${localBackendURL}/2/tags/`, () =>
      HttpResponse.json({
        tags: [
          { name: "Borderless", parent: null, children: [] },
          {
            name: "Finish",
            parent: null,
            children: [{ name: "Foil", parent: "Finish", children: [] }],
          },
        ],
      })
    ),
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      const body = (await request.json()) as ExploreSearchRequest;
      requests.push(body);
      const { includesTags } = body.searchSettings.filterSettings;
      const cards = images.filter(
        (image) =>
          !includesTags.length ||
          includesTags.some((tag) => image.tags.includes(tag))
      );
      return HttpResponse.json({ cards, count: cards.length });
    }),
    ...defaultHandlers
  );
  const panel = await openBrowser(page);
  const button = (name: string) =>
    panel.getByRole("button", { name, exact: true });
  const included = () =>
    requests.at(-1)?.searchSettings.filterSettings.includesTags;
  await expect(panel.getByText("Plain Island")).toBeVisible();
  await button("Tags").click();
  await expect.poll(included).toEqual(["Borderless", "Finish"]);
  await expect(panel.getByText("Plain Island")).toHaveCount(0);
  await button("Finish").click();
  await expect.poll(included).toEqual(["Finish"]);
  await expect(panel.getByText("Island", { exact: true })).toBeVisible();
  await expect(panel.getByText("Foil Island")).toBeVisible();
  await button("Foil").click();
  await expect(panel.getByText("Island", { exact: true })).toHaveCount(0);
  await panel.getByRole("searchbox", { name: "Search Foil" }).fill("Island");
  await expect
    .poll(() => requests.at(-1))
    .toMatchObject({
      query: "island",
      searchSettings: { filterSettings: { includesTags: ["Foil"] } },
    });
  await expect(button("Foil")).toHaveAttribute("aria-current", "true");
  await expect(button("Sources")).toHaveAttribute(
    "title",
    "Tags / Finish / Foil"
  );
  await button("All cards").click();
  await expect.poll(included).toEqual([]);
  await expect(panel.getByText("Plain Island")).toBeVisible();
});

test("browsing a contributor keeps searches scoped, pages results and adds independent versions", async ({
  page,
  network,
}) => {
  const requests: ExploreSearchRequest[] = [];
  const imageSearch = Promise.withResolvers<void>();
  network.use(
    sourceDocumentsTwoResults,
    contributions,
    cardDocumentsThreeResults,
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      const body = (await request.json()) as ExploreSearchRequest;
      requests.push(body);
      if (body.query === "image") await imageSearch.promise;
      return HttpResponse.json({
        count: 13,
        cards: body.pageStart
          ? [{ ...cardDocument2, searchq: "card two" }]
          : Array.from({ length: 12 }, (_, i) => ({
              ...cardDocument1,
              identifier: "image" + i,
              name: "Image " + i,
            })),
      });
    }),
    http.post(`${localBackendURL}/3/editorSearch/`, () =>
      HttpResponse.json({
        results: {
          [computeSearchQueryHashKey({
            query: "card two",
            cardType: CardType.Card,
          })]: [cardDocument1.identifier, cardDocument2.identifier],
        },
      })
    ),
    ...defaultHandlers
  );
  const panel = await openBrowser(page);
  await expect(panel.getByText("2,006").first()).toBeVisible();
  const search = panel.getByRole("searchbox");
  await expect(search).toBeFocused();
  const allCards = panel.getByRole("button", {
    name: "All cards",
    exact: true,
  });
  await expect(allCards).toHaveAttribute("aria-current", "true");
  const pages = panel.getByRole("navigation", { name: "Image pages" });
  await expect(pages).toContainText("1–12 of 13 results");
  expect(requests[0]).toMatchObject({
    query: null,
    pageStart: 0,
    pageSize: 12,
  });
  await search.fill("t:Image");
  await expect
    .poll(() => requests.at(-1))
    .toMatchObject({
      query: "image",
      cardTypes: [CardType.Token],
    });
  const loading = panel.locator('[aria-busy="true"]');
  await expect(loading.getByRole("status")).toBeVisible();
  await expect(loading.locator("[inert]")).toHaveCSS("filter", "blur(8px)");
  await expect(loading.getByText("Image 0", { exact: true })).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Next images" })
  ).toBeDisabled();
  await expect(search).toBeFocused();
  imageSearch.resolve();
  await expect(loading).toHaveCount(0);
  await expect(allCards).toBeVisible();
  await search.clear();
  const sources = panel.getByRole("button", { name: /Sources/ });
  await sources.click();
  await expect(allCards).toBeHidden();
  await sources.click();
  await expect(allCards).toBeVisible();
  await panel.getByRole("button", { name: "Community", exact: true }).click();
  await panel.getByRole("button", { name: "Source 1", exact: true }).click();
  await expect(sources).toHaveAttribute("aria-expanded", "true");
  await sources.click();
  await expect(allCards).toBeHidden();
  await panel.getByRole("searchbox", { name: "Search Source 1" }).fill("card");
  await expect(pages).toContainText("1–12 of 13 results");
  expect(requests.at(-1)).toMatchObject({
    pageSize: 12,
    pageStart: 0,
    query: "card",
    searchSettings: {
      sourceSettings: { sources: [[sourceDocument1.pk, true]] },
    },
  });
  await panel.getByRole("button", { name: "Next images" }).click();
  const add = panel.getByRole("button", { name: "Add Card 2 from Source 1" });
  await expect(add).toBeVisible();
  expect(requests.at(-1)?.pageStart).toBe(12);
  await add.click();
  await expect(page.getByTestId("front-slot0")).toContainText("2 / 2");
  await expect(page.getByText("Added to Project")).toHaveCount(0);
  await add.click();
  await expect(page.getByTestId("front-slot1")).toContainText("2 / 2");
  await page.getByTestId("front-slot0").getByText("❯").click();
  await expect(page.getByTestId("front-slot0")).toContainText("1 / 2");
  await expect(page.getByTestId("front-slot1")).toContainText("2 / 2");
  await panel.getByRole("button", { name: "Previous images" }).click();
  await expect(pages).toContainText("1–12 of 13 results");
  await panel.getByRole("button", { name: "Back to project tools" }).click();
  await expect(page.getByText("Your project contains")).toContainText(
    "2 cards"
  );
  await page.getByRole("button", { name: /Browse images/ }).click();
  await expect(
    panel.getByRole("searchbox", { name: "Search Source 1" })
  ).toBeFocused();
  await expect(
    panel.getByRole("button", { name: "Sources, Source 1" })
  ).toHaveAttribute("aria-expanded", "false");
});

async function mockFolderPicker(page: Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const deck = await root.getDirectoryHandle("Deck", { create: true });
    const lands = await deck.getDirectoryHandle("Lands", { create: true });
    const png = await (await fetch("/blank.png")).blob();
    for (const [dir, name] of [
      [deck, "Island Mage"],
      [lands, "Island"],
    ] as const) {
      const handle = await dir.getFileHandle(name + ".png", { create: true });
      const writer = await handle.createWritable();
      await writer.write(png);
      await writer.close();
    }
    Object.assign(window, { showDirectoryPicker: async () => deck });
  });
}

test("opening a local folder from the sidebar starts a fresh device search", async ({
  page,
  network,
}) => {
  network.use(
    sourceDocumentsTwoResults,
    contributions,
    http.post(`${localBackendURL}/2/exploreSearch/`, () =>
      HttpResponse.json({ count: 0, cards: [] })
    ),
    ...defaultHandlers
  );
  const panel = await openBrowser(page);
  await panel.getByRole("searchbox").fill("Mountain");
  await panel.getByRole("button", { name: "Back to project tools" }).click();
  const open = page.getByRole("button", { name: /Open a local folder/ });
  await expect(open).toContainText("Images on this device");
  await mockFolderPicker(page);
  await open.click();
  const device = panel.getByRole("button", {
    name: "On this device",
    exact: true,
  });
  await expect(device).toHaveAttribute("aria-current", "true");
  await expect(
    panel.getByRole("button", { name: "Deck", exact: true })
  ).toBeVisible();
  const search = panel.getByRole("searchbox", {
    name: "Search On this device",
  });
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(panel.getByRole("button", { name: /Add Island/ })).toHaveCount(
    2
  );
  await panel.getByRole("button", { name: "Back to project tools" }).click();
  await expect(open).toBeFocused();
});

test("cancelling the folder picker stays in project tools", async ({
  page,
  network,
}) => {
  network.use(sourceDocumentsTwoResults, ...defaultHandlers);
  await loadPageWithDefaultBackend(page);
  await page.evaluate(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => {
        throw new DOMException("Cancelled", "AbortError");
      },
    });
  });
  const open = page.getByRole("button", { name: /Open a local folder/ });
  await open.click();
  await expect(open).toBeEnabled();
  await expect(
    page.getByRole("region", { name: "Browse Images" })
  ).toBeHidden();
});

test("connecting a device indexes real files and restricts results to nested folders", async ({
  page,
  network,
}) => {
  network.use(
    sourceDocumentsTwoResults,
    contributions,
    http.post(`${localBackendURL}/2/exploreSearch/`, () =>
      HttpResponse.json({ count: 0, cards: [] })
    ),
    ...defaultHandlers
  );
  const panel = await openBrowser(page);
  await mockFolderPicker(page);
  const device = panel.getByRole("button", {
    name: "On this device",
    exact: true,
  });
  await device.click();
  await expect(panel.getByRole("searchbox")).toBeHidden();
  await expect(panel.getByRole("button", { name: "Filters" })).toBeHidden();
  await panel.getByRole("button", { name: "Connect On this device" }).click();
  await panel.getByRole("button", { name: /Choose Folder/ }).click();
  await expect(panel.getByText(/2 images indexed/)).toBeVisible();
  await panel.getByRole("button", { name: "Back to Browse Images" }).click();
  await expect(panel.getByRole("button", { name: /Add Island/ })).toHaveCount(
    2
  );
  await expect(device).toBeVisible();
  const manage = panel.getByRole("button", {
    name: "Manage On this device (connected)",
  });
  await expect(manage).toBeVisible();
  const deck = panel.getByRole("button", { name: "Deck", exact: true });
  const community = panel.getByRole("button", {
    name: "Community",
    exact: true,
  });
  await community.click();
  await device.click();
  await deck.click();
  await community.click();
  await expect(community).toHaveAttribute("aria-expanded", "false");
  await expect(deck).toHaveAttribute("aria-expanded", "true");
  await expect(deck).toHaveAttribute("aria-current", "true");
  await deck.click();
  await expect(deck).toHaveAttribute("aria-expanded", "false");
  await expect(device).toHaveAttribute("aria-expanded", "true");
  await deck.click();
  await panel.getByRole("button", { name: "Lands", exact: true }).click();
  await panel.getByRole("searchbox", { name: "Search Lands" }).fill("Island");
  await expect(panel.getByRole("button", { name: /Add Island/ })).toHaveCount(
    1
  );
  const add = panel.getByRole("button", { name: "Add Island from Lands" });
  await add.click();
  await expect(page.getByTestId("front-slot0")).toContainText("Island");
  await expect(page.getByTestId("front-slot0")).toContainText("Lands [");
  await expect(panel.getByRole("button", { name: "Sources" })).toHaveAttribute(
    "aria-expanded",
    "true"
  );
  await manage.click();
  await panel.getByRole("button", { name: "Disconnect" }).click();
  await expect(
    panel.getByRole("button", { name: /Choose Folder/ })
  ).toBeEnabled();
  await panel.getByRole("button", { name: "Back to Browse Images" }).click();
  await expect(
    panel.getByRole("button", { name: "Connect On this device" })
  ).toBeVisible();
  await expect(panel.getByRole("searchbox")).toBeHidden();
  await panel.getByRole("button", { name: "All cards", exact: true }).click();
  await expect(panel.getByRole("searchbox")).toHaveValue("Island");
});
