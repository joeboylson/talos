import { useCallback, useEffect, useState } from "react";
import { PAGE_KINDS, buildPagePath, isSubfolderPath, type PageKind } from "talos-shared";
import type { FolderAddress } from "@/folder-lists";

const DEFAULT_PAGE_KIND: PageKind = "machines";

// Where an address points: /folders → folders; /sessions/atlas/fix-login →
// that session (talos:machines:atlas:sessions:fix-login); /folders/atlas/code/web
// → that folder, however deep. Anything unknown shows machines.
// folder: a folder's page (null: its address can't be one, so "No such
// folder"). Missing on every other page. board: a board's page
// (/boards/site), or one of its tasks' (/boards/site/T3).
export type BoardAddress = { boardName: string; taskId: string | null };
export type PageLocation = { pageKind: PageKind; machineName: string | null; sessionId: string | null; folder?: FolderAddress | null; board?: BoardAddress };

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
  if (isFolderPage) return { pageKind: "folders", machineName: null, sessionId: null, folder: readFolderAddress(parts?.slice(1) ?? null) };
  const [firstPart, machineName, sessionId] = parts ?? pathname.split("/").filter(Boolean).slice(0, 1);
  const pageKind = PAGE_KINDS.find((kind) => kind === firstPart) ?? DEFAULT_PAGE_KIND;
  // On a board's page, the parts are its name and a task's id.
  if (pageKind === "boards" && machineName !== undefined) return boardLocation({ boardName: machineName, taskId: sessionId ?? null });
  const isSession = pageKind === "sessions" && machineName !== undefined && sessionId !== undefined;
  return { pageKind, machineName: isSession ? machineName : null, sessionId: isSession ? sessionId : null };
};

export const SESSIONS_PAGE: PageLocation = { pageKind: "sessions", machineName: null, sessionId: null };

export const folderLocation = (folder: FolderAddress): PageLocation => ({ pageKind: "folders", machineName: null, sessionId: null, folder });

export const boardLocation = (board: BoardAddress): PageLocation => ({ pageKind: "boards", machineName: null, sessionId: null, board });

export const buildLocationPath = ({ pageKind, machineName, sessionId, folder, board }: PageLocation): string =>
  board ? buildPagePath(["boards", board.boardName, ...(board.taskId === null ? [] : [board.taskId])]) : folder ? buildPagePath([pageKind, folder.machineName, folder.folderName, ...folder.subfolderPath]) : buildPagePath(machineName && sessionId ? [pageKind, machineName, sessionId] : [pageKind]);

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
