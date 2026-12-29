import React from "react";

import { useAppDispatch, useAppSelector } from "@/common/types";
import {
  selectFrontsVisible,
  switchToBack,
  switchToFront,
} from "@/store/slices/viewSettingsSlice";

export function ViewSettings() {
  const fronts = useAppSelector(selectFrontsVisible);
  const dispatch = useAppDispatch();
  return (
    <div className="nav nav-underline" role="group" aria-label="Card faces">
      <button
        className="nav-link"
        aria-pressed={fronts}
        onClick={() => dispatch(switchToFront())}
      >
        Fronts
      </button>
      <button
        className="nav-link"
        aria-pressed={!fronts}
        onClick={() => dispatch(switchToBack())}
      >
        Backs
      </button>
    </div>
  );
}
