import { act, renderHook } from "@testing-library/react";

import { useLoadingIndicator } from "./Spinner";

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

test("typing interrupts the delay and stays visible through the search", () => {
  const { result, rerender } = renderHook(
    ({ loading, typing }) =>
      useLoadingIndicator(loading, { immediate: typing }),
    { initialProps: { loading: true, typing: false } }
  );
  act(() => {
    jest.advanceTimersByTime(200);
  });
  expect(result.current).toBe(false);

  rerender({ loading: true, typing: true });
  expect(result.current).toBe(true);
  act(() => {
    jest.advanceTimersByTime(300);
  });
  rerender({ loading: true, typing: false });
  expect(result.current).toBe(true);
  rerender({ loading: false, typing: false });
  act(() => {
    jest.advanceTimersByTime(199);
  });
  expect(result.current).toBe(true);
  act(() => {
    jest.advanceTimersByTime(1);
  });
  expect(result.current).toBe(false);
});
