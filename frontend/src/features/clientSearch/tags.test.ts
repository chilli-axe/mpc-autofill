import { extractNameAndTags, flattenTags } from "./tags";

test("a nested tag also matches exclusions on its ancestors", () => {
  const tags = flattenTags([
    {
      name: "Parent",
      parent: null,
      isDisabledByDefault: true,
      children: [
        {
          name: "Child",
          parent: "Parent",
          children: [{ name: "Leaf", parent: "Child", children: [] }],
        },
      ],
    },
  ]);
  const tagMap = new Map(tags.map((tag) => [tag.name.toLowerCase(), tag]));
  const [name, matches] = extractNameAndTags("Island [leaf]", tagMap);
  expect(name).toBe("Island");
  expect(matches).toEqual(new Set(["Leaf", "Child", "Parent"]));
});
