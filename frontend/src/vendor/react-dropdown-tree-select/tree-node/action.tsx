import React, { PureComponent } from "react";

import type { ActionHandler, NodeAction } from "../types";

interface Props extends NodeAction {
  readOnly?: boolean;
  onAction: ActionHandler;
  actionData: { action: NodeAction; nodeId: string };
}

class Action extends PureComponent<Props> {
  handleClick = () => {
    const { onAction, actionData } = this.props;
    onAction(actionData.nodeId, actionData.action);
  };

  render() {
    const { title, className, text, readOnly } = this.props;

    return (
      <i
        title={title}
        className={className}
        onClick={!readOnly ? this.handleClick : undefined}
      >
        {text}
      </i>
    );
  }
}

export default Action;
