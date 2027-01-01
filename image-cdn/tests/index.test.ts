import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const origin = "https://mpcfill.com";
const imageRoutes = ["small/id.jpg", "large/id.jpg", "full/id.jpg", "metadata/id"];

describe("worker routing", () => {
  it.each(["/404", "/images", "/images-other/"])("returns 404 outside the image prefix for %s", async (path) => {
    // arrange
    const request = new Request(`https://example.com${path}`);

    // act
    const response = await exports.default.fetch(request);

    // assert
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Unknown endpoint.");
  });

  it.each([
    "",
    "other/small/id.jpg",
    "google_drive/medium/id.jpg",
    "google_drive/full/id",
    "google_drive/original/id",
    "google_drive/small/.jpg",
    "google_drive/large/id.jpg/",
  ])("rejects malformed paths under /images/%s", async (path) => {
    // arrange
    const request = new Request(`https://example.com/images/${path}`, { headers: { Origin: origin } });

    // act
    const response = await exports.default.fetch(request);

    // assert
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Malformed URL.");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it.each([...imageRoutes, "unknown"])("rejects POST before dispatching %s", async (path) => {
    // arrange
    const request = new Request(`https://example.com/images/google_drive/${path}`, { method: "POST" });

    // act
    const response = await exports.default.fetch(request);

    // assert
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Unsupported HTTP method.");
    expect(response.headers.get("Allow")).toBeNull();
  });

  it.each(["HEAD", "PUT", "DELETE"])("rejects %s on an image route", async (method) => {
    // arrange
    const request = new Request("https://example.com/images/google_drive/full/id.jpg", { method });

    // act
    const response = await exports.default.fetch(request);

    // assert
    expect(response.status).toBe(400);
  });
});

describe("worker CORS", () => {
  it.each([...imageRoutes, "unknown"])("answers preflight before dispatching %s", async (path) => {
    // arrange
    const request = new Request(`https://example.com/images/google_drive/${path}`, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "X-Requested-With, X-Test",
      },
    });

    // act
    const response = await exports.default.fetch(request);

    // assert
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET,HEAD,POST,OPTIONS");
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("X-Requested-With, X-Test");
    expect(response.headers.get("Access-Control-Max-Age")).toBe("86400");
  });

  it.each([new Headers(), new Headers({ Origin: origin, "Access-Control-Request-Method": "GET" })])(
    "returns Allow for OPTIONS without requested headers (%#)",
    async (headers) => {
      // arrange
      const request = new Request("https://example.com/images/google_drive/small/id.jpg", { method: "OPTIONS", headers });

      // act
      const response = await exports.default.fetch(request);

      // assert
      expect(response.status).toBe(200);
      expect(response.headers.get("Allow")).toBe("GET, HEAD, POST, OPTIONS");
      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  );
});
