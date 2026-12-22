import React from "react";
import Alert from "react-bootstrap/Alert";

import { Brackets, MakePlayingCards } from "@/common/constants";
import { useAppSelector } from "@/common/types";
import { bracket, imageSizeToMBString } from "@/common/utils";
import { Jumbotron } from "@/components/Jumbotron";
import { ViewSettings } from "@/features/viewSettings/ViewSettings";
import {
  selectProjectFileSize,
  selectProjectSize,
} from "@/store/slices/projectSlice";

export function ProjectStatus() {
  const projectSize = useAppSelector(selectProjectSize);
  const projectFileSize = useAppSelector(selectProjectFileSize);

  return projectSize > 0 ? (
    <Jumbotron variant="secondary">
      {projectSize >= Brackets[Brackets.length - 1] ? (
        <Alert variant="warning">
          You&apos;r project of <b>{projectSize}</b> card
          {projectSize !== 1 && "s"} will be split across multiple{" "}
          {MakePlayingCards} orders.
        </Alert>
      ) : (
        <p>
          Your project contains <b>{projectSize}</b> card
          {projectSize !== 1 && "s"}, belongs in the bracket of up to{" "}
          <b>{bracket(projectSize)}</b> cards, and is{" "}
          <b>{imageSizeToMBString(projectFileSize, 0)}</b> in total.
        </p>
      )}
      <ViewSettings />
    </Jumbotron>
  ) : null;
}
