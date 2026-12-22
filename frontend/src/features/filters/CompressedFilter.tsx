import Form from "react-bootstrap/Form";

import { Toggle } from "@/vendor/react-bootstrap-toggle";

interface CompressedFilterProps {
  compressed: boolean;
  setCompressed: (value: boolean) => void;
}

export const CompressedFilter = ({
  compressed,
  setCompressed,
}: CompressedFilterProps) => {
  return (
    <>
      <Form.Label>Card display style</Form.Label>
      <Toggle
        onChange={setCompressed}
        on="Compressed"
        off="Relaxed"
        onVariant="info"
        offVariant="success"
        active={compressed}
      />
    </>
  );
};
