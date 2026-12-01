import type { SessionStatus } from "talos-shared";

// What the session said when it was asked (plus the session runner's "pending"
// and "no-response"). "Working" has no word of its own: the session's group
// says what it's doing now, and this could be older.
const STATUS_WORDS: Record<SessionStatus["state"], string | null> = {
  working: null,
  waiting: "Waiting",
  done: "Done",
  stuck: "Stuck",
  pending: "Asking…",
  "no-response": "No response",
};

export const SessionStatusNote = ({ status: { state, note } }: { status: SessionStatus }) => {
  const word = STATUS_WORDS[state];
  if (!word && !note) return null;
  return (
    <p className="truncate text-sm text-muted-foreground" title={note || undefined}>
      {word && <span className={state === "stuck" ? "tag text-destructive" : "tag text-foreground"}>{word}</span>}
      {word && note && " · "}
      <bdi>{note}</bdi>
    </p>
  );
};
