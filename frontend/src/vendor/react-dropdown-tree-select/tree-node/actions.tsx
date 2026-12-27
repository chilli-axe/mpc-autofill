import React, { PureComponent } from "react";

import type { ActionHandler, NodeAction } from "../types";
import Action from "./action";

interface Props {
  id: string;
  readOnly?: boolean;
  actions?: NodeAction[];
  onAction: ActionHandler;
}

class Actions extends PureComponent<Props> {
  render() {
    const { actions, id, ...rest } = this.props;

    if (!actions?.length) return null;

    return actions.map((a, idx) => {
      const actionId = a.id || `action-${idx}`;
      return (
        <Action
          key={actionId}
          {...rest}
          {...a}
          actionData={{ action: { ...a, id: actionId }, nodeId: id }}
        />
      );
    });
  }
}

export default Actions;
