// Every size, count and length both sides check, in one place. Each is a cap
// against something too big arriving, from a page, a machine or a session.
const MAX_SOCKET_MESSAGE_BYTES = 16 * 1024 * 1024;

export const LIMITS = {
  // Socket messages carry at most four images (about 12 MB as text), so 16 MB
  // covers them with room to spare. The server closes a socket that sends more.
  maxSocketMessageBytes: MAX_SOCKET_MESSAGE_BYTES,
  // Each socket may make the server parse at most this many message bytes per
  // window; beyond it, messages are dropped before parsing, so one connection
  // can't flood large frames and starve the shared thread for other owners. Well
  // above legit traffic (an image message is ~12MB, an entry burst ~13MB/s).
  socketIngressWindowMs: 1000,
  maxSocketIngressBytes: 32 * 1024 * 1024,
  // Entry lists go in batches of at most this size, well under the message limit,
  // so a session's whole kept history never makes one oversized message.
  maxEntriesBatchBytes: MAX_SOCKET_MESSAGE_BYTES / 4,

  maxSessions: 50,
  // Each side keeps this many of a session's latest entries, and sends at most
  // this many at once.
  maxEntriesKept: 500,
  // Dropped markers per batch of entries and per session, so a flood of bad
  // items can't push out real ones.
  maxDroppedPerBatch: 10,
  maxDroppedKept: 20,
  // And no more than this much text across them, newest kept: with up to 50
  // sessions a machine and 20 machines a person, the server holds at most this
  // times 1,000 for one person, and sends it all to each page that opens.
  maxKeptEntryTextLength: 200_000,
  // Longer text is cut to this. It keeps a session's kept entries to a few MB on
  // the session runner, in talos and on the server.
  maxEntryTextLength: 20_000,
  // A message typed on the page can be longer (a pasted log): it goes once to
  // the session and isn't kept.
  maxSentTextLength: 100_000,
  maxStatusNoteLength: 280,
  // How far a session's work has got: its bars, then its counts and its notes
  // (as many of each).
  maxProgressBars: 10,
  maxProgressItems: 6,
  maxProgressLabelLength: 40,
  maxProgressNoteLength: 300,
  // A decision a session asks the person: one question and a few short choices.
  maxDecisionQuestionLength: 500,
  minDecisionChoices: 2,
  maxDecisionChoices: 4,
  maxDecisionChoiceLength: 100,
  maxToolSummaryLength: 1000,
  // What the calls waiting for permission would do, per session: it's in the
  // session list, so 50 sessions' worth still fits a message well. Past it, a
  // call can't be allowed.
  maxCallDetailsBytes: 64 * 1024,
  maxIdTextLength: 200,
  // A machine's error shown on the page, like a refused answer.
  maxMachineErrorLength: 300,
  // Open outputs per session, and the size of one output's fields, so a session's
  // summary stays small.
  maxOpenOutputs: 20,
  maxOutputFieldsBytes: 8 * 1024,
  // Messages waiting for their session's turn to be over; the summary lists them.
  maxQueuedMessages: 20,
  // Claude Code's own questions: as many as its tool takes, how much of each
  // text is shown, and an answer in the person's own words.
  maxAskedQuestions: 4,
  maxQuestionOptions: 4,
  maxQuestionTextLength: 1000,
  maxOwnAnswerLength: 2000,
  // Handing off, as percents of a conversation's most tokens. The automatic
  // limit has a floor, since a fresh conversation is never empty.
  maxHandoffNoteLength: 7000,
  minWarnPercent: 1,
  minAutoPercent: 20,
  maxHandoffPercent: 95,
  // Every loop needs a limit, and none can be larger than these (docs/TASKS.md).
  maxLoopRuns: 999,
  maxLoopDays: 7,
  // A loop's message and latest runs go in its session's summary. A longer
  // message, from the talos command, is cut there.
  maxLoopTextLength: 20_000,
  maxScheduleLength: 200,
  maxLoopRunsShown: 10,
  maxNameTextLength: 100,
  // Claude accounts per machine, and usage limits per account.
  maxAccounts: 10,
  maxAccountLimits: 10,
  // The page shrinks images before sending, so these are rarely reached.
  maxImagesPerMessage: 4,
  maxImageBase64Length: 3_000_000,
  // What a session says an image it shows is.
  maxImageCaptionLength: 200,
  maxFolders: 200,
  // What each machine keeps, and what the page shows from all of them.
  maxRecentFolders: 5,
  maxPathLength: 4096,
  maxIdentifierLength: 40,
  // Subfolders: a name can be as long as disks allow, and a list comes this
  // many names at a time.
  maxSubfolderNameLength: 255,
  maxSubfolderDepth: 100,
  maxSubfoldersListed: 500,
  maxSubfolderSearchLength: 100,
} as const;
