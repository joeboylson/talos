import { useCallback, useEffect, useState } from "react";
import { useRetriedLoad } from "@/hooks/use-retried-load";

// Loads once (trying again until it does), again whenever the page comes
// back into view, and whenever `reload` is called (after each change).
// Undefined until the first load.
// shortcut: boards don't come over the page's socket, so someone else's change
// shows only when the page regains focus or makes a change of its own. Have the
// relay push board changes once several people (or managers) need them live.
export const useRefreshedLoad = <Value>(load: () => Promise<Value>): { value: Value | undefined; reload: () => Promise<void> } => {
  const [value, setValue] = useState<Value | undefined>(undefined);
  useEffect(() => setValue(undefined), [load]);
  useRetriedLoad(load, setValue);
  // A refresh that fails keeps what is shown; the next one tries again.
  const reload = useCallback(() => load().then(setValue, () => {}), [load]);
  useEffect(() => {
    const reloadIfShown = () => {
      if (document.visibilityState === "visible") void reload();
    };
    addEventListener("focus", reloadIfShown);
    document.addEventListener("visibilitychange", reloadIfShown);
    return () => {
      removeEventListener("focus", reloadIfShown);
      document.removeEventListener("visibilitychange", reloadIfShown);
    };
  }, [reload]);
  return { value, reload };
};
