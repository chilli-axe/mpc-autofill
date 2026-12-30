import Modal from "react-bootstrap/Modal";

import { useAppSelector } from "@/common/types";
import { Spinner, useLoadingIndicator } from "@/components/Spinner";

export function CardLoadingModal() {
  const loading = useAppSelector(
    (state) => state.searchResults.status === "loading"
  );
  const show = useLoadingIndicator(loading);

  return (
    <Modal scrollable show={show} centered>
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
