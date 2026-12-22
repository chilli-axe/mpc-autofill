/**
 * A component to control how Cards in the editor are displayed.
 * At time of writing, this is a simple toggle to choose which face of the cards is shown - front or back.
 */

import React from "react";

import { useAppDispatch, useAppSelector } from "@/common/types";
import {
  selectFrontsVisible,
  toggleFaces,
} from "@/store/slices/viewSettingsSlice";
import { Toggle } from "@/vendor/react-bootstrap-toggle";

export function ViewSettings() {
  const frontsVisible = useAppSelector(selectFrontsVisible);
  const dispatch = useAppDispatch();
  return (
    <Toggle
      onChange={() => dispatch(toggleFaces())}
      on="Switch to Backs"
      off="Switch to Fronts"
      onVariant="info"
      active={frontsVisible}
    />
  );
}
