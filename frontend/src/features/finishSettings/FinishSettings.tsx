/**
 * A component to the finish settings to configure in MakePlayingCards.
 * At time of writing, this involves choosing from five cardstocks and whether your cards should be foil.
 */

import React from "react";
import Col from "react-bootstrap/Col";
import Form from "react-bootstrap/Form";

import {
  CardstockFoilCompatibility,
  Cardstocks,
  ToggleButtonHeight,
} from "@/common/constants";
import { useAppDispatch, useAppSelector } from "@/common/types";
import { Cardstock } from "@/common/types";
import {
  selectFinishSettings,
  setCardstock,
  toggleFoil,
} from "@/store/slices/finishSettingsSlice";
import { Toggle } from "@/vendor/react-bootstrap-toggle";

export function FinishSettings() {
  //# region queries and hooks

  const dispatch = useAppDispatch();
  const finishSettings = useAppSelector(selectFinishSettings);

  //# endregion

  //# region callbacks

  const handleSelectFinish: React.ChangeEventHandler<HTMLSelectElement> = (
    value
  ) => dispatch(setCardstock(value.target.value as Cardstock));

  //# endregion

  //# region computed constants

  const toggleFoilDisabled =
    !CardstockFoilCompatibility[finishSettings.cardstock];

  //# endregion

  return (
    <>
      <Col lg={8} md={12} sm={12} xs={12}>
        <Form.Group>
          <Form.Select
            value={finishSettings.cardstock}
            style={{ height: ToggleButtonHeight + "px" }}
            onChange={handleSelectFinish}
          >
            {Cardstocks.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Form.Select>
        </Form.Group>
      </Col>
      <Col lg={4} md={12} sm={12} xs={12}>
        <Toggle
          onChange={() => dispatch(toggleFoil())}
          on="Foil"
          off="Non-Foil"
          active={finishSettings.foil}
          disabled={toggleFoilDisabled}
        />
      </Col>
    </>
  );
}
