import { releaseProxy } from "comlink";
import { useEffect, useState } from "react";

import { CardDocument } from "@/common/types";

import { useClientSearchContext } from "./clientSearchContext";

// TODO: these are ripe for refactoring, obviously
export const useLocalFilesDirectoryHandle = ():
  | FileSystemDirectoryHandle
  | undefined => {
  const [directoryHandle, setDirectoryHandle] = useState<
    FileSystemDirectoryHandle | undefined
  >(undefined);
  const { clientSearchService, forceUpdateValue } = useClientSearchContext();
  useEffect(() => {
    clientSearchService.getLocalFilesDirectoryHandle().then(setDirectoryHandle);
  }, [clientSearchService, forceUpdateValue]);
  return directoryHandle;
};

export const useLocalFilesDirectoryIndexSize = (): number | undefined => {
  const [directoryIndexSize, setDirectoryIndexSize] = useState<
    number | undefined
  >(undefined);
  const { clientSearchService, forceUpdateValue } = useClientSearchContext();
  useEffect(() => {
    clientSearchService.getDirectoryIndexSize().then(setDirectoryIndexSize);
  }, [clientSearchService, forceUpdateValue]);
  return directoryIndexSize;
};

export const useHasGoogleDriveIndex = () => {
  const [hasGoogleDriveIndex, setHasGoogleDriveIndex] =
    useState<boolean>(false);
  const { clientSearchService, forceUpdateValue } = useClientSearchContext();
  useEffect(() => {
    clientSearchService.hasGoogleDriveIndex().then(setHasGoogleDriveIndex);
  }, [clientSearchService, forceUpdateValue]);
  return hasGoogleDriveIndex;
};

export const useGoogleDriveIndexSize = (): number | undefined => {
  const [googleDriveIndexSize, setGoogleDriveIndexSize] = useState<
    number | undefined
  >(undefined);
  const { clientSearchService, forceUpdateValue } = useClientSearchContext();
  useEffect(() => {
    clientSearchService.getGoogleDriveIndexSize().then(setGoogleDriveIndexSize);
  }, [clientSearchService, forceUpdateValue]);
  return googleDriveIndexSize;
};

export function useGridSelectorIndex(cards: Array<CardDocument> | undefined) {
  const { clientSearchService } = useClientSearchContext();
  type Index = Awaited<
    ReturnType<typeof clientSearchService.createGridSelectorIndex>
  >;
  const [ready, setReady] = useState<{
    cards: Array<CardDocument>;
    index: Index | null;
  }>();

  useEffect(() => {
    if (!cards) return;
    let disposed = false;
    const pending = clientSearchService
      .createGridSelectorIndex(cards)
      .catch(() => null);
    pending.then((index) => {
      if (!disposed) setReady({ cards, index });
    });
    return () => {
      disposed = true;
      setReady(undefined);
      pending.then((index) => index?.[releaseProxy]());
    };
  }, [clientSearchService, cards]);

  return ready && ready.cards === cards ? ready.index : undefined;
}
