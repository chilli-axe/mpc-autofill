import Col from "react-bootstrap/Col";
import Form from "react-bootstrap/Form";
import Row from "react-bootstrap/Row";

import { DPIStep, MaximumDPI, MinimumDPI } from "@/common/constants";
import { FilterSettings } from "@/common/schema_types";

interface DPIFilterProps {
  filterSettings: FilterSettings;
  setFilterSettings: (value: FilterSettings) => void;
  minDPILowerBound?: number;
  maxDPIUpperBound?: number;
}

export const DPIFilter = ({
  filterSettings,
  setFilterSettings,
  minDPILowerBound,
  maxDPIUpperBound,
}: DPIFilterProps) => {
  const effectiveMinDPILowerBound = minDPILowerBound ?? MinimumDPI;
  const effectiveMaxDPIUpperBound = maxDPIUpperBound ?? MaximumDPI;
  return (
    <Row>
      <Col md={6} sm={12}>
        <Form.Label>
          Min resolution:
          <br />
          <b>{filterSettings.minimumDPI} DPI</b>
        </Form.Label>
        <Form.Range
          value={filterSettings.minimumDPI}
          min={effectiveMinDPILowerBound}
          max={effectiveMaxDPIUpperBound}
          step={DPIStep}
          onChange={(event) => {
            setFilterSettings({
              ...filterSettings,
              minimumDPI: Math.min(
                event.target.valueAsNumber,
                filterSettings.maximumDPI
              ),
            });
          }}
        />
      </Col>
      <Col md={6} sm={12}>
        <Form.Label>
          Max resolution:
          <br />
          <b>{filterSettings.maximumDPI} DPI</b>
        </Form.Label>
        <Form.Range
          value={filterSettings.maximumDPI}
          min={effectiveMinDPILowerBound}
          max={effectiveMaxDPIUpperBound}
          step={DPIStep}
          onChange={(event) => {
            setFilterSettings({
              ...filterSettings,
              maximumDPI: Math.max(
                event.target.valueAsNumber,
                filterSettings.minimumDPI
              ),
            });
          }}
        />
      </Col>
    </Row>
  );
};
