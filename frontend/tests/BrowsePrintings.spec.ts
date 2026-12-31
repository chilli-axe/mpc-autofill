import { expect } from "@playwright/test";
import { http, HttpResponse } from "msw";

import { computeSearchQueryHashKey } from "@/common/processing";
import {
  CanonicalCardSearchRequest,
  CardType,
  SortBy,
} from "@/common/schema_types";
import {
  cardDocument1,
  cardDocument2,
  localBackendURL,
} from "@/common/test-constants";
import {
  cardDocumentsThreeResults,
  defaultHandlers,
  sourceDocumentsTwoResults,
} from "@/mocks/handlers";

import { test } from "../playwright.setup";
import { enableFuzzySearch, loadPageWithDefaultBackend } from "./test-utils";

const printingsLabel = "Browse MTG printings Powered by Scryfall";
const endpoint = `${localBackendURL}/2/canonicalCardSearch/`;
const island = {
  name: "Island",
  canonicalId: "36cd2364-d113-47d1-b2c4-b088d9eb88dd",
  printingCount: 7,
};
const allNames = {
  count: 2,
  names: [
    {
      name: "Brainstorm",
      canonicalId: "4b7cdbc3-8a32-4b91-a48b-2dae7c17ca9b",
      printingCount: 2,
    },
    island,
  ],
};
const printing = {
  identifier: "4c861c4c-0520-46d9-b281-63a1188417dc",
  expansionCode: "ice",
  collectorNumber: "61",
  expansionName: "Ice Age",
  smallThumbnailUrls: ["/blank.png"],
  cards: [cardDocument1, cardDocument2],
};

for (const gameIntegration of [
  null,
  { name: "Test Game", canonicalCardSource: "Test Catalog" },
]) {
  test(`printing action for a backend with ${
    gameIntegration?.name ?? "no game integration"
  }`, async ({ page, network }) => {
    network.use(
      http.get(`${localBackendURL}/2/info/`, () =>
        HttpResponse.json({
          info: {
            name: "Image server",
            description: null,
            email: null,
            reddit: null,
            discord: null,
            gameIntegration,
          },
        })
      ),
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);
    await expect(
      page.getByRole("link", { name: /Image server/ })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Browse images/ })
    ).toBeVisible();
    const action = page.getByRole("button", { name: /printings/i });
    if (gameIntegration) {
      await expect(action).toHaveAccessibleName(
        "Browse Test Game printings Powered by Test Catalog"
      );
    } else {
      await expect(action).toHaveCount(0);
    }
  });
}

test("printings page by name and set, then add preloaded versions as independent slots", async ({
  page,
  network,
}) => {
  const requests: CanonicalCardSearchRequest[] = [];
  const query = {
    query: cardDocument2.searchq,
    cardType: CardType.Card,
    expansionCode: "ICE",
    collectorNumber: "61",
  };
  network.use(
    sourceDocumentsTwoResults,
    cardDocumentsThreeResults,
    http.post(endpoint, async ({ request }) => {
      const body = (await request.json()) as CanonicalCardSearchRequest;
      requests.push(body);
      if (body.query === null) return HttpResponse.json(allNames);
      if (!body.canonicalId) {
        const names = body.pageStart
          ? [island]
          : Array.from({ length: 8 }, (_, i) => ({
              ...island,
              name: "Island " + i,
              canonicalId: String(i),
            }));
        return HttpResponse.json({ names, count: 9 });
      }
      const printings = body.pageStart
        ? [
            {
              ...printing,
              cards: [
                ...Array.from({ length: 4 }, (_, i) => ({
                  ...cardDocument1,
                  identifier: String(i),
                })),
                cardDocument2,
              ],
            },
          ]
        : Array.from({ length: 6 }, (_, i) => ({
            ...printing,
            identifier: String(i),
            collectorNumber: String(i + 1),
          }));
      return HttpResponse.json({ count: 7, printings });
    }),
    http.post(`${localBackendURL}/3/editorSearch/`, () =>
      HttpResponse.json({
        results: {
          [computeSearchQueryHashKey(query)]: [
            cardDocument1.identifier,
            cardDocument2.identifier,
          ],
        },
      })
    ),
    ...defaultHandlers
  );
  await loadPageWithDefaultBackend(page);
  const open = page.getByRole("button", {
    name: printingsLabel,
  });
  await open.click();
  const panel = page.getByRole("region", { name: "Browse Printings" });
  const search = panel.getByRole("searchbox");
  await expect(search).toBeFocused();
  const firstName = panel.getByRole("button", {
    name: "Brainstorm 2 printings",
  });
  await expect(firstName).toBeVisible();
  expect(requests).toMatchObject([{ query: null, pageStart: 0, pageSize: 8 }]);
  await search.fill("Isl");
  await search.fill("Island");
  await expect(panel.getByRole("status")).toBeVisible();
  await panel.getByRole("button", { name: "Next names" }).click();
  await panel
    .getByRole("button", { name: "Island 7 printings", exact: true })
    .click();
  await panel.getByRole("button", { name: "Next printings" }).click();
  const row = panel.getByRole("button", { name: /ICE #61 Ice Age 5 versions/ });
  await row.click();
  await panel
    .getByRole("button", { name: "Add Card 1, version 1 by Source 1" })
    .hover();
  await expect(row).toBeInViewport();
  await page.mouse.wheel(0, 300);
  await expect(row).not.toBeInViewport();
  await panel.getByRole("button", { name: "Next versions" }).click();
  const add = panel.getByRole("button", {
    name: "Add Card 2, version 5 by Source 1",
  });
  await add.click();
  await expect(page.getByTestId("front-slot0")).toContainText("2 / 2");
  await add.click();
  await expect(page.getByTestId("front-slot1")).toContainText("2 / 2");
  await page.getByTestId("front-slot0").getByText("❯").click();
  await expect(page.getByTestId("front-slot0")).toContainText("1 / 2");
  await expect(page.getByTestId("front-slot1")).toContainText("2 / 2");
  expect(requests).toMatchObject([
    { query: null, pageStart: 0, pageSize: 8 },
    { query: "island", pageStart: 0, pageSize: 8 },
    { query: "island", pageStart: 8, pageSize: 8 },
    { canonicalId: island.canonicalId, pageStart: 0, pageSize: 6 },
    { canonicalId: island.canonicalId, pageStart: 6, pageSize: 6 },
  ]);
  expect(requests[3]).not.toHaveProperty("query");
  await panel.getByRole("button", { name: "Back to matching names" }).click();
  await expect(
    panel.getByRole("button", { name: "Island 7 printings", exact: true })
  ).toBeVisible();
  await search.clear();
  await expect(firstName).toBeVisible();
  await panel.getByRole("button", { name: "Back to project tools" }).click();
  await expect(open).toBeFocused();
});

test("an empty query lists matching names as filters and search type change", async ({
  page,
  network,
}) => {
  const requests: CanonicalCardSearchRequest[] = [];
  network.use(
    sourceDocumentsTwoResults,
    http.post(endpoint, async ({ request }) => {
      const body = (await request.json()) as CanonicalCardSearchRequest;
      requests.push(body);
      if (body.canonicalId) {
        return HttpResponse.json({ count: 1, printings: [printing] });
      }
      if (body.searchSettings.filterSettings.minimumDPI === 400) {
        return HttpResponse.json({
          count: 1,
          names: [{ ...island, printingCount: 1 }],
        });
      }
      return HttpResponse.json(allNames);
    }),
    ...defaultHandlers
  );
  await loadPageWithDefaultBackend(page);
  await enableFuzzySearch(page);
  await page.getByRole("button", { name: printingsLabel }).click();
  const panel = page.getByRole("region", { name: "Browse Printings" });
  const firstName = panel.getByRole("button", {
    name: "Brainstorm 2 printings",
  });
  await expect(firstName).toBeVisible();
  await panel.getByRole("button", { name: "Filters" }).click();
  await panel.getByText("Search", { exact: true }).click();
  await panel.getByText("Fuzzy (Forgiving) Search").click();
  await panel.getByRole("button", { name: "Apply filters" }).click();
  await expect(firstName).toBeVisible();
  expect(
    requests.map(
      (request) => request.searchSettings.searchTypeSettings.fuzzySearch
    )
  ).toEqual([true, false]);

  await panel.getByRole("button", { name: "Filters" }).click();
  await panel.getByRole("slider").first().fill("400");
  await panel.getByRole("button", { name: "Apply filters" }).click();
  await expect(panel.getByText("Ice Age")).toBeVisible();
  expect(requests[2].query).toBeNull();
  expect(requests[3].canonicalId).toBe(island.canonicalId);
  for (const request of requests.slice(2)) {
    expect(request.searchSettings.filterSettings.minimumDPI).toBe(400);
    expect(request.sortBy).toBe(SortBy.DateCreatedDescending);
  }
  await panel.getByRole("button", { name: "Remove 400+ DPI" }).click();
  await expect(firstName).toBeVisible();
  await panel.getByRole("button", { name: "Remove Precise Search" }).click();
  await expect(firstName).toBeVisible();
});

test("either face opens the same printing with both thumbnails and versions", async ({
  page,
  network,
}) => {
  const front = "Huntmaster of the Fells";
  const back = "Ravager of the Fells";
  const name = `${front} // ${back}`;
  const canonicalId = "582328cd-660d-47a4-bb23-e91e80b9a907";
  const queries: string[] = [];
  network.use(
    sourceDocumentsTwoResults,
    http.post(endpoint, async ({ request }) => {
      const body = (await request.json()) as CanonicalCardSearchRequest;
      if (body.query === null) return HttpResponse.json(allNames);
      if (body.canonicalId === canonicalId) {
        return HttpResponse.json({
          count: 1,
          printings: [
            {
              identifier: "aae6fb12-b252-453b-bca7-1ea2a0d6c8dc",
              expansionCode: "dka",
              expansionName: "Dark Ascension",
              collectorNumber: "140",
              smallThumbnailUrls: ["/blank.png?front", "/blank.png?back"],
              cards: [
                { ...cardDocument1, name: front, searchq: front.toLowerCase() },
                { ...cardDocument2, name: back, searchq: back.toLowerCase() },
              ],
            },
          ],
        });
      }
      queries.push(body.query ?? "");
      return HttpResponse.json({
        count: 1,
        names: [{ name, canonicalId, printingCount: 1 }],
      });
    }),
    ...defaultHandlers
  );
  await loadPageWithDefaultBackend(page);
  await page.getByRole("button", { name: printingsLabel }).click();
  const panel = page.getByRole("region", { name: "Browse Printings" });
  const search = panel.getByRole("searchbox");
  const row = panel.getByRole("button", {
    name: /DKA #140 Dark Ascension 2 versions/,
  });
  for (const face of [front, back]) {
    if (face === back) await page.setViewportSize({ width: 390, height: 844 });
    await search.fill(face);
    await expect(panel.getByRole("heading", { name })).toBeVisible();
    const images = row.locator("img");
    await expect(images).toHaveCount(2);
    await expect(images.first()).toBeVisible();
    await expect(images.last()).toBeVisible();
    await expect(images.first()).toHaveAttribute("src", /blank\.png\?front$/);
    await expect(images.last()).toHaveAttribute("src", /blank\.png\?back$/);
    await row.click();
    await expect(
      panel.getByRole("button", { name: `Add ${front}, version 1 by Source 1` })
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: `Add ${back}, version 2 by Source 1` })
    ).toBeVisible();
    await search.clear();
    await expect(
      panel.getByRole("button", { name: "Brainstorm 2 printings" })
    ).toBeVisible();
  }
  expect(queries).toEqual([front.toLowerCase(), back.toLowerCase()]);
});

test("printing thumbnails show a spinner until each image loads or fails", async ({
  page,
  network,
}) => {
  const image = Promise.withResolvers<void>();
  await page.route("**/printing.png", async (route) => {
    await image.promise;
    await route.fulfill({ path: "public/blank.png" });
  });
  await page.route("**/missing.png", (route) => route.abort());
  network.use(
    sourceDocumentsTwoResults,
    http.post(endpoint, async ({ request }) => {
      const body = (await request.json()) as CanonicalCardSearchRequest;
      return HttpResponse.json(
        body.canonicalId
          ? {
              count: 2,
              printings: [
                {
                  ...printing,
                  smallThumbnailUrls: ["/printing.png", "/missing.png"],
                },
                {
                  ...printing,
                  identifier: "other",
                  collectorNumber: "62",
                  smallThumbnailUrls: [""],
                },
              ],
            }
          : { count: 1, names: [{ ...island, printingCount: 2 }] }
      );
    }),
    ...defaultHandlers
  );
  await loadPageWithDefaultBackend(page);
  await page.getByRole("button", { name: printingsLabel }).click();
  const panel = page.getByRole("region", { name: "Browse Printings" });
  const row = panel.getByRole("button", { name: /ICE #61/ });
  const thumbnail = row.locator("img").first();
  await expect(row.locator("img").last()).toHaveAttribute(
    "src",
    "/error_404.png"
  );
  const spinner = row.getByRole("status", { includeHidden: true });
  await expect(spinner).toBeVisible();
  await expect(thumbnail).toHaveCSS("opacity", "0");
  image.resolve();
  await expect(spinner).toHaveCount(0);
  await expect(thumbnail).toHaveCSS("transition-property", "opacity");
  await expect(thumbnail).toHaveCSS("opacity", "1");
  await expect(
    panel.getByRole("button", { name: /ICE #62/ }).locator("img")
  ).toHaveCount(0);
});

test("a failed search can be retried and cleared on a phone", async ({
  page,
  network,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  network.use(
    sourceDocumentsTwoResults,
    http.post(endpoint, () => HttpResponse.json({}, { status: 503 }), {
      once: true,
    }),
    http.post(endpoint, async ({ request }) => {
      const body = (await request.json()) as CanonicalCardSearchRequest;
      return HttpResponse.json(body.query ? { count: 0, names: [] } : allNames);
    }),
    ...defaultHandlers
  );
  await loadPageWithDefaultBackend(page);
  await page.getByRole("button", { name: printingsLabel }).click();
  const panel = page.getByRole("region", { name: "Browse Printings" });
  await expect(page.getByTestId("left-panel")).toBeHidden();
  const search = panel.getByRole("searchbox");
  await panel.getByRole("button", { name: "Retry" }).click();
  const firstName = panel.getByRole("button", {
    name: "Brainstorm 2 printings",
  });
  await expect(firstName).toBeVisible();
  await search.fill("Missing");
  await expect(panel.getByText("No matching printings.")).toBeVisible();
  await search.clear();
  await expect(firstName).toBeVisible();
  await panel.getByRole("button", { name: "Back to project tools" }).click();
  await expect(page.getByTestId("left-panel")).toBeVisible();
});
