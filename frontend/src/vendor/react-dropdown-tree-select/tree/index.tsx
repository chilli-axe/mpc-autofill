import React, { Component } from "react";
import InfiniteScroll from "react-infinite-scroll-component";

import TreeNode from "../tree-node";
import type { FlatNode, NodeMap, TreeOptions } from "../types";

interface Props extends TreeOptions {
  data: NodeMap;
  pageSize: number;
  activeDescendant?: string;
}

interface State {
  items: React.ReactElement[];
  scrollableTarget?: HTMLElement | null;
}

class Tree extends Component<Props, State> {
  static defaultProps = {
    pageSize: 100,
  };

  private currentPage: number;
  private totalPages = 0;
  private allVisibleNodes: React.ReactElement[] = [];
  private node: HTMLUListElement | null = null;
  constructor(props: Props) {
    super(props);

    this.currentPage = 1;
    this.computeInstanceProps(props, true);

    this.state = {
      items: this.allVisibleNodes.slice(0, this.props.pageSize),
    };
  }

  UNSAFE_componentWillReceiveProps = (nextProps: Props) => {
    const { activeDescendant } = nextProps;
    const hasSameActiveDescendant =
      activeDescendant === this.props.activeDescendant;
    this.computeInstanceProps(nextProps, !hasSameActiveDescendant);
    this.setState({
      items: this.allVisibleNodes.slice(
        0,
        this.currentPage * this.props.pageSize
      ),
    });
  };

  componentDidMount = () => {
    this.setState({ scrollableTarget: this.node?.parentElement });
  };

  computeInstanceProps = (props: Props, checkActiveDescendant: boolean) => {
    this.allVisibleNodes = this.getNodes(props);
    this.totalPages = Math.ceil(
      this.allVisibleNodes.length / this.props.pageSize
    );
    if (checkActiveDescendant && props.activeDescendant) {
      const currentId = props.activeDescendant.replace(/_li$/, "");
      let focusIndex =
        this.allVisibleNodes.findIndex((n) => n.key === currentId) + 1;
      this.currentPage =
        focusIndex > 0 ? Math.ceil(focusIndex / this.props.pageSize) : 1;
    }
  };

  shouldRenderNode = (node: FlatNode, props: Props) => {
    const { data, searchModeOn } = props;
    const { expanded, _parent } = node;
    if (searchModeOn || expanded) return true;

    const parent = _parent && data.get(_parent);
    // if it has a parent, then check parent's state.
    // otherwise root nodes are always rendered
    return !parent || parent.expanded;
  };

  getNodes = (props: Props) => {
    const {
      data,
      keepTreeOnSearch,
      keepChildrenOnSearch,
      searchModeOn,
      mode,
      showPartiallySelected,
      readOnly,
      onAction,

      onCheckboxChange,
      onNodeToggle,
      activeDescendant,
      clientId,
    } = props;
    const items: React.ReactElement[] = [];
    data.forEach((node) => {
      if (this.shouldRenderNode(node, props)) {
        items.push(
          <TreeNode
            keepTreeOnSearch={keepTreeOnSearch}
            keepChildrenOnSearch={keepChildrenOnSearch}
            key={node._id}
            {...node}
            searchModeOn={searchModeOn}
            onCheckboxChange={onCheckboxChange}
            onNodeToggle={onNodeToggle}
            onAction={onAction}
            mode={mode}
            showPartiallySelected={showPartiallySelected}
            readOnly={readOnly}
            clientId={clientId}
            activeDescendant={activeDescendant}
          />
        );
      }
    });
    return items;
  };

  hasMore = () => this.currentPage < this.totalPages;

  loadMore = () => {
    this.currentPage = this.currentPage + 1;
    const nextItems = this.allVisibleNodes.slice(
      0,
      this.currentPage * this.props.pageSize
    );
    this.setState({ items: nextItems });
  };

  setNodeRef = (node: HTMLUListElement | null) => {
    this.node = node;
  };

  getAriaAttributes = () => {
    const { mode } = this.props;

    const attributes = {
      /* https://www.w3.org/TR/wai-aria-1.1/#select
       * https://www.w3.org/TR/wai-aria-1.1/#tree */
      role: mode === "simpleSelect" ? "listbox" : "tree",
      "aria-multiselectable": /multiSelect|hierarchical/.test(mode ?? ""),
    };

    return attributes;
  };

  render() {
    const { searchModeOn } = this.props;

    return (
      <ul
        className={`root ${searchModeOn ? "searchModeOn" : ""}`}
        ref={this.setNodeRef}
        {...this.getAriaAttributes()}
      >
        {this.state.scrollableTarget && (
          <InfiniteScroll
            dataLength={this.state.items.length}
            next={this.loadMore}
            hasMore={this.hasMore()}
            loader={<span className="searchLoader">Loading...</span>}
            scrollableTarget={this.state.scrollableTarget}
          >
            {this.state.items}
          </InfiniteScroll>
        )}
      </ul>
    );
  }
}

export default Tree;
