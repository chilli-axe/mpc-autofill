/**
 * This component represents the complete MPC Autofill project editor, ready to
 * drop into a page (as the only component). Must be wrapped with a Redux provider.
 */

import styled from "@emotion/styled";
import { Activity, useEffect, useRef, useState } from "react";
import { Container } from "react-bootstrap";
import Button from "react-bootstrap/Button";
import Col from "react-bootstrap/Col";
import Row from "react-bootstrap/Row";

import { ContentMaxWidth } from "@/common/constants";
import { Info } from "@/common/schema_types";
import { useAppSelector } from "@/common/types";
import { Ribbon } from "@/components/Ribbon";
import { useChooseLocalFolder } from "@/features/backend/LocalFolderBackendConfig";
import { BrowseImages } from "@/features/browse/BrowseImages";
import { BrowsePrintings } from "@/features/browse/BrowsePrintings";
import { SelectedImagesRibbon } from "@/features/bulkManagement/SelectedImagesRibbon";
import { CardGrid } from "@/features/card/CardGrid";
import { CommonCardback } from "@/features/card/CommonCardback";
import { Export } from "@/features/export/Export";
import { FinishedMyProject } from "@/features/export/FinishedMyProject";
import { FinishSettings } from "@/features/finishSettings/FinishSettings";
import { Import, ImportSidebarAction } from "@/features/import/Import";
import { ProjectHeader } from "@/features/project/ProjectHeader";
import { SidebarAction } from "@/features/project/SidebarAction";
import { SearchSettings } from "@/features/searchSettings/SearchSettings";
import { Status } from "@/features/status/Status";
import { ContentContainer, MaxWidthContainer } from "@/features/ui/Layout";
import { useGetBackendInfoQuery } from "@/store/api";
import { selectIsProjectEmpty } from "@/store/slices/projectSlice";

import { Icon, RightPaddedIcon } from "./icon";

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

  @media (min-width: 576px) and (max-width: 767px) {
    &.tools-panel > section {
      height: 100%;
    }
  }

  @media (max-width: 767px) {
    &.col-12:not(.col-sm-6) {
      height: auto;
    }
  }
`;

type Browser = "images" | "printings" | undefined;

interface ProjectToolsProps {
  gameIntegration: Info["gameIntegration"];
  onPrint: () => void;
  browsing: Browser;
  setBrowsing: (browsing: Browser) => void;
}

function ProjectTools({
  gameIntegration,
  onPrint,
  browsing,
  setBrowsing,
}: ProjectToolsProps) {
  const isProjectEmpty = useAppSelector(selectIsProjectEmpty);
  const { chooseDirectory, choosing } = useChooseLocalFolder();
  const [folderVersion, setFolderVersion] = useState(0);
  const [visitedPrintings, setVisitedPrintings] = useState(false);
  const browseButton = useRef<HTMLButtonElement>(null);
  const closeBrowser = () => {
    setBrowsing(undefined);
    requestAnimationFrame(() => browseButton.current?.focus());
  };
  return (
    <>
      <div hidden={!!browsing}>
        <h5 className="pt-2">Add Cards</h5>
        <ImportSidebarAction />
        <SidebarAction
          icon={<Icon bootstrapIconName="images" />}
          label="Browse images"
          description="Google Drive, local files and more"
          onClick={(event) => {
            browseButton.current = event.currentTarget;
            setBrowsing("images");
          }}
        />
        {gameIntegration && (
          <SidebarAction
            icon={<Icon bootstrapIconName="collection" />}
            label={`Browse ${gameIntegration.name} printings`}
            description={`Powered by ${gameIntegration.canonicalCardSource}`}
            onClick={(event) => {
              browseButton.current = event.currentTarget;
              setVisitedPrintings(true);
              setBrowsing("printings");
            }}
          />
        )}
        <SidebarAction
          icon={<Icon bootstrapIconName="folder2-open" />}
          label="Open a local folder"
          description="Images on this device"
          disabled={choosing}
          onClick={async (event) => {
            const button = event.currentTarget;
            if (await chooseDirectory()) {
              browseButton.current = button;
              setFolderVersion((version) => version + 1);
              setBrowsing("images");
            }
          }}
        />
        <h5 className="pt-3">Project Settings</h5>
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
      </div>
      <Activity mode={browsing === "images" ? "visible" : "hidden"}>
        <BrowseImages
          key={folderVersion}
          initialSource={folderVersion ? "local" : undefined}
          onBack={closeBrowser}
        />
      </Activity>
      {gameIntegration && visitedPrintings && (
        <Activity mode={browsing === "printings" ? "visible" : "hidden"}>
          <BrowsePrintings onBack={closeBrowser} />
        </Activity>
      )}
    </>
  );
}

function ProjectEditor() {
  // TODO: should we periodically ping the backend to make sure it's still alive?

  const isProjectEmpty = useAppSelector(selectIsProjectEmpty);
  const [printing, setPrinting] = useState(false);
  const [browsing, setBrowsing] = useState<Browser>();
  const backendInfo = useGetBackendInfoQuery();
  const gameIntegration =
    backendInfo.isSuccess && !backendInfo.isFetching
      ? backendInfo.currentData?.gameIntegration
      : undefined;
  if (browsing === "printings" && !gameIntegration) setBrowsing(undefined);
  const showBrowser = browsing && !printing;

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
      <MaxWidthContainer
        className={showBrowser ? "g-0 d-none d-sm-block" : "g-0"}
      >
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
          className={
            showBrowser ? "grid-panel d-none d-sm-block" : "grid-panel"
          }
          data-testid="left-panel"
          md={8}
          xs={isProjectEmpty && !browsing ? 12 : 6}
        >
          {isProjectEmpty ? (
            <Container>
              <Import />
            </Container>
          ) : (
            <CardGrid />
          )}
        </ProjectColumn>
        <ProjectColumn
          data-testid="right-panel"
          md={4}
          sm={isProjectEmpty && !browsing ? 12 : 6}
          xs={isProjectEmpty || browsing ? 12 : 6}
          className="tools-panel px-2"
        >
          <ProjectTools
            gameIntegration={gameIntegration}
            onPrint={() => setPrinting(true)}
            browsing={browsing}
            setBrowsing={setBrowsing}
          />
        </ProjectColumn>
      </Panels>
      <MaxWidthContainer className="g-0" hidden={!printing}>
        <FinishedMyProject isVisible={printing} />
      </MaxWidthContainer>
    </ContentContainer>
  );
}

export default ProjectEditor;
