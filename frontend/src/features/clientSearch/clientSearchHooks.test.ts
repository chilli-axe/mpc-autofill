import { renderHook, waitFor } from "@testing-library/react";
import { releaseProxy } from "comlink";

import { cardDocument1, cardDocument2 } from "@/common/test-constants";

import { useGridSelectorIndex } from "./clientSearchHooks";

const mockService = { createGridSelectorIndex: jest.fn() };
jest.mock("./clientSearchContext", () => ({
  useClientSearchContext: () => ({ clientSearchService: mockService }),
}));

beforeEach(() => {
  mockService.createGridSelectorIndex.mockReset();
});

test("the grid reuses its index until its cards change and releases it on close", async () => {
  const first = { [releaseProxy]: jest.fn() };
  const second = { [releaseProxy]: jest.fn() };
  mockService.createGridSelectorIndex
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second);
  const cards = [cardDocument1];
  const { result, rerender, unmount } = renderHook(useGridSelectorIndex, {
    initialProps: cards,
  });
  await waitFor(() => expect(result.current).toBe(first));

  rerender(cards);
  expect(mockService.createGridSelectorIndex).toHaveBeenCalledTimes(1);
  expect(first[releaseProxy]).not.toHaveBeenCalled();

  rerender([...cards, cardDocument2]);
  expect(result.current).toBeUndefined();
  await waitFor(() => expect(result.current).toBe(second));
  expect(first[releaseProxy]).toHaveBeenCalledTimes(1);

  unmount();
  await waitFor(() => expect(second[releaseProxy]).toHaveBeenCalledTimes(1));
});

test("closing during indexing releases the index when it becomes available", async () => {
  const index = { [releaseProxy]: jest.fn() };
  mockService.createGridSelectorIndex.mockResolvedValue(index);
  const { unmount } = renderHook(() => useGridSelectorIndex([cardDocument1]));
  unmount();
  await waitFor(() => expect(index[releaseProxy]).toHaveBeenCalledTimes(1));
});
