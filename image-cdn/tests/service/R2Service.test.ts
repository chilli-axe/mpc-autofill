import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { R2Service } from "../../src/service/R2Service";

const IMAGE_URL = "https://lh4.googleusercontent.com/d/image-id=h400";
const IMAGE_KEY = R2Service.getImageKey("google_drive", "small", "image-id");

const fetchedImageResponse = (body: string) =>
  new Response(body, {
    headers: {
      "content-length": String(body.length),
      "content-type": "image/png",
    },
  });

const putCachedImage = async (key: string, body: string) => {
  await env.thumbnails.put(key, body, {
    httpMetadata: {
      contentType: "image/jpg",
    },
  });
};

const readBody = async (body: Pick<Body, "arrayBuffer">) => new TextDecoder().decode(await body.arrayBuffer());

describe("R2Service", () => {
  beforeEach(async () => {
    vi.unstubAllGlobals();
    await env.thumbnails.delete(IMAGE_KEY);
  });

  it("builds image keys from identifier, size, and type", () => {
    // arrange
    const identifier = "abc123";

    // act
    const key = R2Service.getImageKey("google_drive", "large", identifier);

    // assert
    expect(key).toBe("abc123-large-google_drive");
  });

  it("stores fetched images in the thumbnails R2 bucket", async () => {
    // arrange
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => fetchedImageResponse("fresh-image"))
    );

    // act
    await R2Service.putImage(env, IMAGE_URL, IMAGE_KEY);

    const object = await env.thumbnails.get(IMAGE_KEY);

    // assert
    expect(object).not.toBeNull();
    expect(object ? await readBody(object) : undefined).toBe("fresh-image");

    const headers = new Headers();
    object?.writeHttpMetadata(headers);
    expect(headers.get("content-type")).toBe("image/jpg");
  });

  it("does not overwrite an existing thumbnail unless resync is requested", async () => {
    // arrange
    await putCachedImage(IMAGE_KEY, "cached-image");
    const fetchMock = vi.fn(async () => fetchedImageResponse("replacement-image"));
    vi.stubGlobal("fetch", fetchMock);

    // act
    await R2Service.putImage(env, IMAGE_URL, IMAGE_KEY);

    // assert
    expect(fetchMock).not.toHaveBeenCalled();
    const object = await env.thumbnails.get(IMAGE_KEY);
    expect(object ? await readBody(object) : undefined).toBe("cached-image");
  });

  it("replaces an existing thumbnail during resync", async () => {
    // arrange
    await putCachedImage(IMAGE_KEY, "cached-image");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => fetchedImageResponse("replacement-image"))
    );

    // act
    await R2Service.putImage(env, IMAGE_URL, IMAGE_KEY, true);

    const object = await env.thumbnails.get(IMAGE_KEY);

    // assert
    expect(object ? await readBody(object) : undefined).toBe("replacement-image");
  });

  it("returns cached thumbnail data without fetching from the source URL", async () => {
    // arrange
    await putCachedImage(IMAGE_KEY, "cached-image");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const ctx = createExecutionContext();

    // act
    const response = await R2Service.getThumbnail(env, ctx, IMAGE_URL, IMAGE_KEY);
    await waitOnExecutionContext(ctx);

    // assert
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readBody(response)).toBe("cached-image");
    expect(response.headers.get("content-type")).toBe("image/jpg");
  });

  it("proxies cache misses and caches the image in the background", async () => {
    // arrange
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => fetchedImageResponse("fresh-image"))
    );
    const ctx = createExecutionContext();

    // act
    const response = await R2Service.getThumbnail(env, ctx, IMAGE_URL, IMAGE_KEY);
    await waitOnExecutionContext(ctx);

    // assert
    expect(await readBody(response)).toBe("fresh-image");
    const object = await env.thumbnails.get(IMAGE_KEY);
    expect(object ? await readBody(object) : undefined).toBe("fresh-image");
  });

  it("does not cache unsuccessful image fetches", async () => {
    // arrange
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not found", { status: 404, headers: { "content-length": "9" } }))
    );

    // act
    await R2Service.putImage(env, IMAGE_URL, IMAGE_KEY);

    // assert
    expect(await env.thumbnails.get(IMAGE_KEY)).toBeNull();
  });

  it.each([
    ["missing content length", async () => new Response("replacement")],
    ["upstream error", async () => new Response("error", { status: 503, headers: { "content-length": "5" } })],
    [
      "network error",
      async () => {
        throw new Error("offline");
      },
    ],
  ] as const)("preserves the cached image on %s", async (_, fetchImage) => {
    // arrange
    await putCachedImage(IMAGE_KEY, "previous");
    vi.stubGlobal("fetch", fetchImage);

    // act
    await R2Service.putImage(env, IMAGE_URL, IMAGE_KEY, true);

    // assert
    const object = await env.thumbnails.get(IMAGE_KEY);
    expect(object ? await readBody(object) : undefined).toBe("previous");
  });
});
