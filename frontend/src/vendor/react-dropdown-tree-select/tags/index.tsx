import React, { PureComponent } from "react";

import Tag from "../tag";
import type { FlatNode, RemoveTag, TextProps } from "../types";
import { getDataset } from "../utils";

const getTags = (
  tags: FlatNode[],
  onDelete: RemoveTag,
  readOnly?: boolean,
  disabled?: boolean,
  labelRemove?: string
) =>
  tags.map((tag) => {
    const { _id, label, tagClassName, dataset, tagLabel } = tag;
    return (
      <li
        className={["tag-item", tagClassName].filter(Boolean).join(" ")}
        key={`tag-item-${_id}`}
        {...getDataset(dataset)}
      >
        <Tag
          label={tagLabel || label}
          id={_id}
          onDelete={onDelete}
          readOnly={readOnly}
          disabled={disabled || tag.disabled}
          labelRemove={labelRemove}
        />
      </li>
    );
  });

interface Props {
  tags: FlatNode[];
  onTagRemove: RemoveTag;
  texts?: TextProps;
  disabled?: boolean;
  readOnly?: boolean;
  children: React.ReactNode;
}

class Tags extends PureComponent<Props> {
  render() {
    const {
      tags,
      onTagRemove,
      texts = {},
      disabled,
      readOnly,
      children,
    } = this.props;
    const lastItem = children || (
      <span className="placeholder">{texts.placeholder || "Choose..."}</span>
    );

    return (
      <ul className="tag-list">
        {getTags(tags, onTagRemove, readOnly, disabled, texts.labelRemove)}
        <li className="tag-item">{lastItem}</li>
      </ul>
    );
  }
}

export default Tags;
