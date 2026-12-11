import { useEffect } from "react";
import { RECONNECT_DELAY_MS } from "talos-shared";

// Tries again until it loads, so being offline or a deploy's 502 doesn't leave
// the page blank. Pass stable functions: a new one starts over.
export const useRetriedLoad = <Value>(load: () => Promise<Value>, onLoaded: (value: Value) => void) => {
  useEffect(() => {
    let isStopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const tryLoad = () =>
      load().then(
        (value) => !isStopped && onLoaded(value),
        () => {
          if (!isStopped) retryTimer = setTimeout(tryLoad, RECONNECT_DELAY_MS);
        },
      );
    tryLoad();
    return () => {
      isStopped = true;
      clearTimeout(retryTimer);
    };
  }, [load, onLoaded]);
};
