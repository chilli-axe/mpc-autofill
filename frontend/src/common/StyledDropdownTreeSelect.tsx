import styled from "@emotion/styled";

import DropdownTreeSelect from "@/vendor/react-dropdown-tree-select";

export const StyledDropdownTreeSelect = styled(DropdownTreeSelect)`
  .tag {
    color: black;
    background-color: #dddddd;
  }
  .tag-remove {
    color: #666666;
  }

  .dropdown-content {
    z-index: 2;
  }
  .dropdown-trigger {
    border-radius: 0.25rem;
    background-color: white;
  }
  .dropdown-content {
    border-radius: 0.25rem;
  }

  .search {
    background-color: white;
    color: black;
  }
  .search::placeholder {
    color: black;
  }
  .placeholder {
    color: gray;
  }

  .toggle {
    font: normal normal normal 12px/1 bootstrap-icons;
    top: 2px;
    left: 2px;
  }

  .toggle.collapsed::after {
    content: "\uF4FA";
  }

  .toggle.expanded::after {
    content: "\uF2E6";
  }

  color: black;

  .root {
    padding: 0;
    margin: 0;
  }
`;
