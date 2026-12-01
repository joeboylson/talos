import { expect, test } from "bun:test";
import { createImageLoader } from "../../image-loader";

const session = { machineId: "m", sessionName: "fix" };
const image = { mediaType: "image/png" as const, dataBase64: "aGk=" };
const stay = () => new AbortController().signal;

test("images load one at a time, and one no longer shown is skipped", async () => {
  const asked: { imageId: string; requestId: string }[] = [];
  const loader = createImageLoader((_session, imageId, requestId) => asked.push({ imageId, requestId }) > 0);
  const gone = new AbortController();
  const [first, skipped, third] = [loader.load(session, "1", stay()), loader.load(session, "2", gone.signal), loader.load(session, "3", stay())];
  gone.abort();
  await Bun.sleep(0);
  expect(asked.map(({ imageId }) => imageId)).toEqual(["1"]);
  loader.takeAnswer({ type: "image", requestId: "someone-else", image });
  loader.takeAnswer({ type: "image", requestId: asked[0]!.requestId, image });
  expect(await first).toEqual({ image });
  expect(await skipped).toEqual({ problem: "Not shown" });
  await Bun.sleep(0);
  expect(asked.map(({ imageId }) => imageId)).toEqual(["1", "3"]);
  loader.takeAnswer({ type: "image", requestId: asked[1]!.requestId, problem: "no" });
  expect(await third).toEqual({ problem: "no" });
});

test("one that isn't sent, isn't answered or loses its connection doesn't hold up the next", async () => {
  const unsent = createImageLoader(() => false);
  expect(await unsent.load(session, "1", stay())).toEqual({ problem: "Not connected" });
  const unanswered = createImageLoader(() => true, 5);
  expect(await Promise.all([unanswered.load(session, "1", stay()), unanswered.load(session, "2", stay())])).toEqual([{ problem: "No answer" }, { problem: "No answer" }]);
  const dropped = createImageLoader(() => true);
  const loading = dropped.load(session, "1", stay());
  await Bun.sleep(0);
  dropped.dropAll();
  expect(await loading).toEqual({ problem: "Not connected" });
});
