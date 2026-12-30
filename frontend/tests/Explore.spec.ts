import { expect } from "@playwright/test";
import { http, HttpResponse } from "msw";

import { cardDocument1, localBackendURL } from "@/common/test-constants";
import { defaultHandlers, sourceDocumentsTwoResults } from "@/mocks/handlers";

import { test } from "../playwright.setup";
import { loadPageWithDefaultBackend } from "./test-utils";

test("typing blurs Explore immediately, before the debounced search", async ({
  page,
  network,
}) => {
  const queries: string[] = [];
  network.use(
    sourceDocumentsTwoResults,
    http.post(`${localBackendURL}/2/exploreSearch/`, async ({ request }) => {
      const { query } = (await request.json()) as { query: string };
      queries.push(query);
      return HttpResponse.json(
        query ? { count: 0, cards: [] } : { count: 1, cards: [cardDocument1] }
      );
    }),
    ...defaultHandlers
  );
  await loadPageWithDefaultBackend(page, "explore");
  await expect(
    page.getByText(cardDocument1.name, { exact: true })
  ).toBeVisible();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.locator('[aria-describedby="searchQueryText"]').fill("Island");
  await expect(page.getByRole("status").getByText("Loading...")).toBeVisible();
  await expect(
    page.locator("[inert]").filter({ hasText: cardDocument1.name })
  ).toHaveCSS("filter", "blur(8px)");
  expect(queries).not.toContain("Island");
  await page.clock.resume();
  await expect(page.getByText("No results :(")).toBeVisible();
  expect(queries).toContain("Island");
});
