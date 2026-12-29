import { useState } from "react";
import Button from "react-bootstrap/Button";
import Modal from "react-bootstrap/Modal";
import Tab from "react-bootstrap/Tab";
import Tabs from "react-bootstrap/Tabs";

import { Icon, RightPaddedIcon } from "@/components/icon";
import { ImportCSV } from "@/features/import/ImportCSV";
import { ImportText } from "@/features/import/ImportText";
import { ImportURL } from "@/features/import/ImportURL";
import { ImportXML } from "@/features/import/ImportXML";
import { SidebarAction } from "@/features/project/SidebarAction";

function tabTitle(icon: string, label: string) {
  return (
    <>
      <span aria-hidden="true">
        <RightPaddedIcon bootstrapIconName={icon} />
      </span>
      {label}
    </>
  );
}

export function Import() {
  const [textValue, setTextValue] = useState("");
  return <ImportTabs textValue={textValue} onTextChange={setTextValue} />;
}

interface ImportTabsProps {
  textValue: string;
  onTextChange: (text: string) => void;
  onImportComplete?: () => void;
}
function ImportTabs({
  textValue,
  onTextChange,
  onImportComplete,
}: ImportTabsProps) {
  const [activeKey, setActiveKey] = useState("text");

  return (
    <Tabs
      variant="underline"
      className="mb-2"
      activeKey={activeKey}
      onSelect={(key) => key && setActiveKey(key)}
      transition={false}
      unmountOnExit
    >
      <Tab eventKey="text" title={tabTitle("card-text", "Text")}>
        <ImportText
          autoFocus
          onImportComplete={onImportComplete}
          textValue={textValue}
          onTextChange={onTextChange}
        />
      </Tab>
      <Tab eventKey="url" title={tabTitle("link-45deg", "URL")}>
        <ImportURL autoFocus onImportComplete={onImportComplete} />
      </Tab>
      <Tab eventKey="csv" title={tabTitle("file-earmark-spreadsheet", "CSV")}>
        <ImportCSV onImportComplete={onImportComplete} />
      </Tab>
      <Tab eventKey="xml" title={tabTitle("file-code", "XML")}>
        <ImportXML onImportComplete={onImportComplete} />
      </Tab>
    </Tabs>
  );
}

export function ImportSidebarAction() {
  const [textValue, setTextValue] = useState("");
  const [show, setShow] = useState(false);
  const close = () => setShow(false);
  return (
    <>
      <SidebarAction
        icon={<Icon bootstrapIconName="list-ul" />}
        label="Import a list"
        description="Text, URL, XML, or CSV"
        aria-haspopup="dialog"
        onClick={() => setShow(true)}
      />
      <Modal
        scrollable
        show={show}
        onHide={close}
        aria-labelledby="import-title"
      >
        <Modal.Header closeButton>
          <Modal.Title id="import-title">Add Cards</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <ImportTabs
            textValue={textValue}
            onTextChange={setTextValue}
            onImportComplete={close}
          />
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={close}>
            Close
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
