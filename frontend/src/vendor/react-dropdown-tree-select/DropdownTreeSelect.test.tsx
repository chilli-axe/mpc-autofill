import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import DropdownTreeSelect from "./index";

beforeEach(() => {
  jest.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(320);
  jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32);
});

it("selects a nested tag found through inline search", async () => {
  const user = userEvent.setup();
  const onChange = jest.fn();
  const foil = { label: "Foil", value: "foil" };
  const data = [
    {
      label: "Finish",
      value: "finish",
      children: [foil, { label: "Matte", value: "matte" }],
    },
  ];
  render(
    <DropdownTreeSelect data={data} inlineSearchInput onChange={onChange} />
  );

  await user.click(screen.getByRole("button"));
  await user.type(screen.getByRole("textbox"), "foil");
  await user.click(await screen.findByText("Foil"));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining(foil), [
    expect.objectContaining(foil),
  ]);
});

it.each([".react-dropdown-tree-select", ".dropdown"])(
  "closes when clicking empty space in %s",
  async (selector) => {
    const user = userEvent.setup();
    const { container } = render(
      <DropdownTreeSelect
        data={[{ label: "Foil", value: "foil" }]}
        inlineSearchInput
      />
    );

    const trigger = screen.getByRole("button");
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await user.click(container.querySelector(selector)!);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  }
);

it("closes when removing a tag from another dropdown", async () => {
  const user = userEvent.setup();
  render(
    <>
      <DropdownTreeSelect
        data={[{ label: "Foil", value: "foil" }]}
        inlineSearchInput
        texts={{ label: "Finish" }}
      />
      <DropdownTreeSelect
        data={[{ label: "Date", value: "date", checked: true }]}
        inlineSearchInput
      />
    </>
  );

  const trigger = screen.getByRole("button", { name: "Finish" });
  await user.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  await user.click(screen.getByRole("button", { name: "Remove Date" }));
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Date")).not.toBeInTheDocument();
});

it("replaces the selection and closes the menu in radio mode", async () => {
  const user = userEvent.setup();
  const onChange = jest.fn();
  const data = [
    { label: "Name", value: "name", checked: true },
    { label: "Date", value: "date" },
  ];
  render(
    <DropdownTreeSelect
      data={data}
      inlineSearchInput
      mode="radioSelect"
      onChange={onChange}
    />
  );

  await user.click(screen.getByRole("button", { expanded: false }));
  await user.click(screen.getByText("Date"));
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({ value: "date" }),
    [expect.objectContaining({ value: "date" })]
  );
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

it("updates a partial parent and removes the selected group without mutating the input", async () => {
  const user = userEvent.setup();
  const data = [
    {
      label: "Finish",
      value: "finish",
      expanded: true,
      children: [
        { label: "Foil", value: "foil", checked: true },
        { label: "Matte", value: "matte" },
      ],
    },
  ];
  const onChange = jest.fn();
  render(
    <DropdownTreeSelect
      data={data}
      onChange={onChange}
      showPartiallySelected
      inlineSearchInput
    />
  );
  await user.click(screen.getByRole("button", { expanded: false }));
  const finish = screen.getByRole("checkbox", { name: "Finish" });
  expect(finish).toBePartiallyChecked();
  await user.click(screen.getByRole("checkbox", { name: "Matte" }));
  expect(finish).toBeChecked();
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ value: "matte" }),
    [expect.objectContaining({ value: "finish" })]
  );
  await user.click(screen.getByRole("button", { name: "Remove Finish" }));
  expect(finish).not.toBeChecked();
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ value: "finish" }),
    []
  );
  expect(data[0].children[0].checked).toBe(true);
  expect(data[0].children[1].checked).toBeUndefined();
});

it("keeps the keyboard target mounted beyond the initial rows", async () => {
  const user = userEvent.setup();
  const data = Array.from({ length: 500 }, (_, i) => ({
    label: `Option ${i}`,
    value: String(i),
  }));
  const onChange = jest.fn();
  render(
    <DropdownTreeSelect data={data} inlineSearchInput onChange={onChange} />
  );

  await user.click(screen.getByRole("button"));
  const input = screen.getByRole("textbox");
  expect(screen.queryByText("Option 499")).not.toBeInTheDocument();
  await user.keyboard("{End}");
  const last = screen.getByText("Option 499").closest("li");
  expect(last).toHaveAttribute(
    "id",
    input.getAttribute("aria-activedescendant")
  );
  expect(screen.getAllByRole("treeitem").length).toBeLessThan(30);
  await user.keyboard("{Enter}");
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining(data[499]), [
    expect.objectContaining(data[499]),
  ]);
});

it("keeps the active search when the options and selection change", async () => {
  const user = userEvent.setup();
  const matte = { label: "Matte", value: "matte" };
  const foil = { label: "Foil", value: "foil" };
  const { rerender } = render(
    <DropdownTreeSelect data={[matte]} inlineSearchInput />,
    { reactStrictMode: true }
  );

  await user.click(screen.getByRole("button"));
  await user.type(screen.getByRole("textbox"), "foil");
  expect(await screen.findByText("No matches found")).toBeInTheDocument();

  rerender(
    <DropdownTreeSelect
      data={[{ ...matte, checked: true }, foil]}
      inlineSearchInput
    />
  );
  expect(
    screen.getByRole("button", { name: "Remove Matte" })
  ).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Foil" })).toBeInTheDocument();
  expect(screen.getAllByRole("treeitem")).toHaveLength(1);
});
