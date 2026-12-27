import styled from "@emotion/styled";
import Col from "react-bootstrap/Col";

interface OverflowColProps {
  heightDelta?: number;
  scrollable?: boolean;
}

export const OverflowCol = styled(Col, {
  shouldForwardProp: (prop) => prop !== "heightDelta" && prop !== "scrollable",
})<OverflowColProps>`
  position: relative;
  // define height twice - first as a fallback for older browser compatibility,
  // then using dvh to account for the ios address bar
  height: calc(100vh - ${(props) => props.heightDelta ?? 0}px);
  height: calc(100dvh - ${(props) => props.heightDelta ?? 0}px);
  overflow-y: ${(props) => (props.scrollable === false ? "hidden" : "scroll")};
  overscroll-behavior: none;
  scrollbar-width: thin;
`;
