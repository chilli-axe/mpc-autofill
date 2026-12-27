import React, { PureComponent } from "react";

export const refUpdater =
  (checked = false) =>
  (input: HTMLInputElement | null) => {
    if (input) {
      input.checked = checked;
    }
  };

interface Props extends React.InputHTMLAttributes<HTMLInputElement> {
  name: string;
}

class RadioButton extends PureComponent<Props> {
  render() {
    const { name, checked, onChange, disabled, readOnly, ...rest } = this.props;

    const isDisabled = disabled || readOnly;

    return (
      <input
        type="radio"
        name={name}
        ref={refUpdater(checked)}
        onChange={onChange}
        disabled={isDisabled}
        {...rest}
      />
    );
  }
}

export default RadioButton;
