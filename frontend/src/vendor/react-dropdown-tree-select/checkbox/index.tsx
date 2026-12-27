import React, { PureComponent } from "react";

export const refUpdater =
  ({ checked = false, indeterminate = false }: Props) =>
  (input: HTMLInputElement | null) => {
    if (input) {
      input.checked = checked;
      input.indeterminate = indeterminate;
    }
  };

interface Props extends React.InputHTMLAttributes<HTMLInputElement> {
  indeterminate?: boolean;
}

class Checkbox extends PureComponent<Props> {
  render() {
    const {
      checked,
      indeterminate = false,
      onChange,
      disabled,
      readOnly,
      ...rest
    } = this.props;

    const isDisabled = disabled || readOnly;

    return (
      <input
        type="checkbox"
        ref={refUpdater({ checked, indeterminate })}
        onChange={onChange}
        disabled={isDisabled}
        {...rest}
      />
    );
  }
}

export default Checkbox;
