import React, { PureComponent } from "react";

import type { FlatNode, TreeOptions } from "../types";
import { getDataset } from "../utils";
import Actions from "./actions";
import NodeLabel from "./node-label";
import Toggle from "./toggle";

const isLeaf = (children?: string[]) => !children?.length;

const getNodeCx = (props: Props) => {
  const {
    keepTreeOnSearch,
    keepChildrenOnSearch,
    _children,
    matchInChildren,
    matchInParent,
    disabled,
    partial,
    hide,
    className,
    showPartiallySelected,
    readOnly,
    checked,
    _focused: focused,
  } = props;

  return [
    "node",
    isLeaf(_children) && "leaf",
    !isLeaf(_children) && "tree",
    disabled && "disabled",
    hide && "hide",
    keepTreeOnSearch && matchInChildren && "match-in-children",
    keepTreeOnSearch &&
      keepChildrenOnSearch &&
      matchInParent &&
      "match-in-parent",
    showPartiallySelected && partial && "partial",
    readOnly && "readOnly",
    checked && "checked",
    focused && "focused",
    className,
  ]
    .filter(Boolean)
    .join(" ");
};

interface Props extends FlatNode, TreeOptions {
  searchModeOn: boolean;
  rowIndex: number;
  rowStart: number;
  measureElement: React.RefCallback<HTMLLIElement>;
}

class TreeNode extends PureComponent<Props> {
  getAriaAttributes = () => {
    const {
      _children,
      _depth,
      checked,
      disabled,
      expanded,
      readOnly,
      mode,
      partial,
    } = this.props;
    const attributes: React.HTMLAttributes<HTMLLIElement> = {};

    attributes.role = mode === "simpleSelect" ? "option" : "treeitem";
    attributes["aria-disabled"] = disabled || readOnly;
    attributes["aria-selected"] = checked;
    if (mode !== "simpleSelect") {
      attributes["aria-checked"] = partial ? "mixed" : checked;
      attributes["aria-level"] = (_depth || 0) + 1;
      attributes["aria-expanded"] = _children && (expanded ? "true" : "false");
    }
    return attributes;
  };

  render() {
    const {
      mode,
      keepTreeOnSearch,
      _id,
      _children,
      dataset,
      _depth,
      expanded,
      title,
      label,
      partial,
      checked,
      value,
      disabled,
      actions,
      onAction,
      searchModeOn,
      onNodeToggle,
      onCheckboxChange,
      showPartiallySelected,
      readOnly,
      clientId,
    } = this.props;
    const liCx = getNodeCx(this.props);
    const style =
      keepTreeOnSearch || !searchModeOn
        ? { paddingLeft: `${(_depth || 0) * 20}px` }
        : {};

    const liId = `${_id}_li`;

    return (
      <li
        className={liCx}
        ref={this.props.measureElement}
        data-index={this.props.rowIndex}
        style={{ ...style, transform: `translateY(${this.props.rowStart}px)` }}
        id={liId}
        {...getDataset(dataset)}
        {...this.getAriaAttributes()}
      >
        <Toggle
          isLeaf={isLeaf(_children)}
          expanded={expanded}
          id={_id}
          onNodeToggle={onNodeToggle}
        />
        <NodeLabel
          title={title}
          label={label}
          id={_id}
          partial={partial}
          checked={checked}
          value={value}
          disabled={disabled}
          mode={mode}
          onCheckboxChange={onCheckboxChange}
          showPartiallySelected={showPartiallySelected}
          readOnly={readOnly}
          clientId={clientId}
        />
        <Actions
          actions={actions}
          onAction={onAction}
          id={_id}
          readOnly={readOnly}
        />
      </li>
    );
  }
}

export default TreeNode;
