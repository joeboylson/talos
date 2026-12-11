import type { PageKind } from "talos-shared";

export const LOCAL_STATUS_CHECK_INTERVAL_MS = 5000;

export const VIEWS: Record<PageKind, { title: string }> = {
  machines: { title: "Machines" },
  folders: { title: "Folders" },
  sessions: { title: "Sessions" },
  boards: { title: "Boards" },
  settings: { title: "Settings" },
};

export type View = PageKind;

// Images are shrunk to fit this many pixels on their longest side before
// sending: Claude scales big images down anyway, and smaller ones send fast.
export const MAX_IMAGE_SIDE_PX = 1600;
export const JPEG_QUALITY = 0.85;

// How long a list may take altogether, retries included: longer than the
// machine gives its disk. And how long until each retry.
export const LIST_WAIT_MS = 10_000;
export const RETRY_BUSY_MS = 1000;
export const RETRY_NOT_READY_MS = 2000;
export const SEARCH_WAIT_MS = 250;

// Long enough for the biggest image on a slow phone connection.
export const IMAGE_WAIT_MS = 30_000;

// Loading ahead: the first few folders on screen, a couple at a time. And how
// many lists this page remembers altogether.
export const MAX_AHEAD_PLACES = 40;
export const MAX_AHEAD_AT_ONCE = 2;
export const MAX_REMEMBERED_LISTS = 300;

// After a reconnect, how long to wait before calling a message sent just
// before the drop lost: the server sends the machine list first, then every
// saved entry, and a message saved meanwhile shows up among those.
export const LOST_SEND_CHECK_MS = 5000;

// How long a start may take to answer, and then for its session to show up.
export const START_WAIT_MS = 30_000;
export const START_ROW_WAIT_MS = 5000;

// A conversation opens with its latest entries; older ones load in parts, a
// little before they scroll into view.
export const ENTRIES_SHOWN_FIRST = 10;
export const ENTRIES_LOADED_AT_ONCE = 20;
export const LOAD_OLDER_MARGIN = "600px 0px 0px 0px";
