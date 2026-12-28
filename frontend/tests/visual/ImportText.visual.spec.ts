import { expect } from "@playwright/test";

import {
  cardDocumentsThreeResults,
  defaultHandlers,
  searchResultsThreeResults,
  sourceDocumentsOneResult,
} from "@/mocks/handlers";

import { test } from "../../playwright.setup";
import { loadPageWithDefaultBackend, openImportModal } from "../test-utils";

test.describe("ImportText visual tests", () => {
  test("import text modal structure", async ({ page, network }) => {
    network.use(
      cardDocumentsThreeResults,
      sourceDocumentsOneResult,
      searchResultsThreeResults,
      ...defaultHandlers
    );
    await loadPageWithDefaultBackend(page);

    const modal = await openImportModal(page);

    await expect(modal).toMatchAriaSnapshot(`
      - dialog "Add Cards":
        - text: Add Cards
        - button "Close"
        - tablist:
          - tab "Text" [selected]
          - tab "URL"
          - tab "CSV"
          - tab "XML"
        - tabpanel "Text":
          - paragraph: Type the names of the cards you'd like to add to your order and hit Submit. One card per line.
          - heading "Syntax Guide" [level=2]:
            - button "Syntax Guide"
          - textbox "import-text" [required]
          - paragraph: "Hint: Submit with Control+Enter."
          - button "import-text-submit"
        - button "Close"
    `);
  });
});
