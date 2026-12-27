import React, { PureComponent } from "react";

import { getAriaLabel } from "../a11y";
import { getTagId } from "../tag";
import type { FlatNode, Mode, TextProps } from "../types";

interface Props {
  mode?: Mode;
  texts?: TextProps;
  showDropdown: boolean;
  clientId: string;
  tags: FlatNode[];
  tabIndex?: number;
  onTrigger: () => void;
  disabled?: boolean;
  readOnly?: boolean;
  children: React.ReactNode;
}

class Trigger extends PureComponent<Props> {
  getAriaAttributes = () => {
    const { mode, texts = {}, showDropdown, clientId, tags } = this.props;

    const triggerId = `${clientId}_trigger`;
    const labelledBy: string[] = [];
    let labelAttributes = getAriaLabel(texts.label);
    if (tags && tags.length) {
      if (labelAttributes["aria-label"]) {
        // Adds reference to self when having aria-label
        labelledBy.push(triggerId);
      }
      tags.forEach((t) => {
        labelledBy.push(getTagId(t._id));
      });
      labelAttributes = getAriaLabel(texts.label, labelledBy.join(" "));
    }

    const attributes: React.AnchorHTMLAttributes<HTMLAnchorElement> = {
      id: triggerId,
      role: "button",
      tabIndex: this.props.tabIndex,
      "aria-haspopup": mode === "simpleSelect" ? "listbox" : "tree",
      "aria-expanded": showDropdown ? "true" : "false",
      ...labelAttributes,
    };

    return attributes;
  };

  handleTrigger = (e: React.MouseEvent | React.KeyboardEvent) => {
    if ("key" in e) {
      if (
        !["Enter", " ", "ArrowDown"].includes(e.key) ||
        e.currentTarget !== document.activeElement
      )
        return;
      if (!this.props.showDropdown && e.key === " ") e.preventDefault();
    }
    this.props.onTrigger();
  };

  render() {
    const { disabled, readOnly, showDropdown } = this.props;

    const dropdownTriggerClassname = [
      "dropdown-trigger",
      "arrow",
      disabled && "disabled",
      readOnly && "readOnly",
      showDropdown && "top",
      !showDropdown && "bottom",
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <a
        className={dropdownTriggerClassname}
        onClick={!disabled ? this.handleTrigger : undefined}
        onKeyDown={!disabled ? this.handleTrigger : undefined}
        {...this.getAriaAttributes()}
      >
        {this.props.children}
      </a>
    );
  }
}

export default Trigger;
