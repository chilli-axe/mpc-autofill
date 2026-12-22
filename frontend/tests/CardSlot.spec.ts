import { expect, Page } from "@playwright/test";

import { FaceSeparator, SelectedImageSeparator } from "@/common/constants";
import {
  cardDocument1,
  cardDocument2,
  cardDocument3,
} from "@/common/test-constants";
import {
  cardbacksOneOtherResult,
  cardbacksTwoResults,
  cardDocumentsOneResult,
  cardDocumentsSixResults,
  cardDocumentsThreeResults,
  defaultHandlers,
  searchResultsOneResult,
  searchResultsSixResults,
  searchResultsThreeResults,
  sourceDocumentsOneResult,
} from "@/mocks/handlers";

import { test } from "../playwright.setup";
import {
  changeQueries,
  expectCardbackSlotState,
  expectCardGridSlotState,
  expectCardSlotToExist,
  expectCardSlotToNotExist,
  importText,
  loadPageWithDefaultBackend,
  selectSlot,
  toggleFace,
} from "./test-utils";

async function scrollToSlot(page: Page, slot: number) {
  const panel = page.getByTestId("left-panel");
  const top = await panel
    .locator(".card-slot-row")
    .first()
    .evaluate((row, slot) => {
      const index = Math.floor(slot / row.childElementCount);
      return index * row.getBoundingClientRect().height;
    }, slot);
  await panel.evaluate((element, top) => {
    element.scrollTop = top;
  }, top);
}

test.describe("CardSlot", () => {
  test("paging a selection includes cards outside the viewport", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);
    await importText(page, "30x my search query");
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);
    await selectSlot(page, 1, "front");
    await selectSlot(page, 1, "front", "double");
    await page.getByTestId("front-slot0").getByText("❯").click();
    await scrollToSlot(page, 29);
    await expectCardGridSlotState(page, 30, "front", cardDocument2.name, 2, 3);
    await expect(page.getByLabel("front29-unchecked")).toBeVisible();
  });

  test("switching faces keeps the same slot in view after scrolling", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);
    await importText(page, "100x my search query");

    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);
    await expect(page.getByTestId("front-slot50")).not.toBeAttached();
    await scrollToSlot(page, 50);
    await expect(page.getByTestId("front-slot0")).not.toBeAttached();

    const front = page.getByTestId("front-slot50");
    const back = page.getByTestId("back-slot50");
    await expect(front.locator(".card-select")).toBeInViewport();
    const top = await front.evaluate(
      (element) => element.getBoundingClientRect().top
    );
    for (const card of [back, front, back]) {
      await toggleFace(page);
      await expect(card.locator(".card-select")).toBeInViewport();
      expect(
        await card.evaluate((element) => element.getBoundingClientRect().top)
      ).toBeCloseTo(top, 0);
    }
  });

  test("reordering after scrolling uses project slot numbers", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);
    await importText(page, "100x my search query");
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);
    await scrollToSlot(page, 48);
    const source = page.getByTestId("front-slot48");
    const target = page.getByTestId("front-slot49");
    await selectSlot(page, 49, "front");
    await source.locator(".card-header").hover();
    const start = await source.locator(".card-header").boundingBox();
    const box = await target.locator(".card-header").boundingBox();
    if (!start || !box) throw new Error("Drag handle is missing");
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
      steps: 12,
    });
    await expect
      .poll(async () => (await target.locator(".card-header").boundingBox())?.x)
      .toBeCloseTo(start.x, 0);
    await page.mouse.up();
    await expect(page.getByLabel("front49-checked")).toBeVisible();
    await expect(page.getByLabel("front48-unchecked")).toBeVisible();
  });

  test("switching to the next image in a CardSlot", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `my search query${SelectedImageSeparator}${cardDocument1.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);

    await page.getByText("❯").click();

    await expectCardGridSlotState(page, 1, "front", cardDocument2.name, 2, 3);
  });

  test("switching to the previous image in a CardSlot", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `my search query${SelectedImageSeparator}${cardDocument2.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument2.name, 2, 3);

    await page.getByText("❮").click();

    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);
  });

  test("switching images in a CardSlot wraps around", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `my search query${SelectedImageSeparator}${cardDocument2.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument2.name, 2, 3);

    // page between images and ensure that wrapping around works
    await page.getByText("❯").click();
    await expectCardGridSlotState(page, 1, "front", cardDocument3.name, 3, 3);

    await page.getByText("❯").click();
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);

    await page.getByText("❮").click();
    await expectCardGridSlotState(page, 1, "front", cardDocument3.name, 3, 3);
  });

  test("selecting an image in a CardSlot via the grid selector", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `my search query${SelectedImageSeparator}${cardDocument2.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument2.name, 2, 3);

    await page.getByText("2 / 3").click();
    await expect(page.getByText("Select Version")).toBeVisible();
    await page.getByText("Compressed").click();
    await expect(page.getByText("Option 2")).toBeVisible();
    await expect(page.getByText("Option 3")).toBeVisible();
    await page.getByText("Option 1").click();

    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);
  });

  test("deleting a CardSlot", async ({ page, network }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `my search query${SelectedImageSeparator}${cardDocument1.identifier}`
    );
    await expect(page.getByText(cardDocument1.name)).toBeVisible();

    await page
      .getByTestId("front-slot0")
      .getByTestId("more-select-options")
      .click();
    await page.getByText("Delete").click();

    await expectCardSlotToNotExist(page, 1);
  });

  test("deleting multiple CardSlots", async ({ page, network }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `3x my search query${SelectedImageSeparator}${cardDocument1.identifier}`
    );
    await expectCardSlotToExist(page, 1);
    await expectCardSlotToExist(page, 2);
    await expectCardSlotToExist(page, 3);

    await page
      .getByTestId("front-slot0")
      .getByTestId("more-select-options")
      .click();
    await page.getByText("Delete").click();
    await page
      .getByTestId("front-slot1")
      .getByTestId("more-select-options")
      .click();
    await page.getByText("Delete").click();

    await expectCardSlotToExist(page, 1);
    await expectCardSlotToNotExist(page, 2);
    await expectCardSlotToNotExist(page, 3);
  });

  test("duplicating a CardSlot", async ({ page, network }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `my search query${SelectedImageSeparator}${cardDocument1.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);
    await expectCardSlotToNotExist(page, 2);

    await page
      .getByTestId("front-slot0")
      .getByTestId("more-select-options")
      .click();
    await page.getByText("Duplicate").click();

    await expectCardSlotToExist(page, 1);
    await expectCardSlotToExist(page, 2);
    await expectCardGridSlotState(page, 2, "front", cardDocument1.name, 1, 3);
  });

  test("duplicating a CardSlot inserts the copy immediately after the original", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsSixResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `query 1${SelectedImageSeparator}${cardDocument1.identifier}\nquery 2${SelectedImageSeparator}${cardDocument2.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);
    await expectCardGridSlotState(page, 2, "front", cardDocument2.name, 1, 1);

    await page
      .getByTestId("front-slot0")
      .getByTestId("more-select-options")
      .click();
    await page.getByText("Duplicate").click();

    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);
    await expectCardGridSlotState(page, 2, "front", cardDocument1.name, 1, 1);
    await expectCardGridSlotState(page, 3, "front", cardDocument2.name, 1, 1);
  });

  test("CardSlot uses cardbacks as search results for backs with no search query", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      cardbacksTwoResults,
      sourceDocumentsOneResult,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(page, "my search query");
    await expectCardGridSlotState(page, 1, "back", cardDocument1.name, 1, 2);
    await expectCardbackSlotState(page, cardDocument1.name, 1, 2);
  });

  test("changing the project cardback updates backs scrolled out of view", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      cardbacksTwoResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);
    await importText(page, "60x my search query");
    await toggleFace(page);

    await expectCardGridSlotState(page, 1, "back", cardDocument1.name, 1, 2);
    const middle = page.getByTestId("back-slot29");
    await scrollToSlot(page, 29);
    await expectCardGridSlotState(page, 30, "back", cardDocument1.name, 1, 2);
    await scrollToSlot(page, 59);
    await expectCardGridSlotState(page, 60, "back", cardDocument1.name, 1, 2);
    await expect(middle.locator(".card-select")).not.toBeAttached();

    const cardback = page.getByTestId("common-cardback");
    await cardback.getByText("❯").click();
    await expectCardGridSlotState(page, 60, "back", cardDocument2.name, 2, 2);
    await scrollToSlot(page, 29);
    await expectCardGridSlotState(page, 30, "back", cardDocument2.name, 2, 2);

    await toggleFace(page);
    await cardback.getByText("2 / 2").click();
    const picker = page.getByTestId("cardback-grid-selector");
    await picker.getByText("Compressed").click();
    await picker.getByText("Option 1").click();
    await expectCardbackSlotState(page, cardDocument1.name, 1, 2);
    await toggleFace(page);
    await expectCardGridSlotState(page, 30, "back", cardDocument1.name, 1, 2);
  });

  test("CardSlot defaults to project cardback for backs with no search query", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      cardbacksTwoResults,
      sourceDocumentsOneResult,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    // Set cardback first
    await page
      .getByTestId("common-cardback")
      .getByRole("button", { name: "❯" })
      .click();
    await expectCardbackSlotState(page, cardDocument2.name, 2, 2);

    // Import card with FaceSeparator (meaning it has front but uses project cardback for back)
    await importText(page, FaceSeparator);
    await expectCardGridSlotState(page, 1, "back", cardDocument2.name, 2, 2);
    await expectCardbackSlotState(page, cardDocument2.name, 2, 2);
  });

  test("double clicking the select button selects all slots for the same query", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsOneResult,
      sourceDocumentsOneResult,
      searchResultsOneResult,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `2x my search query${SelectedImageSeparator}${cardDocument1.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);
    await expectCardGridSlotState(page, 2, "front", cardDocument1.name, 1, 1);

    await selectSlot(page, 1, "front");
    await selectSlot(page, 1, "front", "double");

    const element1 = page.getByLabel("select-front0").locator("*").first();
    const element2 = page.getByLabel("select-front1").locator("*").first();
    await expect(element1).toHaveClass(/bi-check-square/);
    await expect(element2).toHaveClass(/bi-check-square/);
  });

  test("changing a card slot's query", async ({ page, network }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsSixResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `query 1${SelectedImageSeparator}${cardDocument1.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);

    await page.getByText(cardDocument1.name).click();
    await changeQueries(page, "query 2");
    await expectCardGridSlotState(page, 1, "front", cardDocument2.name, 1, 1);
  });

  test("clearing a card slot's query", async ({ page, network }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsSixResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `query 1${SelectedImageSeparator}${cardDocument1.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);

    await page.getByText(cardDocument1.name).click();
    await changeQueries(page, "");
    await expectCardGridSlotState(
      page,
      1,
      "front",
      undefined,
      undefined,
      undefined
    );
  });

  test("changing a card slot's query doesn't affect a different slot", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsSixResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(
      page,
      `query 1${SelectedImageSeparator}${cardDocument1.identifier}\nquery 2${SelectedImageSeparator}${cardDocument2.identifier}`
    );
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);
    await expectCardGridSlotState(page, 2, "front", cardDocument2.name, 1, 1);

    // Click on the FIRST slot's card name (there are multiple cardDocument1.name on the page)
    await page.getByTestId("front-slot0").getByText(cardDocument1.name).click();
    await changeQueries(page, "query 3");
    await expectCardGridSlotState(page, 1, "front", cardDocument3.name, 1, 1);
    await expectCardGridSlotState(page, 2, "front", cardDocument2.name, 1, 1);
  });

  test("selecting then shift-clicking to expand the selection downwards", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsSixResults,
      cardbacksOneOtherResult,
      sourceDocumentsOneResult,
      searchResultsSixResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(page, "2x query 1\n1x query 2");

    await selectSlot(page, 1, "front");
    await selectSlot(page, 3, "front", "shift");

    const element1 = page.getByLabel("select-front0").locator("*").first();
    const element2 = page.getByLabel("select-front1").locator("*").first();
    const element3 = page.getByLabel("select-front2").locator("*").first();
    await expect(element1).toHaveClass(/bi-check-square/);
    await expect(element2).toHaveClass(/bi-check-square/);
    await expect(element3).toHaveClass(/bi-check-square/);
  });

  test("selecting then shift-clicking to expand the selection upwards", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsSixResults,
      cardbacksOneOtherResult,
      sourceDocumentsOneResult,
      searchResultsSixResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(page, "2x query 1\n1x query 2");

    await selectSlot(page, 3, "front");
    await selectSlot(page, 1, "front", "shift");

    const element1 = page.getByLabel("select-front0").locator("*").first();
    const element2 = page.getByLabel("select-front1").locator("*").first();
    const element3 = page.getByLabel("select-front2").locator("*").first();
    await expect(element1).toHaveClass(/bi-check-square/);
    await expect(element2).toHaveClass(/bi-check-square/);
    await expect(element3).toHaveClass(/bi-check-square/);
  });

  test("the most recently selected card is tracked correctly", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsSixResults,
      cardbacksOneOtherResult,
      sourceDocumentsOneResult,
      searchResultsSixResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(page, "5x query 1");

    await selectSlot(page, 5, "front");
    await selectSlot(page, 1, "front");
    await selectSlot(page, 3, "front", "shift"); // should select 2 and 3, not 3 and 4

    const element2 = page.getByLabel("select-front1").locator("*").first();
    const element3 = page.getByLabel("select-front2").locator("*").first();
    const element4 = page.getByLabel("select-front3").locator("*").first();
    await expect(element2).toHaveClass(/bi-check-square/);
    await expect(element3).toHaveClass(/bi-check-square/);
    await expect(element4).not.toHaveClass(/bi-check-square/);
  });

  test("CardSlot automatically selects the first search result", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await importText(page, "my search query");

    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 3);
  });

  test("CardSlot automatically deselects invalid image then selects the first search result", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsOneResult,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    // Import with an invalid identifier (cardDocument2 is not in search results)
    await importText(
      page,
      `my search query${SelectedImageSeparator}${cardDocument2.identifier}`
    );

    // Should automatically deselect the invalid image and select the first result
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);
  });
});
