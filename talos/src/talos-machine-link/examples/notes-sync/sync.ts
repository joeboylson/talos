// notes-sync's run: a laptop keeps its notes on a hub through
// talos-machine-link, edits one, and the hub restarts having forgotten
// everything. The notes are back on the hub, edit included, with nothing for
// the laptop to do but keep them.
import { connectToHub, type LinkLimits } from "../../index";
import { startHub, until } from "../kit/hub";
import { applyToCopy, describeCopy, isInSync, type HubCopy, type Note } from "./copy";

export type SyncTimings = { pingEveryMs: number; hubDownForMs: number; waitMs: number; link: Partial<LinkLimits> };
export const DEMO_TIMINGS: SyncTimings = {
  pingEveryMs: 1000,
  hubDownForMs: 3000,
  waitMs: 20_000,
  link: { silentAfterMs: 3500, firstRetryMs: 500, longestRetryMs: 4000, resendBytesPerMs: 4 },
};

export const runNotesSync = async (startingNotes: readonly Note[], timings: SyncTimings, say: (line: string) => void) => {
  let copy: HubCopy = {};
  const hub = startHub({ pingEveryMs: timings.pingEveryMs, onMessage: (message) => void (copy = applyToCopy(copy, message)) });
  const link = connectToHub({ hubUrl: hub.url, getKey: async () => "laptop", onMessage: () => {}, limits: timings.link });
  const toMessage = (notes: Note[]) => ({ type: "notes", notes });

  // Unchanged notes keep their objects, so a resend that's under way doesn't
  // send them twice.
  let notes: readonly Note[] = startingNotes;
  const keepNotes = () => {
    link.keepLatest("index", { type: "index", names: notes.map(({ name }) => name) });
    link.keepFeed("notes", notes, toMessage);
  };
  keepNotes();

  try {
    await until(() => isInSync(copy, notes), timings.waitMs);
    say(`connected: ${describeCopy(copy, notes)}`);

    const edited = { name: "trip.md", text: `${notes.find(({ name }) => name === "trip.md")?.text ?? ""}- buy a lantern\n` };
    notes = notes.map((note) => (note.name === edited.name ? edited : note));
    keepNotes();
    link.sendLive("notes", [edited]);
    await until(() => isInSync(copy, notes), timings.waitMs);
    say(`edited trip.md: ${describeCopy(copy, notes)}`);

    copy = {};
    say(`the hub restarts and forgets everything (down ${timings.hubDownForMs / 1000}s)`);
    await hub.restart(timings.hubDownForMs);
    const isBack = await until(() => isInSync(copy, notes), timings.waitMs);
    say(`${isBack ? "back" : "still missing"}: ${describeCopy(copy, notes)}`);
    return { copy, notes, isInSync: isBack };
  } finally {
    link.stop();
    hub.stop();
  }
};
