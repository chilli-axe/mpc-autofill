import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThumbnailRefreshWorkflow } from "../../src";
import { batchResponse, modifiedTime, recordedBatch } from "./driveBatch";

const small = "workflow-image-small-google_drive";
const large = "workflow-image-large-google_drive";
const unrelated = "workflow-image-full-google_drive";
const tokenURL = "https://www.googleapis.com/oauth2/v4/token";
const batchURL = "https://www.googleapis.com/batch/drive/v3";
const stale = modifiedTime("2100-01-01T00:00:00Z");
const current = modifiedTime("2000-01-01T00:00:00Z");

const stubDrive = (
  batch: (body: string) => Response,
  download = (url: string) => new Response(url, { headers: { "content-length": String(url.length) } })
) => {
  const token = vi.fn(async () => Response.json({ access_token: "test-token" }));
  const lookup = vi.fn(async (init: RequestInit) => batch(String(init.body)));
  const image = vi.fn(download);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === tokenURL) return token();
    if (url === batchURL) return lookup(init);
    return image(url);
  });
  return { token, lookup, image };
};

const runWorkflow = async () => {
  const id = crypto.randomUUID();
  const instance = await introspectWorkflowInstance(env.THUMBNAIL_REFRESH_WORKFLOW, id);
  try {
    await env.THUMBNAIL_REFRESH_WORKFLOW.create({ id });
    await instance.waitForStatus("complete");
  } finally {
    await instance.dispose();
  }
};

const runWithSteps = async (bindings = env) => {
  // Miniflare's createExecutionContext() cannot construct a native WorkflowEntrypoint.
  const workflow: ThumbnailRefreshWorkflow = Object.assign(Object.create(ThumbnailRefreshWorkflow.prototype), { env: bindings });
  const step = {
    do: vi.fn().mockImplementation((_name: string, callback: () => Promise<unknown>) => callback()),
    sleep: vi.fn(),
    sleepUntil: vi.fn(),
    waitForEvent: vi.fn(),
  };
  await workflow.run({ instanceId: crypto.randomUUID(), workflowName: "thumbnail-refresh", timestamp: new Date(), payload: {} }, step);
  return step;
};

const readThumbnail = async (key: string) => {
  const object = await env.thumbnails.get(key);
  return object && new TextDecoder().decode(await object.arrayBuffer());
};

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const { objects } = await env.thumbnails.list();
  if (objects.length) await env.thumbnails.delete(objects.map((object) => object.key));
});

describe("thumbnail refresh", () => {
  it("checks both sizes once, removes missing images and skips unrelated keys", async () => {
    // arrange
    await env.thumbnails.put(small, "small");
    await env.thumbnails.put(large, "large");
    await env.thumbnails.put(unrelated, "full");
    const { lookup, image } = stubDrive(() => batchResponse({ "workflow-image": "HTTP/1.1 404 Not Found" }));

    // act
    await runWorkflow();

    // assert
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(String(lookup.mock.calls[0][0].body).match(/Content-ID: <[^>]+>/g)).toEqual(["Content-ID: <workflow-image>"]);
    expect(await env.thumbnails.head(small)).toBeNull();
    expect(await env.thumbnails.head(large)).toBeNull();
    expect(await readThumbnail(unrelated)).toBe("full");
    expect(image).not.toHaveBeenCalled();
  });

  it("refreshes both sizes when one cached thumbnail is stale", async () => {
    // arrange
    await env.thumbnails.put(small, "old");
    const { image } = stubDrive(() => batchResponse({ "workflow-image": stale }));

    // act
    await runWorkflow();

    // assert
    expect(image).toHaveBeenCalledTimes(2);
    expect(await readThumbnail(small)).toBe("https://lh4.googleusercontent.com/d/workflow-image=h400");
    expect(await readThumbnail(large)).toBe("https://lh4.googleusercontent.com/d/workflow-image=h800");
  });

  it.each([
    ["current", current],
    ["unavailable", "HTTP/1.1 503 Service Unavailable"],
    ["malformed", "HTTP/1.1 200 OK\r\n\r\n{invalid}"],
    ["missing a timestamp", "HTTP/1.1 200 OK\r\n\r\n{}"],
  ])("keeps the cached image when the Drive result is %s", async (_, result) => {
    // arrange
    await env.thumbnails.put(small, "previous");
    const { image } = stubDrive(() => batchResponse({ "workflow-image": result }));

    // act
    await runWorkflow();

    // assert
    expect(image).not.toHaveBeenCalled();
    expect(await readThumbnail(small)).toBe("previous");
  });

  it.each([
    ["missing content length", () => new Response("replacement")],
    ["upstream error", () => new Response("error", { status: 503, headers: { "content-length": "5" } })],
    [
      "network error",
      () => {
        throw new Error("offline");
      },
    ],
  ] as const)("keeps the old thumbnail on a refresh failure (%s)", async (_, download) => {
    // arrange
    await env.thumbnails.put(small, "previous");
    const { image } = stubDrive(() => batchResponse({ "workflow-image": stale }), download);

    // act
    await runWorkflow();

    // assert
    expect(image).toHaveBeenCalledTimes(2);
    expect(await readThumbnail(small)).toBe("previous");
    expect(await env.thumbnails.head(large)).toBeNull();
  });
});

describe("Google Drive batch requests", () => {
  it("authenticates once and requests encoded identifiers in an authorized multipart POST", async () => {
    // arrange
    await env.thumbnails.put("a/b-small-google_drive", "previous");
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => Response.json({ access_token: "test-token" }))
      .mockImplementationOnce(async () => batchResponse({ "a/b": current }));
    vi.stubGlobal("fetch", fetchMock);

    // act
    await runWorkflow();

    // assert
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [[authURL, auth], [url, request]] = fetchMock.mock.calls;
    expect(authURL).toBe(tokenURL);
    expect(auth.method).toBe("POST");
    expect(Object.fromEntries(auth.body)).toEqual({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    });
    expect(url).toBe(batchURL);
    expect(request.method).toBe("POST");
    const headers = new Headers(request.headers);
    expect(headers.get("Authorization")).toBe("Bearer test-token");
    const type = headers.get("Content-Type");
    expect(type).toMatch(/^multipart\/mixed; boundary=batch_/);
    const boundary = type?.split("boundary=")[1];
    expect(request.body).toContain(`--${boundary}\r\n`);
    expect(request.body).toContain("Content-ID: <a/b>");
    expect(request.body).toContain("GET /drive/v3/files/a%2Fb?fields=modifiedTime");
    expect(request.body).toContain(`--${boundary}--`);
  });

  it.each([
    ["1RQ4R_gB6onSkCB74JBZ64NjGHXL8i6jz", "2026-05-11T01:11:07.000Z"],
    ["1W5GVWDG5s7IQOgZ1k-yj4AnQzRB6z_oW", "2020-07-28T17:55:32.000Z"],
    ["1bU8hksCsdkS4U_Gc9dkTix8iKMbCdsqN", "2022-06-29T05:34:49.496Z"],
  ])("uses the recorded modification time for %s as the refresh threshold", async (id, timestamp) => {
    // arrange
    const key = `${id}-small-google_drive`;
    await env.thumbnails.put(key, "previous");
    const page = await env.thumbnails.list();
    const object = page.objects[0];
    const uploaded = new Date(timestamp);
    const list = vi.spyOn(env.thumbnails, "list");
    for (const time of [uploaded, new Date(uploaded.getTime() - 1)]) {
      list.mockResolvedValueOnce({ ...page, objects: [{ ...object, key, uploaded: time, writeHttpMetadata: vi.fn() }] });
    }
    const { image } = stubDrive(
      () => new Response(recordedBatch, { headers: { "Content-Type": "multipart/mixed; boundary=batch_QLw9FXX2XXKO0wwoBWtbfpZxugBfnGo-" } })
    );

    // act
    await runWithSteps();
    const atThreshold = await readThumbnail(key);
    await runWithSteps();

    // assert
    expect(atThreshold).toBe("previous");
    expect(image).toHaveBeenCalledTimes(2);
    expect(await readThumbnail(key)).toBe(`https://lh4.googleusercontent.com/d/${id}=h400`);
  });

  it("applies each result independently in a mixed batch", async () => {
    // arrange
    for (const id of ["fresh", "missing", "unavailable", "malformed", "stale"]) await env.thumbnails.put(`${id}-small-google_drive`, id);
    stubDrive(() =>
      batchResponse({
        fresh: current,
        missing: "HTTP/1.1 404 Not Found",
        unavailable: "HTTP/1.1 503 Service Unavailable",
        malformed: "HTTP/1.1 200 OK\r\n\r\n{invalid}",
        stale,
      })
    );

    // act
    await runWorkflow();

    // assert
    expect(await readThumbnail("fresh-small-google_drive")).toBe("fresh");
    expect(await readThumbnail("missing-small-google_drive")).toBeNull();
    expect(await readThumbnail("unavailable-small-google_drive")).toBe("unavailable");
    expect(await readThumbnail("malformed-small-google_drive")).toBe("malformed");
    expect(await readThumbnail("stale-small-google_drive")).toBe("https://lh4.googleusercontent.com/d/stale=h400");
  });

  it("leaves thumbnails intact when the batch has no entries", async () => {
    // arrange
    await env.thumbnails.put(small, "cached");
    const { image, lookup } = stubDrive(() => batchResponse({}));

    // act
    await runWorkflow();

    // assert
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(image).not.toHaveBeenCalled();
    expect(await readThumbnail(small)).toBe("cached");
  });

  it.each(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"])(
    "does not retry the workflow without %s",
    async (secret) => {
      // arrange
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      // act
      const run = runWithSteps({ ...env, [secret]: "" });

      // assert
      await expect(run).rejects.toBeInstanceOf(NonRetryableError);
      await expect(run).rejects.toThrow(`${secret} not defined!`);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it("stops before sending a batch without an access token", async () => {
    // arrange
    await env.thumbnails.put(small, "cached");
    const fetchMock = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);

    // act
    const run = runWithSteps();

    // assert
    await expect(run).rejects.toThrow("Couldn't get access token");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a batch 403 as non-retryable", async () => {
    // arrange
    await env.thumbnails.put(small, "cached");
    stubDrive(() => batchResponse({ "workflow-image": "HTTP/1.1 403 Forbidden" }));

    // act
    const run = runWithSteps();

    // assert
    await expect(run).rejects.toBeInstanceOf(NonRetryableError);
    await expect(run).rejects.toThrow("Exceeded Google Drive rate limit");
    expect(await readThumbnail(small)).toBe("cached");
  });

  it("rejects a batch response without a boundary", async () => {
    // arrange
    await env.thumbnails.put(small, "cached");
    stubDrive(() => new Response("", { headers: { "Content-Type": "text/plain" } }));

    // act
    const run = runWithSteps();

    // assert
    await expect(run).rejects.toThrow("Could not parse batch response boundary from: text/plain");
  });
});

describe("workflow pagination", () => {
  it("skips batch requests for an empty bucket", async () => {
    // arrange
    const { lookup } = stubDrive(() => batchResponse({}));

    // act
    await runWorkflow();

    // assert
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([3, 250, 1000])("looks up %i identifiers in batches of at most 100", async (count) => {
    // arrange
    const ids = Array.from({ length: count }, (_, i) => `image-${i}`);
    const first = ids[0];
    const last = ids[count - 1];
    await env.thumbnails.put(`${first}-small-google_drive`, "first");
    await env.thumbnails.put(`${last}-small-google_drive`, "last");
    const object = (await env.thumbnails.list()).objects[0];
    const objects = ids.map((id) => ({
      ...object,
      uploaded: object.uploaded,
      writeHttpMetadata: vi.fn(),
      key: `${id}-small-google_drive`,
    }));
    vi.spyOn(env.thumbnails, "list").mockResolvedValueOnce({ objects, truncated: false, delimitedPrefixes: [] });
    const batches: string[][] = [];
    const { token } = stubDrive((body) => {
      const requested = [...body.matchAll(/Content-ID: <([^>]+)>/g)].map((match) => match[1]);
      batches.push(requested);
      return batchResponse(
        Object.fromEntries(requested.map((id) => [id, id === first || id === last ? "HTTP/1.1 404 Not Found" : current]))
      );
    });

    // act
    await runWithSteps();

    // assert
    expect(token).toHaveBeenCalledTimes(1);
    expect(batches).toHaveLength(Math.ceil(count / 100));
    expect(batches.flat()).toEqual(ids);
    for (const batch of batches) expect(batch.length).toBeLessThanOrEqual(100);
    expect(await env.thumbnails.head(`${first}-small-google_drive`)).toBeNull();
    expect(await env.thumbnails.head(`${last}-small-google_drive`)).toBeNull();
  });

  it("continues from the tenth page cursor in a second workflow step", async () => {
    // arrange
    await env.thumbnails.put(small, "previous");
    const objects = (await env.thumbnails.list()).objects;
    const list = vi.spyOn(env.thumbnails, "list");
    for (let page = 1; page <= 10; page++)
      list.mockResolvedValueOnce({ objects, truncated: true, cursor: `cursor-${page}`, delimitedPrefixes: [] });
    list.mockResolvedValueOnce({ objects, truncated: false, delimitedPrefixes: [] });
    const { lookup } = stubDrive(() => batchResponse({ "workflow-image": current }));

    // act
    const step = await runWithSteps();

    // assert
    expect(step.do).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledTimes(11);
    expect(list).toHaveBeenNthCalledWith(11, { limit: 1000, cursor: "cursor-10" });
    expect(lookup).toHaveBeenCalledTimes(11);
  });
});
