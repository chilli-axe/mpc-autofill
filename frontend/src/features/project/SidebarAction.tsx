import styled from "@emotion/styled";
import React from "react";

import { Icon } from "@/components/icon";

const Action = styled.button`
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 10px 16px;
  border: 0;
  background: var(--bs-secondary);
  color: inherit;
  text-align: left;
  line-height: 1.3;
  font-weight: bold;

  & + & {
    border-top: 1px solid #ffffff25;
  }
  &:enabled:hover {
    background: color-mix(in srgb, var(--bs-secondary), white 7%);
  }
  &:focus-visible {
    outline: 2px solid var(--bs-primary);
    outline-offset: -2px;
  }
  .chevron {
    font-size: 13px;
  }
  &:disabled .chevron {
    visibility: hidden;
  }

  @media (max-width: 767px) {
    gap: 8px;
    padding-inline: 12px;
  }
  @media (max-width: 575px) {
    grid-template-columns: 30px minmax(0, 1fr);
    padding-inline: 8px;
    font-size: 0.9rem;
    .chevron {
      display: none;
    }
  }
`;

interface SidebarActionProps extends React.ComponentPropsWithoutRef<"button"> {
  icon: React.ReactNode;
  label: string;
  description?: string;
}

export function SidebarAction({
  icon,
  label,
  description,
  ...props
}: SidebarActionProps) {
  return (
    <Action type="button" {...props}>
      <span className="text-center fs-5" aria-hidden="true">
        {icon}
      </span>
      <span className="text-break">
        {label}
        {description && (
          <small className="d-block mt-1 fw-normal">{description}</small>
        )}
      </span>
      <span className="chevron" aria-hidden="true">
        <Icon bootstrapIconName="chevron-right" />
      </span>
    </Action>
  );
}
