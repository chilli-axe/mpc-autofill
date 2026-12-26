import { expect, Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { readFile } from "fs/promises";
import { http, HttpResponse } from "msw";

import { S30 } from "@/common/constants";
import {
  cardDocument1,
  cardDocument2,
  cardDocument5,
  localBackend,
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
  importXML,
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
      http.post(`${localBackend.url}/2/downloadCounts/`, () =>
        HttpResponse.json({ status: "ok" })
      ),
      ...defaultHandlers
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

  test("the cardback can be excluded", async ({ page }) => {
    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();
    const modal = getDownloadImagesModal(page);
    await expect(modal).toContainText("download 3 images");
    await modal.getByRole("button", { name: "Include Cardback" }).click();
    await expect(modal).toContainText("download 2 images");
    const counts = page.waitForRequest("**/2/downloadCounts/");
    const downloadPromise = page.waitForEvent("download");
    await modal.getByRole("button", { name: "ZIP" }).click();

    const zip = await readFile(await (await downloadPromise).path());
    expect((await counts).postDataJSON().cardIdentifiers.sort()).toEqual(
      [cardDocument1.identifier, cardDocument2.identifier].sort()
    );
    expect(Object.keys(unzipSync(zip)).sort()).toEqual([
      getFileName(cardDocument1),
      getFileName(cardDocument2),
    ]);
  });

  test("the cardback is included again when the modal is reopened", async ({
    page,
  }) => {
    const modal = getDownloadImagesModal(page);
    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();
    await modal.getByRole("button", { name: "Include Cardback" }).click();
    await expect(modal).toContainText("download 2 images");
    await modal.getByRole("button", { name: "Close" }).click();
    await expect(modal).not.toBeVisible();

    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();

    await expect(modal).toContainText("download 3 images");
  });

  test("a cardback other than the project's cardback can be excluded", async ({
    page,
    network,
  }) => {
    network.use(
      http.post(`${localBackend.url}/2/cardbacks`, () =>
        HttpResponse.json({
          cardbacks: [cardDocument2.identifier, cardDocument5.identifier],
        })
      )
    );
    await loadPageWithDefaultBackend(page);
    await importXML(
      page,
      `<order>
        <details>
          <quantity>1</quantity>
          <bracket>18</bracket>
          <stock>${S30}</stock>
          <foil>false</foil>
        </details>
        <fronts>
          <card>
            <id>${cardDocument1.identifier}</id>
            <slots>0</slots>
            <name>${cardDocument1.name}</name>
            <query>query 1</query>
          </card>
        </fronts>
        <cardback>${cardDocument5.identifier}</cardback>
      </order>`
    );
    await openExportDropdown(page);
    await page.getByTestId("export-images-button").click();
    const modal = getDownloadImagesModal(page);
    const imageCount = modal.locator(".modal-body b");
    const includedCount = Number(await imageCount.textContent());

    await modal.getByRole("button", { name: "Include Cardback" }).click();

    await expect(imageCount).toHaveText(`${includedCount - 1}`);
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
    const counts = page.waitForRequest("**/2/downloadCounts/");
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
    expect((await counts).postDataJSON().cardIdentifiers.sort()).toEqual(
      [
        cardDocument1.identifier,
        cardDocument2.identifier,
        cardDocument5.identifier,
      ].sort()
    );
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
    await expect(
      getDownloadImagesModal(page).getByText("Include Cardback")
    ).not.toBeVisible();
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

  test("unavailable storage keeps the selection and allows individual downloads", async ({
    page,
  }) => {
    await page.evaluate(() => {
      navigator.storage.getDirectory = async () => {
        throw new DOMException("blocked", "SecurityError");
      };
    });
    await selectSlot(page, 1, "front");
    await selectSlot(page, 2, "front");
    const modal = getDownloadImagesModal(page);
    await page.getByText("Download Images").click();
    await modal.getByRole("button", { name: "ZIP" }).click();
    await expect(modal.getByRole("alert")).toContainText(
      "Temporary storage is unavailable"
    );
    await expect(page.getByText("2 cards selected.")).toBeVisible();
    const download = page.waitForEvent("download");
    await modal.getByRole("button", { name: "Individual Files" }).click();
    await download;
    await expect(page.getByText("0 cards selected.")).toBeVisible();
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
    const remainingFiles = await page.evaluate(async () => {
      const directory = await navigator.storage.getDirectory();
      const files = [];
      for await (const name of directory.keys()) files.push(name);
      return files;
    });
    expect(remainingFiles).toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});
