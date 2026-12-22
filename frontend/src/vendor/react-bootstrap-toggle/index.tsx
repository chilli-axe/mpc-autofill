// Adapted from arnthor3/react-bootstrap-toggle 2.3.2 (ISC).
import type { CSSProperties } from "react";
import type { ButtonVariant } from "react-bootstrap/types";

import { ToggleButtonHeight } from "@/common/constants";

interface ToggleProps {
  active: boolean;
  onChange: (active: boolean) => void;
  on?: string;
  off?: string;
  onVariant?: ButtonVariant;
  offVariant?: ButtonVariant;
  width?: CSSProperties["width"];
  disabled?: boolean;
}

export function Toggle({
  active,
  onChange,
  on = "On",
  off = "Off",
  onVariant = "success",
  offVariant = "info",
  width = "100%",
  disabled = false,
}: ToggleProps) {
  return (
    <button
      type="button"
      className={`btn toggle btn-${active ? onVariant : offVariant}`}
      style={{ width, height: ToggleButtonHeight }}
      aria-pressed={active}
      disabled={disabled}
      onClick={() => onChange(!active)}
    >
      <span className="toggle-group">
        <span className={`btn toggle-on btn-${onVariant}`}>{on}</span>
        <span className={`btn toggle-off btn-${offVariant}`}>{off}</span>
        <span className="toggle-handle btn" />
      </span>
    </button>
  );
}
