// Adapted from dowjones/react-dropdown-tree-select 2.8.0 (MIT).
/*!
 * React Dropdown Tree Select
 * A lightweight, fast and highly customizable tree select component.
 * Hrusikesh Panda <hrusikesh.panda@dowjones.com>
 * Copyright (c) 2017 Dow Jones, Inc. <support@dowjones.com> (http://dowjones.com)
 * license MIT
 * see https://github.com/dowjones/react-dropdown-tree-select
 */

import React, { Component } from "react";

import { getAriaLabel } from "./a11y";
import Input from "./input";
import Tags from "./tags";
import Tree, { getVisibleRows } from "./tree";
import TreeManager from "./tree-manager";
import keyboardNavigation from "./tree-manager/keyboardNavigation";
import Trigger from "./trigger";
import type {
  DropdownTreeSelectProps,
  DropdownTreeSelectState,
  FlatNode,
  NodeAction,
} from "./types";
import { clientIdGenerator, isOutsideClick } from "./utils";

export type {
  DropdownTreeSelectProps,
  DropdownTreeSelectState,
  Mode,
  NodeAction,
  NodeDataSet,
  ShowDropdownState,
  TextProps,
  TreeData,
  TreeNode,
  TreeNodeProps,
} from "./types";

class DropdownTreeSelect extends Component<
  DropdownTreeSelectProps,
  DropdownTreeSelectState
> {
  private clientId: string;
  private treeManager: TreeManager;
  node: HTMLDivElement | null = null;
  searchInput: HTMLInputElement | null = null;
  keepDropdownActive = false;

  constructor(props: DropdownTreeSelectProps) {
    super(props);
    this.clientId = props.id || clientIdGenerator.get(this);
    this.treeManager = new TreeManager({
      ...props,
      rootPrefixId: this.clientId,
    });
    this.state = {
      searchTerm: "",
      allNodesHidden: false,
      showDropdown:
        props.showDropdown === "initial" || props.showDropdown === "always",
      ...this.treeManager.getTreeAndTags(),
    };
  }

  componentDidUpdate(prevProps: DropdownTreeSelectProps) {
    const { props } = this;
    if (
      props.data === prevProps.data &&
      props.mode === prevProps.mode &&
      props.showPartiallySelected === prevProps.showPartiallySelected &&
      props.searchPredicate === prevProps.searchPredicate &&
      props.keepTreeOnSearch === prevProps.keepTreeOnSearch &&
      props.keepChildrenOnSearch === prevProps.keepChildrenOnSearch &&
      props.showDropdown === prevProps.showDropdown
    ) {
      return;
    }

    this.treeManager = new TreeManager({
      ...props,
      rootPrefixId: this.clientId,
    });
    const { currentFocus, searchTerm, showDropdown } = this.state;
    const focused = currentFocus && this.treeManager.tree.get(currentFocus);
    if (focused) focused._focused = true;
    this.setState({
      showDropdown:
        props.showDropdown === "initial" ||
        props.showDropdown === "always" ||
        showDropdown,
      tags: this.treeManager.tags,
      ...this.getSearchResults(searchTerm),
    });
  }

  resetSearchState = () => {
    // clear the search criteria and avoid react controlled/uncontrolled warning
    if (this.searchInput) {
      this.searchInput.value = "";
    }

    return {
      ...this.getSearchResults(""),
      searchTerm: "",
    };
  };

  componentWillUnmount() {
    document.removeEventListener("click", this.handleOutsideClick, true);
  }

  handleClick = (callback?: () => void) => {
    this.setState((prevState) => {
      // keep dropdown active when typing in search box
      const showDropdown =
        this.props.showDropdown === "always" ||
        this.keepDropdownActive ||
        !prevState.showDropdown;

      // register event listeners only if there is a state change
      if (showDropdown !== prevState.showDropdown) {
        if (showDropdown) {
          document.addEventListener("click", this.handleOutsideClick, true);
        } else {
          document.removeEventListener("click", this.handleOutsideClick, true);
        }
      }

      if (showDropdown) this.props.onFocus?.();
      else this.props.onBlur?.();

      return {
        ...prevState,
        showDropdown,
        ...(showDropdown ? {} : this.resetSearchState()),
      };
    }, callback);
  };

  handleOutsideClick = (e: MouseEvent) => {
    if (this.props.showDropdown === "always" || !isOutsideClick(e, this.node)) {
      return;
    }

    this.handleClick();
  };

  getSearchResults(searchTerm: string) {
    const { keepTreeOnSearch, keepChildrenOnSearch } = this.props;
    return searchTerm
      ? this.treeManager.filterTree(
          searchTerm,
          keepTreeOnSearch,
          keepChildrenOnSearch
        )
      : { tree: this.treeManager.restoreNodes(), allNodesHidden: false };
  }

  onInputChange = (searchTerm: string) => {
    if (searchTerm === this.state.searchTerm) return;
    const focused =
      this.state.currentFocus &&
      this.treeManager.tree.get(this.state.currentFocus);
    if (focused) focused._focused = false;
    this.setState({
      ...this.getSearchResults(searchTerm),
      searchTerm,
      currentFocus: undefined,
    });
  };

  onTagRemove = (id: string, isKeyboardEvent: boolean) => {
    const { tags: prevTags } = this.state;
    this.onCheckboxChange(id, false, (tags) => {
      if (!isKeyboardEvent) return;

      keyboardNavigation
        .getNextFocusAfterTagDelete(id, prevTags, tags, this.searchInput)
        ?.focus();
    });
  };

  onNodeToggle = (id: string) => {
    this.treeManager.toggleNodeExpandState(id);
    const tree = this.state.searchTerm
      ? this.treeManager.matchTree
      : this.treeManager.tree;
    this.setState({ tree });
    this.props.onNodeToggle?.(this.treeManager.getNodeById(id));
  };

  onCheckboxChange = (
    id: string,
    checked: boolean,
    callback?: (tags: FlatNode[]) => void
  ) => {
    const { mode, keepOpenOnSelect, clearSearchOnChange } = this.props;
    const { currentFocus, searchTerm } = this.state;
    this.treeManager.setNodeCheckedState(id, checked);
    let tags = this.treeManager.tags;
    const isSingleSelect = mode === "simpleSelect" || mode === "radioSelect";
    const showDropdown =
      isSingleSelect && !keepOpenOnSelect ? false : this.state.showDropdown;
    const currentFocusNode = currentFocus
      ? this.treeManager.tree.get(currentFocus)
      : undefined;
    const node = this.treeManager.getNodeById(id);

    if (!tags.length) {
      this.treeManager.restoreDefaultValues();
      tags = this.treeManager.tags;
    }

    const tree = searchTerm
      ? this.treeManager.matchTree
      : this.treeManager.tree;
    const nextState = {
      tree,
      tags,
      showDropdown,
      currentFocus: id,
    };

    if ((isSingleSelect && !showDropdown) || clearSearchOnChange) {
      Object.assign(nextState, this.resetSearchState());
    }

    if (isSingleSelect && !showDropdown) {
      document.removeEventListener("click", this.handleOutsideClick, true);
    }

    keyboardNavigation.adjustFocusedProps(currentFocusNode, node);
    this.setState(nextState, () => {
      callback?.(tags);
    });
    this.props.onChange?.(node, tags);
  };

  onAction = (nodeId: string, action: NodeAction) => {
    this.props.onAction?.(this.treeManager.getNodeById(nodeId), action);
  };

  onInputFocus = () => {
    this.keepDropdownActive = true;
  };

  onInputBlur = () => {
    this.keepDropdownActive = false;
  };

  onTrigger = () => {
    this.handleClick(() => {
      // If the dropdown is shown after key press, focus the input
      if (this.state.showDropdown) {
        this.searchInput?.focus();
      }
    });
  };

  onKeyboardKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const { readOnly, mode, disablePoppingOnBackspace } = this.props;
    const { showDropdown, tags, searchTerm, currentFocus } = this.state;
    const tm = this.treeManager;
    const tree = searchTerm ? tm.matchTree : tm.tree;

    if (
      !showDropdown &&
      (keyboardNavigation.isValidKey(e.key, false) || /^\w$/i.test(e.key))
    ) {
      // Triggers open of dropdown and retriggers event
      e.persist();
      this.handleClick(() => this.onKeyboardKeyDown(e));
      if (/\w/i.test(e.key)) return;
    } else if (showDropdown && keyboardNavigation.isValidKey(e.key, true)) {
      const newFocus = tm.handleNavigationKey(
        currentFocus,
        tree,
        e.key,
        readOnly,
        !searchTerm,
        this.onCheckboxChange,
        this.onNodeToggle
      );
      if (newFocus !== currentFocus) {
        this.setState({ currentFocus: newFocus });
      }
    } else if (showDropdown && ["Escape", "Tab"].indexOf(e.key) > -1) {
      if (mode === "simpleSelect" && currentFocus && tree.has(currentFocus)) {
        this.onCheckboxChange(currentFocus, true);
      } else {
        // Triggers close
        this.keepDropdownActive = false;
        this.handleClick();
      }
      return;
    } else if (
      !disablePoppingOnBackspace &&
      e.key === "Backspace" &&
      tags.length &&
      this.searchInput?.value.length === 0
    ) {
      const lastTag = tags[tags.length - 1];
      this.onCheckboxChange(lastTag._id, false);
    } else {
      return;
    }
    e.preventDefault();
  };

  getAriaAttributes = () => {
    const { mode, texts = {} } = this.props;

    if (mode !== "radioSelect") return {};

    return {
      role: "radiogroup",
      ...getAriaLabel(texts.label),
    };
  };

  render() {
    const {
      disabled,
      readOnly,
      mode,
      texts = {},
      inlineSearchInput = false,
      tabIndex = 0,
    } = this.props;
    const { showDropdown, currentFocus, tags, searchTerm } = this.state;

    const rows = showDropdown
      ? getVisibleRows(this.state.tree, !!searchTerm)
      : [];
    const activeIndex = currentFocus
      ? rows.findIndex((node) => node._id === currentFocus)
      : -1;

    const commonProps = {
      disabled,
      readOnly,
      texts,
      mode,
      clientId: this.clientId,
    };

    const searchInput = (
      <Input
        activeDescendant={activeIndex >= 0 ? `${currentFocus}_li` : undefined}
        inputRef={(el) => {
          this.searchInput = el;
        }}
        onInputChange={this.onInputChange}
        onFocus={this.onInputFocus}
        onBlur={this.onInputBlur}
        onKeyDown={this.onKeyboardKeyDown}
        {...commonProps}
        inlineSearchInput={inlineSearchInput}
      />
    );
    return (
      <div
        id={this.clientId}
        className={[
          this.props.className && this.props.className,
          "react-dropdown-tree-select",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div
          ref={(node) => {
            this.node = node;
          }}
          className={[
            "dropdown",
            mode === "simpleSelect" && "simple-select",
            mode === "radioSelect" && "radio-select",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <Trigger
            onTrigger={this.onTrigger}
            showDropdown={showDropdown}
            {...commonProps}
            tags={tags}
            tabIndex={tabIndex}
          >
            <Tags tags={tags} onTagRemove={this.onTagRemove} {...commonProps}>
              {!inlineSearchInput && searchInput}
            </Tags>
          </Trigger>
          {showDropdown && (
            <div className="dropdown-content" {...this.getAriaAttributes()}>
              {inlineSearchInput && searchInput}
              {this.state.allNodesHidden ? (
                <span className="no-matches">
                  {texts.noMatches || "No matches found"}
                </span>
              ) : (
                <Tree
                  rows={rows}
                  activeIndex={activeIndex}
                  mode={mode}
                  readOnly={readOnly}
                  clientId={this.clientId}
                  keepTreeOnSearch={this.props.keepTreeOnSearch}
                  keepChildrenOnSearch={this.props.keepChildrenOnSearch}
                  searchTerm={searchTerm}
                  onAction={this.onAction}
                  onCheckboxChange={this.onCheckboxChange}
                  onNodeToggle={this.onNodeToggle}
                  showPartiallySelected={this.props.showPartiallySelected}
                />
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
}

export default DropdownTreeSelect;
