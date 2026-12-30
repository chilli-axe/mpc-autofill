import Button from "react-bootstrap/Button";

import { Icon } from "@/components/icon";

interface HeadingProps {
  title: string;
  onBack: () => void;
  backLabel?: string;
  autoFocus?: boolean;
  children?: React.ReactNode;
}

export function BrowseHeading({
  title,
  onBack,
  backLabel = "Back to Browse Images",
  autoFocus = true,
  children,
}: HeadingProps) {
  return (
    <header className="d-flex align-items-center gap-1 py-2">
      <Button
        variant="link"
        className="px-2 text-white"
        onClick={onBack}
        autoFocus={autoFocus}
        aria-label={backLabel}
        title={backLabel}
      >
        <Icon bootstrapIconName="chevron-left" />
      </Button>
      <h2 className="h5 mb-0 me-auto">{title}</h2>
      {children}
    </header>
  );
}
