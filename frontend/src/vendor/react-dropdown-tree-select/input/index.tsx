import React, { PureComponent } from "react";

import { getAriaLabel } from "../a11y";
import type { TextProps } from "../types";
import { debounce } from "../utils";

interface Props
  extends Pick<
    React.InputHTMLAttributes<HTMLInputElement>,
    "onFocus" | "onBlur" | "disabled" | "readOnly" | "onKeyDown"
  > {
  inputRef: React.Ref<HTMLInputElement>;
  texts?: TextProps;
  activeDescendant?: string;
  inlineSearchInput?: boolean;
  onInputChange: (value: string) => void;
}

class Input extends PureComponent<Props> {
  private delayedCallback = debounce(
    (e: React.ChangeEvent<HTMLInputElement>) =>
      this.props.onInputChange(e.target.value),
    300
  );

  handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.persist();
    this.delayedCallback(e);
  };

  render() {
    const {
      inputRef,
      texts = {},
      onFocus,
      onBlur,
      disabled,
      readOnly,
      onKeyDown,
      activeDescendant,
      inlineSearchInput,
    } = this.props;

    return (
      <input
        type="text"
        disabled={disabled}
        ref={inputRef}
        className="search"
        placeholder={
          inlineSearchInput
            ? texts.inlineSearchPlaceholder || "Search..."
            : texts.placeholder || "Choose..."
        }
        onKeyDown={onKeyDown}
        onChange={this.handleInputChange}
        onFocus={onFocus}
        onBlur={onBlur}
        readOnly={readOnly}
        aria-activedescendant={activeDescendant}
        aria-autocomplete={onKeyDown ? "list" : undefined}
        {...getAriaLabel(texts.label)}
      />
    );
  }
}

export default Input;
