/**
 * This component represents the complete MPC Autofill project editor, ready to
 * drop into a page (as the only component). Must be wrapped with a Redux provider.
 */

import styled from "@emotion/styled";
import { useEffect, useState } from "react";
import { Accordion } from "react-bootstrap";
import Button from "react-bootstrap/Button";
import Col from "react-bootstrap/Col";
import Row from "react-bootstrap/Row";

import { ContentMaxWidth } from "@/common/constants";
import { useAppSelector } from "@/common/types";
import { Ribbon } from "@/components/Ribbon";
import { SelectedImagesRibbon } from "@/features/bulkManagement/SelectedImagesRibbon";
import { CardGrid } from "@/features/card/CardGrid";
import { CommonCardback } from "@/features/card/CommonCardback";
import { Export } from "@/features/export/Export";
import { FinishedMyProject } from "@/features/export/FinishedMyProject";
import { FinishSettings } from "@/features/finishSettings/FinishSettings";
import { Import } from "@/features/import/Import";
import { ImportCSV } from "@/features/import/ImportCSV";
import { ImportText } from "@/features/import/ImportText";
import { ImportURL } from "@/features/import/ImportURL";
import { ImportXML } from "@/features/import/ImportXML";
import { ProjectHeader } from "@/features/project/ProjectHeader";
import { SearchSettings } from "@/features/searchSettings/SearchSettings";
import { Status } from "@/features/status/Status";
import { ContentContainer, MaxWidthContainer } from "@/features/ui/Layout";
import { selectIsProjectEmpty } from "@/store/slices/projectSlice";

import { RightPaddedIcon } from "./icon";

const Panels = styled(Row)`
  flex: 1;
  min-height: 0;

  @media (min-width: ${ContentMaxWidth}px) {
    --margin-width: max(0px, (100% - ${ContentMaxWidth}px) / 2);
    --tools-width: min(33.333333%, ${ContentMaxWidth / 3}px);
    position: relative;

    .grid-panel {
      width: 100%;
      padding-left: var(--margin-width);
      padding-right: calc(var(--margin-width) + var(--tools-width));
    }

    .tools-panel {
      position: absolute;
      right: var(--margin-width);
      width: var(--tools-width);
    }
  }
`;

const ProjectColumn = styled(Col)`
  height: 100%;
  overflow-y: auto;
  scrollbar-width: thin;

  @media (max-width: 767px) {
    &.col-12 {
      height: auto;
    }
  }
`;

const AddCardsPanel = () => (
  <Row className="p-2 g-0">
    <Col lg={6} xs={12} className="px-2">
      <h5>Enter a Card List</h5>
      <ImportText />
    </Col>
    <Col lg={6} xs={12} className="px-2">
      <h5>Import a File or URL</h5>
      <Accordion defaultActiveKey="url">
        <Accordion.Item eventKey="url">
          <Accordion.Header>
            <RightPaddedIcon bootstrapIconName="link-45deg" /> URL
          </Accordion.Header>
          <Accordion.Body>
            <ImportURL />
          </Accordion.Body>
        </Accordion.Item>
        <Accordion.Item eventKey="xml">
          <Accordion.Header>
            <RightPaddedIcon bootstrapIconName="file-code" /> XML
          </Accordion.Header>
          <Accordion.Body>
            <ImportXML />
          </Accordion.Body>
        </Accordion.Item>
        <Accordion.Item eventKey="csv">
          <Accordion.Header>
            <RightPaddedIcon bootstrapIconName="file-earmark-spreadsheet" /> CSV
          </Accordion.Header>
          <Accordion.Body>
            <ImportCSV />
          </Accordion.Body>
        </Accordion.Item>
      </Accordion>
    </Col>
  </Row>
);

function ProjectTools({ onPrint }: { onPrint: () => void }) {
  const isProjectEmpty = useAppSelector(selectIsProjectEmpty);
  return (
    <>
      <h5 className="pt-2">Add Cards</h5>
      <Import />
      <h5 className="pt-2">Project Settings</h5>
      <Status />
      <div className="pt-2">
        <CommonCardback />
      </div>
      <Row className="g-0 pt-2">
        <FinishSettings />
      </Row>
      <Row className="g-0 pt-2">
        <SearchSettings />
      </Row>
      {!isProjectEmpty && (
        <Row className="g-0 pt-2">
          <Col lg={5} md={12} sm={12} xs={12}>
            <Export />
          </Col>
          <Col lg={7} md={12} sm={12} xs={12}>
            <Button variant="success" onClick={onPrint}>
              <RightPaddedIcon bootstrapIconName="bag-check" /> I&apos;ve
              Finished My Project
            </Button>
          </Col>
        </Row>
      )}
    </>
  );
}

function ProjectEditor() {
  // TODO: should we periodically ping the backend to make sure it's still alive?

  const isProjectEmpty = useAppSelector(selectIsProjectEmpty);
  const [printing, setPrinting] = useState(false);

  /**
   * Ask the user for confirmation before they close the page if their project has any cards in it.
   */
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!isProjectEmpty) {
        event.preventDefault();
        return false;
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => {
      window.removeEventListener("beforeunload", handler);
    };
  }, [isProjectEmpty]);

  return (
    <ContentContainer fluid className="g-0 d-flex flex-column">
      <MaxWidthContainer className="g-0">
        <ProjectHeader printing={printing} setPrinting={setPrinting} />
        {!isProjectEmpty && (
          <Ribbon
            position="top"
            className="g-0 flex-shrink-0"
            hidden={printing}
          >
            <SelectedImagesRibbon />
          </Ribbon>
        )}
      </MaxWidthContainer>
      <Panels className="g-0" hidden={printing}>
        <ProjectColumn
          key={isProjectEmpty ? "import" : "grid"}
          className="grid-panel"
          data-testid="left-panel"
          md={8}
          xs={isProjectEmpty ? 12 : 6}
        >
          {isProjectEmpty ? <AddCardsPanel /> : <CardGrid />}
        </ProjectColumn>
        <ProjectColumn
          data-testid="right-panel"
          md={4}
          xs={isProjectEmpty ? 12 : 6}
          className="tools-panel px-2"
        >
          <ProjectTools onPrint={() => setPrinting(true)} />
        </ProjectColumn>
      </Panels>
      <MaxWidthContainer className="g-0" hidden={!printing}>
        <FinishedMyProject isVisible={printing} />
      </MaxWidthContainer>
    </ContentContainer>
  );
}

export default ProjectEditor;
