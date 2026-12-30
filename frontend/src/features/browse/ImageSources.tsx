import styled from "@emotion/styled";
import { memo, useEffect, useMemo, useState } from "react";
import Button from "react-bootstrap/Button";

import { Tag } from "@/common/schema_types";
import { useAppSelector } from "@/common/types";
import { getSourceRowsFromSourceSettings } from "@/common/utils";
import { Icon } from "@/components/icon";
import { GoogleDriveBackendConfig } from "@/features/backend/GoogleDriveBackendConfig";
import { LocalFolderBackendConfig } from "@/features/backend/LocalFolderBackendConfig";
import { RemoteBackendConfig } from "@/features/backend/RemoteBackendConfig";
import { getEnvURL } from "@/features/backend/useBackendSetter";
import { useClientSearchContext } from "@/features/clientSearch/clientSearchContext";
import { ClientSearchService } from "@/features/clientSearch/clientSearchService";
import { restrictTags } from "@/features/clientSearch/tags";
import { useGetContributionsQuery } from "@/store/api";
import { useRemoteBackendConfigured } from "@/store/slices/backendSlice";
import { selectFavoriteIdentifiersSet } from "@/store/slices/favoritesSlice";
import { selectSearchSettings } from "@/store/slices/searchSettingsSlice";
import { selectSourceDocuments } from "@/store/slices/sourceDocumentsSlice";

import { BrowseHeading } from "./BrowseHeading";
import {
  BrowseFilters,
  BrowseLocation,
  FolderLocation,
  ImageSource,
} from "./browseSearch";
import { ConnectionIcon } from "./ConnectionIcon";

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
const favorites = "Favorites";
export const canConnect = (source: ImageSource) =>
  source !== "remote" || !getEnvURL();

interface Folder {
  name: string;
  count?: number;
  children: Map<string, Folder>;
}
type Roots = Record<ImageSource, Folder & { connected?: boolean }> & {
  tags: Folder;
};

function tagFolders(tags: Tag[]): Map<string, Folder> {
  return new Map(
    tags.map(({ name, children }) => [
      name,
      { name, children: tagFolders(children) },
    ])
  );
}

export function useImageSources(filters: BrowseFilters, tags?: Tag[]) {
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
  const { sourceSettings: sources, filterSettings: limits } =
    useAppSelector(selectSearchSettings);
  const tagRoot = useMemo(() => {
    const allowed = restrictTags(
      tags ?? [],
      limits.includesTags,
      limits.excludesTags
    );
    const visible = restrictTags(
      allowed,
      filters.includesTags,
      filters.excludesTags
    );
    return { name: "Tags", children: tagFolders(visible) };
  }, [tags, limits, filters.includesTags, filters.excludesTags]);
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
      if (!connected || !active || !source) continue;
      const count = counts.get(source.name);
      total += count ?? 0;
      children.set(String(id), {
        name: source.name,
        count,
        children: new Map(),
      });
    }
    const roots: Roots = {
      tags: tagRoot,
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
        connected,
        count: connected && !data ? undefined : total,
        children,
      },
    };
    return roots;
  }, [indexes, documents, sources, data, connected, tagRoot]);
}

export function locationNames(roots: Roots, location?: BrowseLocation) {
  if (!location) return [allImages];
  if (location === "favorites") return [favorites];
  let node: Folder = roots[location.source];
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
  max-height: min(42dvh, 400px);
  overflow: auto;
  scrollbar-width: thin;
  border-top: 1px solid #ffffff20;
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
    padding-inline: 0;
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
  selected?: BrowseLocation;
  choose: (location?: BrowseLocation, focusSearch?: boolean) => void;
  connect: (source: ImageSource) => void;
}

function FolderRow({
  node,
  location,
  selected,
  choose,
  connect,
  connected,
}: TreeProps & {
  node: Folder;
  location: FolderLocation;
  connected?: boolean;
}) {
  const { source, path } = location;
  const root = !path.length;
  const icon = source === "tags" ? "tags" : settings[source].icon;
  const onSelectedPath =
    selected !== "favorites" &&
    selected?.source === source &&
    path.every((id, i) => selected.path[i] === id);
  const current = onSelectedPath && selected.path.length === path.length;
  const [expanded, setExpanded] = useState(current);
  const hasChildren = node.children.size > 0;
  return (
    <>
      <div className="d-flex">
        <button
          aria-label={node.name}
          aria-current={current}
          aria-expanded={hasChildren ? expanded : undefined}
          style={{ marginLeft: Math.min(path.length * 14, 48) }}
          onClick={() => {
            if (hasChildren) {
              setExpanded(!expanded);
              if (expanded && (!onSelectedPath || current)) return;
            }
            choose(location, !hasChildren && connected !== false);
          }}
        >
          <Icon bootstrapIconName={root ? icon : "folder2"} />
          {node.name}
          {hasChildren && (
            <Icon
              bootstrapIconName={expanded ? "chevron-down" : "chevron-right"}
            />
          )}
          <small>{node.count?.toLocaleString()}</small>
        </button>
        {source !== "tags" && connected !== undefined && canConnect(source) && (
          <button
            className="connect"
            title={connected ? "Connected — Manage source" : "Connect"}
            aria-label={
              connected
                ? `Manage ${node.name} (connected)`
                : "Connect " + node.name
            }
            onClick={() => connect(source)}
          >
            <ConnectionIcon connected={connected} />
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

export const ImageSources = memo(function ImageSources({
  roots,
  ...props
}: TreeProps & { roots: Roots }) {
  const favoriteCount = useAppSelector(
    (state) => selectFavoriteIdentifiersSet(state).size
  );
  const sources: ImageSource[] = ["local"];
  if (process.env.NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY) sources.push("drive");
  sources.push("remote");
  const total =
    roots.remote.count !== undefined
      ? sources.reduce((sum, source) => sum + (roots[source].count ?? 0), 0)
      : undefined;
  return (
    <Tree>
      {[
        { name: allImages, location: undefined, icon: "grid", count: total },
        {
          name: favorites,
          location: "favorites" as const,
          icon: "heart",
          count: favoriteCount,
        },
      ].map(({ name, location, icon, count }) => (
        <div key={name} className="d-flex">
          <button
            aria-label={name}
            aria-current={props.selected === location}
            onClick={() => props.choose(location)}
          >
            <Icon bootstrapIconName={icon} />
            {name}
            <small>{count?.toLocaleString()}</small>
          </button>
        </div>
      ))}
      {roots.tags.children.size > 0 && (
        <div role="group" aria-label={roots.tags.name}>
          <FolderRow
            {...props}
            node={roots.tags}
            location={{ source: "tags", path: [] }}
          />
        </div>
      )}
      {sources.map((source) => (
        <div key={source} role="group" aria-label={roots[source].name}>
          <FolderRow
            {...props}
            node={roots[source]}
            connected={roots[source].connected}
            location={{ source, path: [] }}
          />
        </div>
      ))}
    </Tree>
  );
});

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
      <BrowseHeading title="Source Settings" onBack={onBack}></BrowseHeading>
      <Config />
    </section>
  );
}
