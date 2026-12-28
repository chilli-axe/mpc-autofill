import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";

import { fetchSearchResults } from "@/store/slices/searchResultsSlice";
import { setupStore } from "@/store/store";

import { CardLoadingModal } from "./CardLoadingModal";

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

function renderModal() {
  const store = setupStore();
  render(
    <Provider store={store}>
      <CardLoadingModal />
    </Provider>
  );

  return {
    start: () =>
      act(() => {
        store.dispatch(fetchSearchResults.pending("request", undefined));
      }),
    finish: () =>
      act(() => {
        store.dispatch(fetchSearchResults.fulfilled({}, "request", undefined));
      }),
  };
}

function advance(ms: number) {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
}

test("short searches never open the loading modal", () => {
  const { start, finish } = renderModal();
  start();
  advance(499);
  expect(screen.queryByRole("dialog")).toBeNull();
  finish();
  advance(100);
  start();
  advance(499);
  expect(screen.queryByRole("dialog")).toBeNull();
  finish();
  advance(500);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the modal opens after 500 ms and stays open for at least 500 ms", () => {
  const { start, finish } = renderModal();
  start();
  advance(500);
  const modal = screen.getByRole("dialog");
  expect(modal).toHaveClass("show");
  advance(100);
  finish();
  advance(399);
  expect(modal).toHaveClass("show");
  advance(1);
  expect(modal).not.toHaveClass("show");
});

test("a new search cancels a pending close without adding another minimum delay", () => {
  const { start, finish } = renderModal();
  start();
  advance(500);
  const modal = screen.getByRole("dialog");
  advance(100);
  finish();
  advance(200);
  start();
  advance(300);
  expect(modal).toHaveClass("show");
  finish();
  advance(0);
  expect(modal).not.toHaveClass("show");
});
