import styled from "@emotion/styled";
import { useEffect, useMemo, useState } from "react";
import Button from "react-bootstrap/Button";

import { useAppSelector } from "@/common/types";
import { getSourceRowsFromSourceSettings } from "@/common/utils";
import { Icon } from "@/components/icon";
import { GoogleDriveBackendConfig } from "@/features/backend/GoogleDriveBackendConfig";
import { LocalFolderBackendConfig } from "@/features/backend/LocalFolderBackendConfig";
import { RemoteBackendConfig } from "@/features/backend/RemoteBackendConfig";
import { getEnvURL } from "@/features/backend/useBackendSetter";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { ClientSearchService } from "@/features/clientSearch/clientSearchService";
import { useGetContributionsQuery } from "@/store/api";
import { useRemoteBackendConfigured } from "@/store/slices/backendSlice";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";
import { selectSourceDocuments } from "@/store/slices/sourceDocumentsSlice";

import { BrowseHeading } from "./BrowseHeading";
import { ImageSource, Location } from "./browseSearch";

const settings = {
  local: {
    name: "On this device",
    icon: "laptop",
    Config: LocalFolderBackendConfig,
  },
  drive: {
    name: "Google Drive",
    icon: "google",
    Config: GoogleDriveBackendConfig,
  },
  remote: { name: "Community", icon: "globe", Config: RemoteBackendConfig },
};

export const allImages = "All cards";
export const canConnect = (source: ImageSource) =>
  source !== "remote" || !getEnvURL();

interface Folder {
  name: string;
  count?: number;
  children: Map<string, Folder>;
}
type Roots = Record<ImageSource, Folder>;

export function useImageSources() {
  const { clientSearchService, forceUpdateValue } = useClientSearchContext();
  const [indexes, setIndexes] =
    useState<Awaited<ReturnType<ClientSearchService["getImageFolders"]>>>();
  useEffect(() => {
    let cancelled = false;
    clientSearchService.getImageFolders().then((result) => {
      if (!cancelled) setIndexes(result);
    });
    return () => {
      cancelled = true;
    };
  }, [clientSearchService, forceUpdateValue]);
  const documents = useAppSelector(selectSourceDocuments);
  const sources = useAppSelector(selectSearchSettings).sourceSettings;
  const { data } = useGetContributionsQuery();
  const connected = useRemoteBackendConfigured();
  return useMemo(() => {
    const counts = new Map(
      data?.sources.map((source) => [
        source.name,
        [source.qtyCards, source.qtyTokens, source.qtyCardbacks].reduce(
          (sum, qty) => sum + Number(qty.replaceAll(",", "")),
          0
        ),
      ])
    );
    const children = new Map<string, Folder>();
    let total = 0;
    for (const [id, active] of getSourceRowsFromSourceSettings(sources)) {
      const source = documents?.[id];
      if (!active || !source) continue;
      const count = counts.get(source.name);
      total += count ?? 0;
      children.set(String(id), {
        name: source.name,
        count,
        children: new Map(),
      });
    }
    const roots: Roots = {
      local: {
        name: settings.local.name,
        count: 0,
        children: new Map(),
        ...indexes?.local,
      },
      drive: {
        name: settings.drive.name,
        count: 0,
        children: new Map(),
        ...indexes?.drive,
      },
      remote: {
        name: settings.remote.name,
        count: connected && !data ? undefined : total,
        children,
      },
    };
    return roots;
  }, [indexes, documents, sources, data, connected]);
}

export function locationNames(roots: Roots, location?: Location) {
  if (!location) return [allImages];
  let node = roots[location.source];
  const names = [node.name];
  for (const key of location.path) {
    const child = node.children.get(key);
    if (!child) break;
    names.push(child.name);
    node = child;
  }
  return names;
}

const Tree = styled.div`
  flex: none;
  max-height: min(42dvh, 400px);
  overflow: auto;
  scrollbar-width: thin;
  background: var(--bs-secondary);
  padding-block: 6px;
  margin-bottom: 12px;
  [role="group"] {
    border-top: 1px solid #ffffff20;
  }
  button {
    background: transparent;
    border: 0;
    display: flex;
    align-items: center;
    color: inherit;
    text-align: left;
    gap: 10px;
    padding: 8px 12px;
    overflow-wrap: anywhere;
    min-width: 0;
    flex: 1;
  }
  button:hover {
    background: #ffffff10;
  }
  button[aria-current="true"],
  .connect:hover,
  .connect:focus-visible {
    background: var(--bs-primary);
  }
  small {
    margin-left: auto;
  }
  .connect {
    flex: 0 0 42px;
    justify-content: center;
  }
  @container (max-width: 250px) {
    button {
      padding: 8px 4px;
      gap: 4px;
      font-size: 0.875rem;
    }
    .connect {
      flex-basis: 30px;
    }
    small {
      display: none;
    }
  }
`;

interface TreeProps {
  selected?: Location;
  choose: (location?: Location, expand?: boolean) => void;
  connect: (source: ImageSource) => void;
}

function FolderRow({
  node,
  location,
  selected,
  choose,
  connect,
}: TreeProps & { node: Folder; location: Location }) {
  const { source, path } = location;
  const root = !path.length;
  const expanded =
    selected?.source === source &&
    path.every((id, i) => selected.path[i] === id);
  const current = expanded && selected.path.length === path.length;
  return (
    <>
      <div className="d-flex">
        <button
          aria-label={node.name}
          aria-current={current}
          aria-expanded={node.children.size ? expanded : undefined}
          style={{ marginLeft: Math.min(path.length * 14, 48) }}
          onClick={() => choose(location, !expanded && node.children.size > 0)}
        >
          <Icon bootstrapIconName={root ? settings[source].icon : "folder2"} />
          {node.name}
          {node.children.size > 0 && (
            <Icon
              bootstrapIconName={expanded ? "chevron-down" : "chevron-right"}
            />
          )}
          <small>{node.count?.toLocaleString()}</small>
        </button>
        {root && canConnect(source) && (
          <button
            className="connect"
            title="Connect"
            aria-label={"Connect " + node.name}
            onClick={() => connect(source)}
          >
            <Icon bootstrapIconName="lightning" />
          </button>
        )}
      </div>
      {expanded &&
        Array.from(node.children, ([id, child]) => (
          <FolderRow
            key={id}
            node={child}
            location={{ source, path: [...path, id] }}
            selected={selected}
            choose={choose}
            connect={connect}
          />
        ))}
    </>
  );
}

export function ImageSources({
  roots,
  active,
  ...props
}: TreeProps & { roots: Roots; active: boolean }) {
  const sources: ImageSource[] = ["local"];
  if (process.env.NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY) sources.push("drive");
  sources.push("remote");
  const total =
    roots.remote.count !== undefined
      ? sources.reduce((sum, source) => sum + (roots[source].count ?? 0), 0)
      : undefined;
  return (
    <Tree>
      <div className="d-flex">
        <button
          aria-label={allImages}
          aria-current={active && !props.selected}
          onClick={() => props.choose()}
        >
          <Icon bootstrapIconName="grid" />
          {allImages}
          <small>{total?.toLocaleString()}</small>
        </button>
      </div>
      {sources.map((source) => (
        <div key={source} role="group" aria-label={roots[source].name}>
          <FolderRow
            {...props}
            node={roots[source]}
            location={{ source, path: [] }}
          />
        </div>
      ))}
    </Tree>
  );
}

export function SourceSettingsPanel({
  source,
  onBack,
  onView,
  hasImages,
}: {
  source: ImageSource;
  onBack: () => void;
  onView: () => void;
  hasImages: boolean;
}) {
  const { Config, name } = settings[source];
  return (
    <section
      className="overflow-y-auto pb-3 text-break"
      aria-label={"Connect " + name}
    >
      <BrowseHeading title="Source Settings" onBack={onBack}>
        {hasImages && (
          <Button className="p-0" variant="link" onClick={onView}>
            View images
          </Button>
        )}
      </BrowseHeading>
      <Config />
    </section>
  );
}
