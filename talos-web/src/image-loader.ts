// Asks machines for the images their sessions showed.
import type { ImageAnswer } from "talos-shared";
import { IMAGE_WAIT_MS } from "@/constants";

type WithoutId<T> = T extends unknown ? Omit<T, "type" | "requestId"> : never;
export type LoadedImage = WithoutId<ImageAnswer>;
export type ImageSession = { machineId: string; sessionName: string };
export type LoadImage = (session: ImageSession, imageId: string, signal: AbortSignal) => Promise<LoadedImage>;

// One at a time, so a conversation full of big images can't back up the page's
// connection until the server closes it. One no longer shown is skipped.
export const createImageLoader = (ask: (session: ImageSession, imageId: string, requestId: string) => boolean, waitMs: number = IMAGE_WAIT_MS) => {
  const waiting = new Map<string, (loaded: LoadedImage) => void>();
  let last: Promise<unknown> = Promise.resolve();

  const askNow = (session: ImageSession, imageId: string) =>
    new Promise<LoadedImage>((resolve) => {
      const requestId = crypto.randomUUID();
      const finish = (loaded: LoadedImage) => {
        clearTimeout(timer);
        waiting.delete(requestId);
        resolve(loaded);
      };
      const timer = setTimeout(() => finish({ problem: "No answer" }), waitMs);
      waiting.set(requestId, finish);
      if (!ask(session, imageId, requestId)) finish({ problem: "Not connected" });
    });

  const load: LoadImage = (session, imageId, signal) => {
    const loaded = last.then(() => (signal.aborted ? { problem: "Not shown" } : askNow(session, imageId)));
    last = loaded;
    return loaded;
  };
  const takeAnswer = ({ requestId, ...answer }: ImageAnswer) => waiting.get(requestId)?.("image" in answer ? { image: answer.image } : { problem: answer.problem });
  // Their answers went to the connection that dropped.
  const dropAll = () => [...waiting.values()].forEach((finish) => finish({ problem: "Not connected" }));
  return { load, takeAnswer, dropAll };
};
