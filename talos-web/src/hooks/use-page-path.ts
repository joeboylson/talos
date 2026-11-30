import { useCallback, useEffect, useState } from "react";
import { PAGE_KINDS, buildPagePath, isSubfolderPath, type PageKind } from "talos-shared";
import type { FolderAddress } from "@/folder-lists";

const DEFAULT_PAGE_KIND: PageKind = "machines";

// Where an address points: /folders → folders; /sessions/atlas/fix-login →
// that session (talos:machines:atlas:sessions:fix-login); /folders/atlas/code/web
// → that folder, however deep. Anything unknown shows machines.
// folder: a folder's page (null: its address can't be one, so "No such
// folder"). Missing on every other page.
export type PageLocation = { pageKind: PageKind; machineName: string | null; sessionName: string | null; folder?: FolderAddress | null };

const decodeParts = (pathname: string): string[] | null => {
  try {
    return pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
};

const readFolderAddress = (parts: string[] | null): FolderAddress | null => {
  const [machineName, folderName, ...subfolderPath] = parts ?? [];
  return machineName && folderName && isSubfolderPath(subfolderPath) ? { machineName, folderName, subfolderPath } : null;
};

export const readPageLocation = (pathname: string): PageLocation => {
  // The first part is always plain, so it's known even if the rest can't be decoded.
  const isFolderPage = pathname.startsWith("/folders/") && pathname.replaceAll("/", "") !== "folders";
  const parts = decodeParts(pathname);
  if (isFolderPage) return { pageKind: "folders", machineName: null, sessionName: null, folder: readFolderAddress(parts?.slice(1) ?? null) };
  const [firstPart, machineName, sessionName] = parts ?? pathname.split("/").filter(Boolean).slice(0, 1);
  const pageKind = PAGE_KINDS.find((kind) => kind === firstPart) ?? DEFAULT_PAGE_KIND;
  const isSession = pageKind === "sessions" && machineName !== undefined && sessionName !== undefined;
  return { pageKind, machineName: isSession ? machineName : null, sessionName: isSession ? sessionName : null };
};

export const SESSIONS_PAGE: PageLocation = { pageKind: "sessions", machineName: null, sessionName: null };

export const folderLocation = (folder: FolderAddress): PageLocation => ({ pageKind: "folders", machineName: null, sessionName: null, folder });

export const buildLocationPath = ({ pageKind, machineName, sessionName, folder }: PageLocation): string =>
  folder ? buildPagePath([pageKind, folder.machineName, folder.folderName, ...folder.subfolderPath]) : buildPagePath(machineName && sessionName ? [pageKind, machineName, sessionName] : [pageKind]);

// Keeps the shown page and the address bar in step, including back and forward.
export const usePagePath = () => {
  const [pageLocation, setPageLocation] = useState<PageLocation>(() => readPageLocation(location.pathname));
  // False until someone moves, so the first page never takes the focus.
  const [hasMoved, setHasMoved] = useState(false);

  useEffect(() => {
    const followAddressBar = () => {
      setHasMoved(true);
      setPageLocation(readPageLocation(location.pathname));
    };
    addEventListener("popstate", followAddressBar);
    return () => removeEventListener("popstate", followAddressBar);
  }, []);

  const openPage = useCallback((nextLocation: PageLocation) => {
    history.pushState(null, "", buildLocationPath(nextLocation));
    setHasMoved(true);
    setPageLocation(nextLocation);
    // Back and forward are left to the browser, which remembers where you were.
    scrollTo(0, 0);
  }, []);

  return { pageLocation, openPage, hasMoved };
};
