import { createNetworkFixture, type NetworkFixture } from "@msw/playwright";
import { test as testBase } from "@playwright/test";

interface Fixtures {
  network: NetworkFixture;
}

const testWithNetwork = testBase.extend<Fixtures>({
  network: createNetworkFixture(),
});

export const test = testWithNetwork.extend<Fixtures>({
  network: async ({ page, network }, runTest) => {
    await page.route("https://img.mpcautofill.com/**", (route) =>
      route.fulfill({ path: "public/blank.png" })
    );
    await runTest(network);
    await page.unrouteAll({ behavior: "wait" });
  },
});
