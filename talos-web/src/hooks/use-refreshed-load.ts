import { useCallback, useEffect, useRef, useState } from "react";
import { useRetriedLoad } from "@/hooks/use-retried-load";

type Numbered<Value> = { loaded: Value; isLatest: boolean };

// Loads once (trying again until it does), again whenever the page comes
// back into view, and whenever `reload` is called (after each change).
// Undefined until the first load; `hasFailed` while the latest try failed.
// shortcut: boards don't come over the page's socket, so someone else's change
// shows only when the page regains focus or makes a change of its own. Have the
// relay push board changes once several people (or managers) need them live.
export const useRefreshedLoad = <Value>(load: () => Promise<Value>): { value: Value | undefined; hasFailed: boolean; reload: () => Promise<void> } => {
  const [value, setValue] = useState<Value | undefined>(undefined);
  const [hasFailed, setHasFailed] = useState(false);
  const latestCall = useRef(0);
  useEffect(() => {
    setValue(undefined);
    setHasFailed(false);
  }, [load]);
  // Only the latest call's answer is shown: an older one that answers late
  // (a refresh from before a change, or another board's) is out of date.
  const numberedLoad = useCallback((): Promise<Numbered<Value>> => {
    latestCall.current += 1;
    const call = latestCall.current;
    return load().then(
      (loaded) => ({ loaded, isLatest: call === latestCall.current }),
      (error: unknown) => {
        if (call === latestCall.current) setHasFailed(true);
        throw error;
      },
    );
  }, [load]);
  const showIfLatest = useCallback(({ loaded, isLatest }: Numbered<Value>) => {
    if (!isLatest) return;
    setValue(loaded);
    setHasFailed(false);
  }, []);
  useRetriedLoad(numberedLoad, showIfLatest);
  // A refresh that fails keeps what is shown; the next one tries again.
  const reload = useCallback(() => numberedLoad().then(showIfLatest, () => {}), [numberedLoad, showIfLatest]);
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
  return { value, hasFailed, reload };
};
