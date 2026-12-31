import { getTagId } from "../tag";
import type {
  FlatNode,
  NodeLookup,
  NodeMap,
  ToggleChecked,
  ToggleExpanded,
} from "../types";
import nodeVisitor from "./nodeVisitor";

type Focus = FlatNode | undefined;
type NavAction = (typeof NavActions)[keyof typeof NavActions];

const Keys = {
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
  Enter: "Enter",
  Home: "Home",
  PageUp: "PageUp",
  End: "End",
  PageDown: "PageDown",
};

export const NavActions = {
  None: "None",
  FocusPrevious: "FocusPrevious",
  FocusNext: "FocusNext",
  FocusParent: "FocusParent",
  FocusFirst: "FocusFirst",
  FocusLast: "FocusLast",
  ToggleExpanded: "ToggleExpanded",
  ToggleChecked: "ToggleChecked",
} as const;

export const FocusActionNames = new Set<NavAction>([
  NavActions.FocusPrevious,
  NavActions.FocusNext,
  NavActions.FocusParent,
  NavActions.FocusFirst,
  NavActions.FocusLast,
]);

const validTriggerOpenKeys = [
  Keys.Up,
  Keys.Down,
  Keys.Home,
  Keys.PageUp,
  Keys.End,
  Keys.PageDown,
];
const validKeys = validTriggerOpenKeys.concat([
  Keys.Left,
  Keys.Right,
  Keys.Enter,
]);

const isValidKey = (key: string, isOpen: boolean) => {
  const keysToCheck = isOpen ? validKeys : validTriggerOpenKeys;
  return keysToCheck.indexOf(key) > -1;
};

const isFocusFirstEvent = (key: string, currentFocus: Focus) =>
  key === Keys.Home ||
  key === Keys.PageUp ||
  (!currentFocus && key === Keys.Down);
const isFocusLastEvent = (key: string, currentFocus: Focus) =>
  key === Keys.End ||
  key === Keys.PageDown ||
  (!currentFocus && key === Keys.Up);
const isReverseTraverseAction = (action: NavAction) =>
  action === NavActions.FocusPrevious || action === NavActions.FocusLast;
const isEdgeTraverseAction = (action: NavAction) =>
  action === NavActions.FocusFirst || action === NavActions.FocusLast;
const getLeftNavAction = (currentFocus: Focus, key: string) => {
  if (!currentFocus || key !== Keys.Left) return NavActions.None;

  if (currentFocus.expanded === true) {
    return NavActions.ToggleExpanded;
  }
  if (currentFocus._parent) {
    return NavActions.FocusParent;
  }

  return NavActions.None;
};

const getRightNavAction = (currentFocus: Focus, key: string) => {
  if (!currentFocus || !currentFocus._children || key !== Keys.Right) {
    return NavActions.None;
  }

  return currentFocus.expanded !== true
    ? NavActions.ToggleExpanded
    : NavActions.FocusNext;
};

const getRelativeAction = (currentFocus: Focus, key: string) => {
  if (!currentFocus) return NavActions.None;
  switch (key) {
    case Keys.Up:
      return NavActions.FocusPrevious;
    case Keys.Down:
      return NavActions.FocusNext;
    case Keys.Enter:
      return NavActions.ToggleChecked;
    default:
      return NavActions.None;
  }
};

const getAction = (currentFocus: Focus, key: string) => {
  let action;
  if (key === Keys.Left) {
    action = getLeftNavAction(currentFocus, key);
  } else if (key === Keys.Right) {
    action = getRightNavAction(currentFocus, key);
  } else if (isFocusFirstEvent(key, currentFocus)) {
    action = NavActions.FocusFirst;
  } else if (isFocusLastEvent(key, currentFocus)) {
    action = NavActions.FocusLast;
  } else {
    action = getRelativeAction(currentFocus, key);
  }
  return action;
};

const getParentFocus = (prevFocus: Focus, getNodeById: NodeLookup) =>
  prevFocus && prevFocus._parent ? getNodeById(prevFocus._parent) : prevFocus;

const getRelativeNeighborsFocus = (
  sortedNodes: FlatNode[],
  prevFocus: Focus
) => {
  const nextIndex = prevFocus ? sortedNodes.indexOf(prevFocus) + 1 : 0;
  if (nextIndex % sortedNodes.length === 0) {
    return sortedNodes[0];
  }
  return sortedNodes[nextIndex];
};

const getRelativeFocus = (
  sortedNodes: FlatNode[],
  prevFocus: Focus,
  action: NavAction
) => {
  if (!sortedNodes || sortedNodes.length === 0) {
    return prevFocus;
  }

  let focus = prevFocus;
  if (isEdgeTraverseAction(action)) {
    [focus] = sortedNodes;
  } else if (
    action === NavActions.FocusPrevious ||
    action === NavActions.FocusNext
  ) {
    focus = getRelativeNeighborsFocus(sortedNodes, prevFocus);
  }
  return focus;
};

const getNextFocus = (
  tree: NodeMap,
  prevFocus: Focus,
  action: NavAction,
  getNodeById: NodeLookup,
  markSubTreeOnNonExpanded: boolean
) => {
  if (action === NavActions.FocusParent) {
    return getParentFocus(prevFocus, getNodeById);
  }
  if (!FocusActionNames.has(action)) {
    return prevFocus;
  }

  let nodes = nodeVisitor.getVisibleNodes(
    tree,
    getNodeById,
    markSubTreeOnNonExpanded
  );
  if (isReverseTraverseAction(action)) {
    nodes = nodes.reverse();
  }

  return getRelativeFocus(nodes, prevFocus, action);
};

const getNextFocusAfterTagDelete = (
  deletedId: string,
  prevTags: FlatNode[],
  tags: FlatNode[],
  fallback: HTMLInputElement | null
) => {
  // Sets new focus to next tag or returns fallback
  let index = prevTags.findIndex((t) => t._id === deletedId);
  if (index < 0 || !tags.length) return fallback;

  index = tags.length > index ? index : tags.length - 1;
  const newFocusId = tags[index]._id;
  const focusNode = document.getElementById(getTagId(newFocusId));
  const button = focusNode?.firstElementChild;
  return button instanceof HTMLElement ? button : fallback;
};

const handleFocusNavigationkey = (
  tree: NodeMap,
  action: NavAction,
  prevFocus: Focus,
  getNodeById: NodeLookup,
  markSubTreeOnNonExpanded: boolean
) => {
  const newFocus = getNextFocus(
    tree,
    prevFocus,
    action,
    getNodeById,
    markSubTreeOnNonExpanded
  );
  adjustFocusedProps(prevFocus, newFocus);
  if (newFocus) {
    return newFocus._id;
  }
  return prevFocus && prevFocus._id;
};

const adjustFocusedProps = (prevFocus: Focus, newFocus: Focus) => {
  if (prevFocus && newFocus && prevFocus._id !== newFocus._id) {
    prevFocus._focused = false;
  }
  if (newFocus) {
    newFocus._focused = true;
  }
};

const handleToggleNavigationkey = (
  action: NavAction,
  prevFocus: FlatNode,
  readOnly: boolean | undefined,
  onToggleChecked: ToggleChecked,
  onToggleExpanded: ToggleExpanded
) => {
  if (
    action === NavActions.ToggleChecked &&
    !readOnly &&
    !(prevFocus.readOnly || prevFocus.disabled)
  ) {
    onToggleChecked(prevFocus._id, prevFocus.checked !== true);
  } else if (action === NavActions.ToggleExpanded) {
    onToggleExpanded(prevFocus._id);
  }
  return prevFocus && prevFocus._id;
};

const keyboardNavigation = {
  isValidKey,
  getAction,
  getNextFocus,
  getNextFocusAfterTagDelete,
  handleFocusNavigationkey,
  handleToggleNavigationkey,
  adjustFocusedProps,
};

export default keyboardNavigation;
