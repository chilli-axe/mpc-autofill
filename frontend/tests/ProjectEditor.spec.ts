import { expect } from "@playwright/test";
import { http, HttpResponse } from "msw";

import { cardDocument1, localBackendURL } from "@/common/test-constants";
import {
  cardbacksNoResults,
  cardbacksTwoOtherResults,
  cardDocumentsThreeResults,
  defaultHandlers,
  searchResultsOneResult,
  searchResultsThreeResults,
  sourceDocumentsOneResult,
} from "@/mocks/handlers";

import { test } from "../playwright.setup";
import { loadPageWithDefaultBackend, openImportModal } from "./test-utils";

test.beforeEach(async ({ network }) => {
  network.use(
    cardDocumentsThreeResults,
    cardbacksTwoOtherResults,
    sourceDocumentsOneResult,
    searchResultsOneResult,
    ...defaultHandlers
  );
});

test("the list importer focuses the active field without losing the text draft", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await loadPageWithDefaultBackend(page);
  const modal = await openImportModal(page);
  const text = modal.getByRole("textbox", { name: "import-text" });
  const url = modal.getByRole("textbox", { name: "import-url" });
  await expect(text).toBeFocused();
  await page.keyboard.type("4x Island");

  await modal.getByRole("tab", { name: "URL" }).click();
  await expect(url).toBeFocused();
  await modal.getByRole("tab", { name: "Text" }).click();
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("4x Island");

  await modal.getByRole("tab", { name: "Text" }).press("ArrowRight");
  await expect(url).toBeFocused();
  await modal.getByRole("tab", { name: "URL" }).press("ArrowLeft");
  await expect(text).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Import a list" })
  ).toBeFocused();
});

test("the URL field gets focus when supported sites finish loading", async ({
  page,
  network,
}) => {
  const sites = Promise.withResolvers<void>();
  network.use(
    http.get(`${localBackendURL}/2/importSites/`, async () => {
      await sites.promise;
      return HttpResponse.json({
        importSites: [{ name: "Decks", url: "https://example.com" }],
      });
    }),
    http.post(`${localBackendURL}/2/importSiteDecklist/`, () =>
      HttpResponse.json({ cards: "my search query" })
    )
  );
  await loadPageWithDefaultBackend(page);
  const modal = await openImportModal(page, "URL");
  const url = modal.getByRole("textbox", { name: "import-url" });
  await expect(url).toBeDisabled();
  sites.resolve();
  await expect(url).toBeFocused();
  await page.keyboard.type("https://example.com/deck");
  await page.keyboard.press("Enter");
  await expect(modal).toBeHidden();
  await expect(page.getByTestId("front-slot0")).toContainText(
    cardDocument1.name
  );
});

test("editor navigation and slot history", async ({ page }) => {
  await loadPageWithDefaultBackend(page);
  const navigation = page.getByRole("navigation", {
    name: "Project",
    exact: true,
  });
  const editor = navigation.getByRole("button", { name: "Editor" });
  const print = navigation.getByRole("button", { name: "Print" });
  const undo = page.getByRole("button", { name: "Undo slot change" });
  const redo = page.getByRole("button", { name: "Redo slot change" });
  const input = page.getByRole("textbox", { name: "import-text" });
  await expect(editor).toHaveAttribute("aria-current", "page");
  await expect(print).toBeDisabled();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  await input.fill("2x my search query");
  await page.getByRole("button", { name: "import-text-submit" }).click();
  await expect(page.getByTestId("front-slot1")).toContainText(
    cardDocument1.name
  );
  await page.getByRole("button", { name: "Backs", exact: true }).click();
  await expect(page.getByTestId("back-slot1")).toBeVisible();

  await print.click();
  await expect(print).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("tab", { name: /MakePlayingCards/ })
  ).toBeVisible();
  await expect(undo).toBeHidden();
  await editor.click();
  await expect(page.getByTestId("back-slot1")).toBeVisible();

  await undo.click();
  await expect(input).toBeVisible();
  await expect(print).toBeDisabled();
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect(redo).toBeDisabled();
  await expect(page.getByTestId("back-slot1")).toBeVisible();
  await page.getByRole("button", { name: "Fronts", exact: true }).click();
  await expect(page.getByTestId("front-slot1")).toContainText(
    cardDocument1.name
  );
});

test("both headers span the panels and both margins scroll the grid", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 700 });
  await loadPageWithDefaultBackend(page);
  await page
    .getByRole("textbox", { name: "import-text" })
    .fill("40x my search query");
  await page.getByRole("button", { name: "import-text-submit" }).click();
  await expect(page.getByTestId("front-slot0")).toContainText(
    cardDocument1.name
  );

  const grid = page.getByTestId("left-panel");
  const tools = page.getByTestId("right-panel");
  const toolsBounds = await tools.evaluate((el) => el.getBoundingClientRect());
  for (const control of [
    page.getByRole("button", { name: "Redo slot change" }),
    page.getByText("Select All", { exact: true }),
  ]) {
    await expect(control).toBeVisible();
    const bounds = await control.evaluate((el) => el.getBoundingClientRect());
    expect(bounds.x).toBeGreaterThan(toolsBounds.x);
    expect(bounds.bottom).toBeLessThanOrEqual(toolsBounds.y);
  }

  const gridScroll = () => grid.evaluate((el) => el.scrollTop);
  await page.mouse.move(400, 350);
  await page.mouse.wheel(0, 300);
  await expect.poll(gridScroll).toBe(300);
  await page.mouse.move(100, 350);
  await page.mouse.wheel(0, 300);
  await expect.poll(gridScroll).toBe(600);
  await page.mouse.move(1500, 350);
  await page.mouse.wheel(0, -300);
  await expect.poll(gridScroll).toBe(300);
  await expect(tools).toHaveJSProperty("scrollTop", 0);
});

test("the selection menu stays accessible beside the project tools on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await loadPageWithDefaultBackend(page);
  await page
    .getByRole("textbox", { name: "import-text" })
    .fill("2x my search query");
  await page.getByRole("button", { name: "import-text-submit" }).click();
  await expect(page.getByTestId("front-slot0")).toContainText(
    cardDocument1.name
  );
  await page.getByLabel("select-front0").click();
  await page.getByRole("button", { name: "More selection options" }).click();
  await page.getByText("Select All").click();
  await expect(page.getByLabel("select-front1").locator("i")).toHaveClass(
    /bi-check-square/
  );
  await expect(
    page.getByRole("button", { name: "Redo slot change" })
  ).toBeInViewport();
  await expect(page.getByTestId("right-panel")).toBeInViewport();
  await page.setViewportSize({ width: 1920, height: 800 });
  await expect(
    page.getByRole("button", { name: "More selection options" })
  ).toBeHidden();
  await expect(page.getByText("Select All", { exact: true })).toBeInViewport();
});

test("rapid undo and redo clicks each restore a version with animations enabled", async ({
  page,
  network,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  network.use(searchResultsThreeResults, cardbacksNoResults);
  await loadPageWithDefaultBackend(page);
  await page
    .getByRole("textbox", { name: "import-text" })
    .fill("my search query");
  await page.getByRole("button", { name: "import-text-submit" }).click();
  const slot = page.getByTestId("front-slot0");
  await expect(slot).toContainText("1 / 3");
  const selectAll = page.getByText("Select All", { exact: true });
  const actions = selectAll.locator("..");
  await expect(actions).toHaveCSS("opacity", "1");
  const monitor = await actions.evaluateHandle((element) => {
    let hidden = 0;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.oldValue?.includes("opacity: 0")) hidden++;
      }
    });
    observer.observe(element, {
      attributeFilter: ["style"],
      attributeOldValue: true,
    });
    return () => {
      observer.disconnect();
      return hidden;
    };
  });
  await slot.getByText("❯").click();
  await slot.getByText("❯").click();
  await expect(slot).toContainText("3 / 3");

  await page
    .getByRole("button", { name: "Undo slot change" })
    .dblclick({ delay: 45 });
  await expect(slot).toContainText("1 / 3");
  await page
    .getByRole("button", { name: "Redo slot change" })
    .dblclick({ delay: 45 });
  await expect(slot).toContainText("3 / 3");
  await page.getByLabel("select-front0").click();
  await page.getByLabel("select-front0").click();
  await expect(selectAll).toBeVisible();
  expect(await monitor.evaluate((stop) => stop())).toBe(0);
});
