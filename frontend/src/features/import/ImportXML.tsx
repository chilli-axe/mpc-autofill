/**
 * This component is the XML-based entrypoint for cards into the project editor.
 * Projects which have been previously exported as XML can be re-uploaded through
 * this component and their cards will be added to the current project state.
 * A dropzone is exposed for the user to either drag-and-drop or select their file with.
 * The user will be prompted on whether they want to use their uploaded file's
 * finish settings (e.g. foil/nonfoil, the selected cardstock) or retain the project's
 * finish settings.
 */

import React, { useState } from "react";
import Button from "react-bootstrap/Button";
import Dropdown from "react-bootstrap/Dropdown";
import Modal from "react-bootstrap/Modal";
// @ts-ignore: https://github.com/arnthor3/react-bootstrap-toggle/issues/21
import Toggle from "react-bootstrap-toggle";

import {
  Back,
  Cardback,
  Cardstocks,
  Front,
  ProjectName,
  ToggleButtonHeight,
} from "@/common/constants";
import { TextFileDropzone } from "@/common/dropzone";
import { processSearchQuery } from "@/common/processing";
import { useAppDispatch, useAppSelector } from "@/common/types";
import { Cardstock, SlotProjectMembers } from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import { MakePlayingCardsLink } from "@/components/MakePlayingCardsLink";
import { setCardstock, setFoil } from "@/store/slices/finishSettingsSlice";
import { addMembers, selectProjectCardback } from "@/store/slices/projectSlice";

interface ImportXMLProps {
  onImportComplete?: () => void;
}

export function ImportXML({ onImportComplete }: ImportXMLProps) {
  const dispatch = useAppDispatch();
  const projectCardback = useAppSelector(selectProjectCardback);

  const [useXMLCardback, setUseXMLCardback] = useState<boolean>(true);
  const [useXMLFinishSettings, setUseXMLFinishSettings] =
    useState<boolean>(false);

  const parseXMLFile = (fileContents: string | ArrayBuffer | null) => {
    if (typeof fileContents !== "string") {
      alert("invalid CSV file uploaded");
      // TODO: error messaging to the user that they've uploaded an invalid file
      return;
    }

    // TODO: throw a user-visible error if the xml doc is malformed
    const parser = new DOMParser();
    const xmlDocument = parser.parseFromString(fileContents, "application/xml");
    const rootElement = xmlDocument.getElementsByTagName("order")[0];

    const detailsElement = rootElement.getElementsByTagName("details")[0];
    const stock = detailsElement.getElementsByTagName("stock")[0]?.textContent;
    const foil =
      detailsElement.getElementsByTagName("foil")[0]?.textContent === "true";
    const xmlCardback =
      rootElement.getElementsByTagName("cardback")[0]?.textContent ??
      projectCardback;

    const membersBySlot: Array<Omit<SlotProjectMembers, "id"> | undefined> = [];
    for (const face of [Front, Back]) {
      const cardElements = rootElement
        .getElementsByTagName(`${face}s`)[0]
        ?.getElementsByTagName("card");
      for (const cardElement of cardElements ?? []) {
        const slotsText =
          cardElement.getElementsByTagName("slots")[0]?.textContent;
        if (slotsText == null) {
          continue;
        }
        const searchQuery = processSearchQuery(
          cardElement.getElementsByTagName("query")[0].textContent ?? ""
        );
        const selectedImage =
          cardElement.getElementsByTagName("id")[0].textContent ?? undefined;
        for (const slotText of slotsText.split(",")) {
          const slot = parseInt(slotText);
          if (!Number.isInteger(slot) || slot < 0 || slot >= 2 ** 32 - 1) {
            alert("Invalid slot number in XML file");
            return;
          }
          const member = (membersBySlot[slot] ??= { front: null, back: null });
          member[face] = {
            query: searchQuery,
            selectedImage,
            selected: false,
          };

          if (face === Front && member.back == null) {
            member.back = {
              query: { query: null, cardType: Cardback },
              selectedImage: useXMLCardback ? xmlCardback : undefined,
              selected: false,
            };
          }
        }
      }
    }
    const members = Array.from(
      membersBySlot,
      (member) => member ?? { front: null, back: null }
    );
    dispatch(addMembers({ members }));

    if (
      useXMLFinishSettings &&
      stock != null &&
      Cardstocks.includes(stock as Cardstock) &&
      foil != null
    ) {
      dispatch(setCardstock(stock as Cardstock));
      dispatch(setFoil(foil));
    }

    onImportComplete?.();
  };

  return (
    <>
      <p>Upload an XML file of cards to add to the project.</p>
      <p>
        The {ProjectName} website can generate an XML file representing your
        project, and the {ProjectName} desktop tool which auto-fills your order
        into <MakePlayingCardsLink /> expects a file in this format.
      </p>
      <div className="px-0">
        <Toggle
          onClick={() => setUseXMLCardback(!useXMLCardback)}
          on="Use XML Cardback"
          onClassName="flex-centre"
          off="Use Project Cardback"
          offClassName="flex-centre"
          onstyle="success"
          offstyle="info"
          width={100 + "%"}
          size="md"
          height={ToggleButtonHeight + "px"}
          active={useXMLCardback}
        />
      </div>
      <div className="pt-3">
        <Toggle
          onClick={() => setUseXMLFinishSettings(!useXMLFinishSettings)}
          on="Use XML Finish Settings"
          onClassName="flex-centre"
          off="Retain Selected Finish Settings"
          offClassName="flex-centre"
          onstyle="success"
          offstyle="info"
          width={100 + "%"}
          size="md"
          height={ToggleButtonHeight + "px"}
          active={useXMLFinishSettings}
        />
      </div>
      <hr />
      <TextFileDropzone
        mimeTypes={{ "text/xml": [".xml"] }}
        fileUploadCallback={parseXMLFile}
        label="import-xml"
        disabled={false} // this importer has no DFC integration so there's no need to wait for anything
      />
    </>
  );
}

export function ImportXMLButton() {
  const [show, setShow] = useState<boolean>(false);

  return (
    <>
      <Dropdown.Item onClick={() => setShow(true)}>
        <RightPaddedIcon bootstrapIconName="file-code" /> XML
      </Dropdown.Item>
      <Modal
        scrollable
        show={show}
        onHide={() => setShow(false)}
        data-testid="import-xml"
      >
        <Modal.Header closeButton>
          <Modal.Title>Add Cards — XML</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <ImportXML onImportComplete={() => setShow(false)} />
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setShow(false)}>
            Close
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
