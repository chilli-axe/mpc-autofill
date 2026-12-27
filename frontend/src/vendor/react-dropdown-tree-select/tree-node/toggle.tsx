import React, { PureComponent } from "react";

import type { ToggleExpanded } from "../types";

interface Props {
  id: string;
  expanded?: boolean;
  isLeaf: boolean;
  onNodeToggle: ToggleExpanded;
}

class Toggle extends PureComponent<Props> {
  onToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    this.props.onNodeToggle(this.props.id);
  };

  onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.keyCode === 32) {
      this.props.onNodeToggle(this.props.id);
      e.preventDefault();
    }
  };

  render() {
    const { expanded, isLeaf } = this.props;
    const toggleCx = [
      "toggle",
      expanded && "expanded",
      !expanded && "collapsed",
    ]
      .filter(Boolean)
      .join(" ");

    if (isLeaf) {
      return (
        <i
          role="button"
          tabIndex={-1}
          className={toggleCx}
          style={{ visibility: "hidden" }}
          aria-hidden
        />
      );
    }

    return (
      <i
        role="button"
        tabIndex={-1}
        className={toggleCx}
        onClick={this.onToggle}
        onKeyDown={this.onKeyDown}
        aria-hidden
      />
    );
  }
}

export default Toggle;
