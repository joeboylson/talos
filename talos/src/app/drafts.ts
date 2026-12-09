// What's typed in each session's message box and not sent. It's kept while the
// session's chat is closed. A message that wasn't sent after all goes back in
// the box if its chat is open, and otherwise here, so it's never lost.
export const createDrafts = () => {
  const typed = new Map<string, string>();
  const boxes = new Map<string, (text: string) => void>();
  return {
    open: (sessionId: string, giveBack: (text: string) => void): void => {
      boxes.set(sessionId, giveBack);
      const draft = typed.get(sessionId);
      if (draft) giveBack(draft);
      typed.delete(sessionId);
    },
    close: (sessionId: string, text: string): void => {
      boxes.delete(sessionId);
      typed.set(sessionId, text);
    },
    giveBack: (sessionId: string, text: string): void => {
      const box = boxes.get(sessionId);
      if (box) return box(text);
      typed.set(sessionId, [text, typed.get(sessionId)].filter(Boolean).join("\n\n"));
    },
  };
};
export type Drafts = ReturnType<typeof createDrafts>;
