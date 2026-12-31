import React, { PureComponent } from "react";

import Checkbox from "../checkbox";
import RadioButton from "../radio";
import type { TreeNode, TreeOptions } from "../types";

interface Props
  extends
    Pick<
      TreeOptions,
      "mode" | "clientId" | "onCheckboxChange" | "showPartiallySelected"
    >,
    Pick<
      TreeNode,
      | "label"
      | "title"
      | "checked"
      | "disabled"
      | "value"
      | "partial"
      | "readOnly"
    > {
  id: string;
}

class NodeLabel extends PureComponent<Props> {
  handleCheckboxChange = (
    e: React.ChangeEvent<HTMLInputElement> | React.MouseEvent<HTMLSpanElement>
  ) => {
    const { mode, id, onCheckboxChange } = this.props;

    if (mode === "simpleSelect" || mode === "radioSelect") {
      onCheckboxChange(id, true);
    } else if (e.currentTarget instanceof HTMLInputElement) {
      onCheckboxChange(id, e.currentTarget.checked);
    }
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
  };

  render() {
    const { mode, title, label, id, partial, checked } = this.props;
    const { value, disabled, showPartiallySelected, readOnly, clientId } =
      this.props;
    const nodeLabelProps: React.HTMLAttributes<HTMLSpanElement> = {
      className: "node-label",
    };

    // in case of simple select mode, there is no checkbox, so we need to handle the click via the node label
    // but not if the control is in readOnly or disabled state
    const shouldRegisterClickHandler =
      mode === "simpleSelect" && !readOnly && !disabled;

    if (shouldRegisterClickHandler) {
      nodeLabelProps.onClick = this.handleCheckboxChange;
    }

    const sharedProps = {
      id,
      value,
      checked,
      disabled,
      readOnly,
      tabIndex: -1,
    };
    const className = [
      "checkbox-item",
      mode === "simpleSelect" && "simple-select",
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <label title={title || label} htmlFor={id}>
        {mode === "radioSelect" ? (
          <RadioButton
            name={clientId}
            className="radio-item"
            onChange={this.handleCheckboxChange}
            {...sharedProps}
          />
        ) : (
          <Checkbox
            name={id}
            className={className}
            indeterminate={showPartiallySelected && partial}
            onChange={this.handleCheckboxChange}
            {...sharedProps}
          />
        )}
        <span {...nodeLabelProps}>{label}</span>
      </label>
    );
  }
}

export default NodeLabel;
