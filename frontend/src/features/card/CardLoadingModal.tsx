import { useEffect, useRef, useState } from "react";
import Modal from "react-bootstrap/Modal";

import { useAppSelector } from "@/common/types";
import { Spinner } from "@/components/Spinner";

const showDelayMS = 500;
const minimumVisibleMS = 500;

export function CardLoadingModal() {
  const loading = useAppSelector(
    (state) => state.searchResults.status === "loading"
  );
  const [show, setShow] = useState(false);
  const hideAfter = useRef(0);

  useEffect(() => {
    if (loading === show) return;
    const delay = loading
      ? showDelayMS
      : Math.max(0, hideAfter.current - performance.now());
    const timer = setTimeout(() => setShow(loading), delay);
    return () => clearTimeout(timer);
  }, [loading, show]);

  return (
    <Modal
      scrollable
      show={show}
      centered
      onShow={() => {
        hideAfter.current = performance.now() + minimumVisibleMS;
      }}
    >
      <Modal.Header>
        <Modal.Title
          style={{ textAlign: "center", userSelect: "none" }}
          className="w-100"
        >
          Loading your cards...
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <Spinner />
      </Modal.Body>
    </Modal>
  );
}
