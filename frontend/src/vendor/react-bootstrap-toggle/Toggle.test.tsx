import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Toggle } from "./index";

it("requests the opposite state and follows the active prop", async () => {
  const user = userEvent.setup();
  const onChange = jest.fn();
  const { rerender } = render(<Toggle active={false} onChange={onChange} />);
  const button = screen.getByRole("button", { name: "On Off", pressed: false });

  await user.click(button);
  expect(onChange).toHaveBeenCalledWith(true);
  expect(button).toHaveAttribute("aria-pressed", "false");

  rerender(<Toggle active onChange={onChange} />);
  expect(button).toHaveAttribute("aria-pressed", "true");
  await user.keyboard(" ");
  expect(onChange).toHaveBeenLastCalledWith(false);
});

it("ignores clicks when disabled", async () => {
  const user = userEvent.setup();
  const onChange = jest.fn();
  render(<Toggle active disabled onChange={onChange} />);
  await user.click(screen.getByText("On"));
  expect(onChange).not.toHaveBeenCalled();
});
