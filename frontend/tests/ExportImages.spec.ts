import { expect, Page } from "@playwright/test";
import { readFile } from "fs/promises";

import {
  cardDocument1,
  cardDocument2,
  cardDocument5,
} from "@/common/test-constants";
import { CardDocument } from "@/common/types";
import {
  cardbacksOneOtherResult,
  cardDocumentsSixResults,
  defaultHandlers,
  searchResultsSixResults,
  sourceDocumentsThreeResults,
} from "@/mocks/handlers";

import { test } from "../playwright.setup";
import {
  downloadImagesZip,
  expectCardGridSlotState,
  getDownloadImagesModal,
  importText,
  loadPageWithDefaultBackend,
  openExportDropdown,
  selectSlot,
} from "./test-utils";

const getFileName = ({ name, identifier, extension }: CardDocument) =>
  `${name} (${identifier}).${extension}`;

const openDownloadManager = (page: Page) =>
  page.locator("button", { hasText: "downloads" }).click();

test.describe("ExportImages", () => {
  test.beforeEach(async ({ page, network }) => {
    network.use(
      cardDocumentsSixResults,
      cardbacksOneOtherResult,
      sourceDocumentsThreeResults,
      searchResultsSixResults,
      ...defaultHandlers
    );
    // playwright can't interact with the file picker
    await page.addInitScript(() =>
      Reflect.deleteProperty(window, "showSaveFilePicker")
    );
    await page.route("https://cdn.mpcautofill.com/**", (route) =>
      route.fulfill({ path: "public/blank.png" })
    );
    await loadPageWithDefaultBackend(page);
    await importText(page, "query 1\nquery 2");
    await expectCardGridSlotState(page, 1, "front", cardDocument1.name, 1, 1);
    await expectCardGridSlotState(page, 2, "front", cardDocument2.name, 1, 1);
  });

  test("card images are downloaded as a zip", async ({ page }) => {
    const [entries, fileName] = await downloadImagesZip(page);

    expect(fileName).toBe("images.zip");
    const image = new Uint8Array(await readFile("public/blank.png"));
    expect(entries[getFileName(cardDocument1)]).toEqual(image);
    expect(entries[getFileName(cardDocument2)]).toEqual(image);
    expect(entries[getFileName(cardDocument5)]).toEqual(image);

    await openDownloadManager(page);
    await expect(page.getByTestId("download-manager-offcanvas")).toContainText(
      "Success"
    );
  });

  test("images which fail to download are left out and listed", async ({
    page,
  }) => {
    await page.route(
      `https://cdn.mpcautofill.com/**/${cardDocument2.identifier}.jpg*`,
      (route) => route.fulfill({ status: 500 })
    );

    const [entries] = await downloadImagesZip(page);

    expect(Object.keys(entries)).toContain(getFileName(cardDocument1));
    expect(Object.keys(entries)).not.toContain(getFileName(cardDocument2));
    await expect(
      page.getByText("Failed to download 1 of 3 images")
    ).toContainText(getFileName(cardDocument2));
    await openDownloadManager(page);
    await expect(page.getByTestId("download-manager-offcanvas")).toContainText(
      `Missing 1 image: ${getFileName(cardDocument2)}`
    );
  });

  test("card images are downloaded individually", async ({ page }) => {
    const fileNames: Array<string> = [];
    page.on("download", (download) =>
      fileNames.push(download.suggestedFilename())
    );
    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();
    await getDownloadImagesModal(page)
      .getByRole("button", { name: "Individual Files" })
      .click();

    await expect.poll(() => fileNames).toHaveLength(3);
    expect(fileNames).toContain(getFileName(cardDocument1));
  });

  test("double clicking doesn't download everything twice", async ({
    page,
  }) => {
    // the modal can still be clicked while it fades out
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();
    await getDownloadImagesModal(page)
      .getByRole("button", { name: "Individual Files" })
      .dblclick();

    await openDownloadManager(page);
    await expect(page.getByTestId("download-manager-offcanvas")).toContainText(
      "0 enqueued, 0 active, and 3 completed."
    );
  });

  test("the user is asked how to download multiple selected images", async ({
    page,
  }) => {
    await selectSlot(page, 1, "front");
    await selectSlot(page, 2, "front");
    await page.getByText("Download Images").click();

    await expect(getDownloadImagesModal(page)).toContainText(
      "download 2 images"
    );
  });

  test("selected images are only deselected once they're downloaded", async ({
    page,
  }) => {
    await selectSlot(page, 1, "front");
    await selectSlot(page, 2, "front");
    const modal = getDownloadImagesModal(page);

    await page.getByText("Download Images").click();
    await modal.getByRole("button", { name: "Close" }).click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByText("2 cards selected.")).toBeVisible();

    await page.getByText("Download Images").click();
    await modal.getByRole("button", { name: "ZIP" }).click();
    await expect(page.getByText("0 cards selected.")).toBeVisible();
  });

  test("selected images stay selected when the file picker is cancelled", async ({
    page,
  }) => {
    await page.evaluate(() =>
      Object.assign(window, {
        showSaveFilePicker: async () => {
          throw new DOMException("cancelled", "AbortError");
        },
      })
    );
    await selectSlot(page, 1, "front");
    await selectSlot(page, 2, "front");
    const modal = getDownloadImagesModal(page);

    await page.getByText("Download Images").click();
    await modal.getByRole("button", { name: "ZIP" }).click();
    await expect(modal).not.toBeVisible();
    await expect(page.getByText("2 cards selected.")).toBeVisible();
  });

  test("a range can still be selected after downloading every image", async ({
    page,
  }) => {
    await importText(page, "query 3");
    await selectSlot(page, 1, "front");
    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();
    await getDownloadImagesModal(page)
      .getByRole("button", { name: "ZIP" })
      .click();
    await expect(getDownloadImagesModal(page)).not.toBeVisible();

    await selectSlot(page, 3, "front", "shift");

    await expect(page.getByText("3 cards selected.")).toBeVisible();
  });

  test("a single selected image is downloaded immediately", async ({
    page,
  }) => {
    await selectSlot(page, 1, "front");
    const downloadPromise = page.waitForEvent("download");
    await page.getByText("Download Images").click();

    expect((await downloadPromise).suggestedFilename()).toBe(
      getFileName(cardDocument1)
    );
  });

  test("a zip download can be cancelled", async ({ page }) => {
    await page.route("https://cdn.mpcautofill.com/**", () => undefined);

    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();
    await getDownloadImagesModal(page)
      .getByRole("button", { name: "ZIP" })
      .click();
    await openDownloadManager(page);
    const downloadManager = page.getByTestId("download-manager-offcanvas");
    await expect(downloadManager).toContainText("Downloading 0 of 3...");
    await downloadManager.getByRole("button", { name: "Cancel" }).click();

    await expect(downloadManager).toContainText("Terminated");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});
