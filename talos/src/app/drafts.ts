// What's typed in each session's message box and not sent. It's kept while the
// session's chat is closed. A message that wasn't sent after all goes back in
// the box if its chat is open, and otherwise here, so it's never lost.
export const createDrafts = () => {
  const typed = new Map<string, string>();
  const boxes = new Map<string, (text: string) => void>();
  return {
    open: (sessionName: string, giveBack: (text: string) => void): void => {
      boxes.set(sessionName, giveBack);
      const draft = typed.get(sessionName);
      if (draft) giveBack(draft);
      typed.delete(sessionName);
    },
    close: (sessionName: string, text: string): void => {
      boxes.delete(sessionName);
      typed.set(sessionName, text);
    },
    giveBack: (sessionName: string, text: string): void => {
      const box = boxes.get(sessionName);
      if (box) return box(text);
      typed.set(sessionName, [text, typed.get(sessionName)].filter(Boolean).join("\n\n"));
    },
  };
};
export type Drafts = ReturnType<typeof createDrafts>;
