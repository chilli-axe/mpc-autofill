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

test("browsing a contributor keeps searches scoped, pages results and adds independent versions", async ({
  page,
  network,
}) => {
  const requests: ExploreSearchRequest[] = [];
  network.use(
    sourceDocumentsTwoResults,
    contributions,
    cardDocumentsThreeResults,
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      const body = (await request.json()) as ExploreSearchRequest;
      requests.push(body);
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
  expect(requests).toHaveLength(0);
  await panel.getByRole("button", { name: "Community", exact: true }).click();
  await panel.getByRole("button", { name: "Source 1", exact: true }).click();
  await panel.getByRole("searchbox", { name: "Search Source 1" }).fill("card");
  await expect(panel.getByText("1–12 of 13 images")).toBeVisible();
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
  await expect(panel.getByText("1–12 of 13 images")).toBeVisible();
  await panel.getByRole("button", { name: "Back to project tools" }).click();
  await expect(page.getByText("Your project contains")).toContainText(
    "2 cards"
  );
});

test("connecting a device indexes real files and restricts results to nested folders", async ({
  page,
  network,
}) => {
  network.use(sourceDocumentsTwoResults, contributions, ...defaultHandlers);
  const panel = await openBrowser(page);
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
  await panel.getByRole("button", { name: "Connect On this device" }).click();
  await panel.getByRole("button", { name: /Choose Folder/ }).click();
  await panel.getByRole("button", { name: "View images" }).click();
  await expect(panel.getByRole("button", { name: /Add Island/ })).toHaveCount(
    2
  );
  await panel.getByRole("button", { name: /On this device/ }).click();
  await panel.getByRole("button", { name: "Deck", exact: true }).click();
  await panel.getByRole("button", { name: "Lands", exact: true }).click();
  await panel.getByRole("searchbox", { name: "Search Lands" }).fill("Island");
  await expect(panel.getByRole("button", { name: /Add Island/ })).toHaveCount(
    1
  );
  const add = panel.getByRole("button", { name: "Add Island from Lands" });
  await add.click();
  await expect(page.getByTestId("front-slot0")).toContainText("Island");
  await expect(page.getByTestId("front-slot0")).toContainText("Lands [");
});
