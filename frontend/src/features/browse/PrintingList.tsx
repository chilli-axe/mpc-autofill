import styled from "@emotion/styled";
import Image from "next/image";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { CanonicalCardPrinting } from "@/common/schema_types";
import { Icon } from "@/components/icon";
import { Spinner } from "@/components/Spinner";

import {
  BrowseCards,
  BrowseGrid,
  ResultPages,
  useAddBrowseCard,
} from "./BrowseResults";

const versionsPerPage = 4;

const Row = styled.div`
  background: var(--bs-secondary);
  & + & {
    border-top: 1px solid #ffffff25;
  }
  > button {
    color: inherit;
    text-align: left;
    background: transparent;
    border: 0;
    display: flex;
    align-items: center;
    gap: 16px;
    width: 100%;
    padding: 12px;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  > button:hover {
    background: #ffffff10;
  }
  .faces {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
    max-width: 45%;
  }
  .faces .ratio {
    width: 78px;
    min-width: 0;
    aspect-ratio: 146 / 204;
    border-radius: 4px;
    overflow: hidden;
  }
  @container (max-width: 300px) {
    > button {
      padding: 8px;
      gap: 10px;
    }
  }
`;

function PrintingThumbnail({ src }: { src: string }) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">(
    "loading"
  );
  const loading = status === "loading";
  const failed = status === "error";
  return (
    <span className="ratio bg-secondary shadow-lg" aria-hidden="true">
      {loading && <Spinner size={2} zIndex={2} />}
      <Image
        className="card-img card-img-fade-in"
        src={failed ? "/error_404.png" : src}
        alt=""
        fill
        loading="lazy"
        style={{ opacity: loading ? 0 : 1 }}
        onLoad={failed ? undefined : () => setStatus("loaded")}
        onError={() => setStatus("error")}
      />
    </span>
  );
}

function Versions({
  printing,
  add,
}: {
  printing: CanonicalCardPrinting;
  add: ReturnType<typeof useAddBrowseCard>;
}) {
  const [start, setStart] = useState(0);
  return (
    <div className="px-2 pb-3">
      <ResultPages
        label="versions"
        count={printing.cards.length}
        start={start}
        size={versionsPerPage}
        previous={() => setStart(start - versionsPerPage)}
        next={() => setStart(start + versionsPerPage)}
      />
      <BrowseGrid>
        <BrowseCards
          cards={printing.cards.slice(start, start + versionsPerPage)}
          firstVersion={start + 1}
          add={(card) => add(card, printing)}
        />
      </BrowseGrid>
    </div>
  );
}

interface PrintingListProps {
  printings: CanonicalCardPrinting[];
}

export function PrintingList({ printings }: PrintingListProps) {
  const add = useAddBrowseCard();
  const [expanded, setExpanded] = useState<string>();
  const current = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: "start" });
  }, [expanded]);

  return printings.map((printing) => {
    const { identifier, expansionCode, collectorNumber, expansionName, cards } =
      printing;
    const thumbnails = printing.smallThumbnailUrls.filter(Boolean);
    const open = expanded === identifier;
    const options = id + identifier;
    return (
      <Row key={identifier} ref={open ? current : undefined}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={options}
          onClick={() => setExpanded(open ? undefined : identifier)}
        >
          {thumbnails.length > 0 && (
            <span className="faces">
              {thumbnails.map((src) => (
                <PrintingThumbnail key={src} src={src} />
              ))}
            </span>
          )}
          <span className="d-grid gap-1">
            <small>
              {expansionCode.toUpperCase()} #{collectorNumber}
            </small>
            <strong>{expansionName}</strong>
            <span className="d-flex align-items-center gap-2 mt-2">
              {cards.length.toLocaleString()}{" "}
              {cards.length === 1 ? "version" : "versions"}
              <span aria-hidden="true">
                <Icon
                  bootstrapIconName={open ? "chevron-up" : "chevron-down"}
                />
              </span>
            </span>
          </span>
        </button>
        <div id={options} hidden={!open}>
          {open && <Versions printing={printing} add={add} />}
        </div>
      </Row>
    );
  });
}
