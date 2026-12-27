import type { FlatNode } from "../types";

export default function getPartialState(children: FlatNode[]) {
  const checked = children.filter((child) => child.checked).length;
  return (
    (checked > 0 && checked < children.length) ||
    children.some((child) => child.partial)
  );
}
