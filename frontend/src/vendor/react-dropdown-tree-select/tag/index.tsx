import React, { PureComponent } from "react";

import type { RemoveTag } from "../types";

export const getTagId = (id: string) => `${id}_tag`;

interface Props {
  id: string;
  label: string;
  labelRemove?: string;
  readOnly?: boolean;
  disabled?: boolean;
  onDelete: RemoveTag;
}

class Tag extends PureComponent<Props> {
  handleClick = (e: React.MouseEvent | React.KeyboardEvent) => {
    const { id, onDelete } = this.props;
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    onDelete(id, "key" in e);
  };

  onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Backspace") {
      this.handleClick(e);
      e.preventDefault();
    }
  };

  onKeyUp = (e: React.KeyboardEvent) => {
    if (e.keyCode === 32 || ["Delete", "Enter"].indexOf(e.key) > -1) {
      this.handleClick(e);
      e.preventDefault();
    }
  };

  render() {
    const {
      id,
      label,
      labelRemove = "Remove",
      readOnly,
      disabled,
    } = this.props;

    const tagId = getTagId(id);
    const buttonId = `${id}_button`;
    const className = [
      "tag-remove",
      readOnly && "readOnly",
      disabled && "disabled",
    ]
      .filter(Boolean)
      .join(" ");
    const isDisabled = readOnly || disabled;

    return (
      <span className="tag" id={tagId} aria-label={label}>
        {label}
        <button
          id={buttonId}
          onClick={!isDisabled ? this.handleClick : undefined}
          onKeyDown={!isDisabled ? this.onKeyDown : undefined}
          onKeyUp={!isDisabled ? this.onKeyUp : undefined}
          className={className}
          type="button"
          aria-label={labelRemove}
          aria-labelledby={`${buttonId} ${tagId}`}
          aria-disabled={isDisabled}
        >
          x
        </button>
      </span>
    );
  }
}

export default Tag;
