import { describe, expect, it } from "vitest";

import { GoogleDriveService } from "../src/service/GoogleDriveService";
import { getImageURL } from "../src/url";

describe("getImageURL", () => {
  it.each([
    ["small", undefined, 100, "=h400"],
    ["large", undefined, 85, "=h800-rj-l85"],
    ["full", undefined, 100, ""],
    ["full", 600, 95, "=h2220-rj-l95"],
  ] as const)("builds a %s Google Drive URL with DPI %s and quality %i", (size, dpi, quality, suffix) => {
    // arrange
    const id = "image-id";

    // act
    const url = getImageURL("google_drive", size, dpi, quality, id);

    // assert
    expect(url).toBe("https://lh4.googleusercontent.com/d/image-id" + suffix);
  });
});

describe("GoogleDriveService URL helpers", () => {
  it("omits lh4 parameters when no height is requested and quality is lossless", () => {
    // arrange
    const quality = 100;

    // act
    const params = GoogleDriveService.getLH4Params(undefined, quality);

    // assert
    expect(params).toBe("");
  });

  it("combines height and jpeg quality parameters when requested", () => {
    // arrange
    const height = 400;
    const quality = 80;

    // act
    const params = GoogleDriveService.getLH4Params(height, quality);
    const url = GoogleDriveService.getImageURL("image-id", height, quality);

    // assert
    expect(params).toBe("=h400-rj-l80");
    expect(url).toBe("https://lh4.googleusercontent.com/d/image-id=h400-rj-l80");
  });
});
