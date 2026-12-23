import {
  folderMimeType,
  GoogleDriveService,
} from "../googleDrive/GoogleDriveService";
import { GoogleDriveIndexer } from "./indexer";

jest.mock("image-dimensions", () => ({}));
afterEach(() => jest.restoreAllMocks());

const image = {
  id: "image",
  name: "A.jpg",
  mimeType: "image/jpeg",
  size: "1000",
  modifiedTime: "2024-01-01",
  parents: ["parent"],
};
const folder = { id: "parent", name: "Tokens", mimeType: folderMimeType };

function mockDrive(...responses: Response[]) {
  const fetchSpy = jest.spyOn(global, "fetch");
  for (const response of responses) fetchSpy.mockResolvedValueOnce(response);
  return new GoogleDriveService("test-key");
}

test.each([true, false])(
  "caches the parent lookup when the folder is accessible: %s",
  async (accessible) => {
    const service = mockDrive(
      Response.json(image),
      Response.json({ ...image, id: "second" }),
      accessible ? Response.json(folder) : new Response(null, { status: 404 })
    );
    const indexer = new GoogleDriveIndexer(service);
    const insert = jest.spyOn(indexer, "indexFiles");
    const result = await indexer.indexResources(
      await service.resolveResources([{ id: "image" }, { id: "second" }]),
      []
    );
    expect(result.size).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(insert.mock.calls[0][1].map((item) => item.folder.name)).toEqual(
      Array(2).fill(accessible ? "Tokens" : "Google Drive")
    );
  }
);

test("indexes nested images once across overlapping selections", async () => {
  const child = { ...folder, id: "child", resourceKey: "key" };
  const service = mockDrive(
    Response.json(folder),
    Response.json(image),
    Response.json({ files: [child] }),
    Response.json({ files: [image, { ...image, id: "second" }] })
  );
  const files = await service.resolveResources([
    { id: "parent" },
    { id: "image" },
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
  const result = await new GoogleDriveIndexer(service).indexResources(
    files,
    []
  );
  expect(result.size).toBe(2);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({
      headers: expect.objectContaining({
        "X-Goog-Drive-Resource-Keys": "child/key",
      }),
    })
  );
});
