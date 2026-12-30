import React, { FormEvent, useState } from "react";
import Button from "react-bootstrap/Button";
import Col from "react-bootstrap/Col";
import Form from "react-bootstrap/Form";
import Row from "react-bootstrap/Row";

import { CardDocument, useAppDispatch } from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import { setNotification } from "@/store/slices/toastsSlice";

import { useAddCardToProject } from "./useAddCardToProject";

export function AddCardToProjectForm({
  cardDocument,
}: {
  cardDocument: CardDocument;
}) {
  const dispatch = useAppDispatch();
  const addCardToProject = useAddCardToProject();
  const [quantity, setQuantity] = useState<number>(1);
  const handleAddToProject = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    addCardToProject(cardDocument, quantity);
    dispatch(
      setNotification([
        Math.random().toString(),
        {
          name: "Added to Project",
          message: `Added ${quantity} ${quantity > 1 ? "copies" : "copy"} of ${
            cardDocument.name
          } to your project!`,
          level: "info",
        },
      ])
    );
    setQuantity(1);
  };

  return (
    <Form onSubmit={handleAddToProject}>
      <Row className="g-0 pt-3">
        <Col lg={2} md={3}>
          <Form.Control
            type="number"
            pattern="[0-9]*"
            placeholder="1"
            min={1}
            value={quantity}
            alt="Quantity of card to add to project"
            onChange={(event) => {
              if (event.target.value) {
                setQuantity(parseInt(event.target.value));
              }
            }}
          />
        </Col>
        <Col lg={10} md={9}>
          <div className="d-grid gap-0">
            <Button variant="success" type="submit">
              <RightPaddedIcon bootstrapIconName="plus-circle" /> Add to Project
            </Button>
          </div>
        </Col>
      </Row>
    </Form>
  );
}
