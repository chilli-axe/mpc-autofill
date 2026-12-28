import { expect } from "@playwright/test";

import { cardDocument1, cardDocument2 } from "@/common/test-constants";
import {
  cardbacksOneResult,
  cardbacksTwoResults,
  cardDocumentsOneResult,
  cardDocumentsThreeResults,
  defaultHandlers,
  sourceDocumentsOneResult,
} from "@/mocks/handlers";

import { test } from "../../playwright.setup";
import {
  chooseCommonCardback,
  expectCommonCardback,
  loadPageWithDefaultBackend,
} from "../test-utils";

test.describe("CommonCardback", () => {
  test("opens the grid selector from the thumbnail even with one result", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsOneResult,
      sourceDocumentsOneResult,
      cardbacksOneResult,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    const button = page.getByRole("button", { name: "Cardback Card 1" });
    await button.locator("img").click();
    const picker = page.getByTestId("cardback-grid-selector");
    await expect(picker.getByAltText(cardDocument1.name)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  });

  test("shows the chosen cardback and follows undo and redo", async ({
    page,
    network,
  }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      cardbacksTwoResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    await expectCommonCardback(page, cardDocument1.name);
    await chooseCommonCardback(page, cardDocument2.name);
    await expectCommonCardback(page, cardDocument2.name);
    await page.getByRole("button", { name: "Undo slot change" }).click();
    await expectCommonCardback(page, cardDocument1.name);
    await page.getByRole("button", { name: "Redo slot change" }).click();
    await expectCommonCardback(page, cardDocument2.name);
  });

  test("disables the selector when there are no cardbacks", async ({
    page,
    network,
  }) => {
    network.use(...defaultHandlers);
    await loadPageWithDefaultBackend(page);

    const button = page.getByTestId("common-cardback");
    await expect(button).toHaveAccessibleName(
      "Cardback No cardbacks available"
    );
    await expect(button).toBeDisabled();
  });
});
