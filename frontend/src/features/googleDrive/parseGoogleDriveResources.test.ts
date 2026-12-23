import { parseGoogleDriveResources } from "./parseGoogleDriveResources";

test("accepts mixed links and IDs, keeping the resource key for duplicate IDs", () => {
  expect(
    parseGoogleDriveResources(`
    folder_A-1
    https://drive.google.com/drive/folders/folder_A-1?resourcekey=0-abc
    https://drive.google.com/drive/u/0/folders/folder_A-1
    https://drive.google.com/file/d/photo/view?usp=sharing
    https://drive.google.com/open?id=other
    https://drive.google.com/uc?export=download&id=last
    photo
  `)
  ).toEqual([
    { id: "folder_A-1", resourceKey: "0-abc" },
    { id: "photo" },
    { id: "other" },
    { id: "last" },
  ]);
});

test.each([
  "https://example.com/file/d/photo",
  "bad ID",
  "https://drive.google.com/open?id=a%27b",
  "https://drive.google.com/drive/folders/",
  "https://drive.google.com/uc?id=a&resourcekey=a,b",
])("reports the original line number for %s", (value) => {
  expect(() => parseGoogleDriveResources("abc\n\n" + value)).toThrow("line 3");
});
