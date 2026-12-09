// The run: a TV and a phone talk to the streaming hub over localhost.
import { startStreamingHub, type Viewer } from "./hub";
import { tvScreen, typeOnPhone } from "./view";

type TvRun = { shows: string[]; strangerStatus: number; pairedTvs: unknown[] };

export const runTvSignIn = async (viewers: Viewer[], tvName: string, viewerId: string, say: (line: string) => void): Promise<TvRun> => {
  const hub = startStreamingHub(viewers);
  const post = async (path: string, body: Record<string, string>) =>
    fetch(`${hub.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const showsWith = (key: string) => fetch(`${hub.url}/tv/shows`, { headers: { "x-tv-key": key } });
  try {
    const { pairingId, code } = (await (await post("/tv/start", { tvName })).json()) as { pairingId: string; code: string };
    say(tvScreen("code", code));
    say(`hub:   ${JSON.stringify(await (await post("/tv/check", { pairingId })).json())}`);

    const typed = typeOnPhone(code);
    const approved = (await (await post("/phone/approve", { code: typed, viewerId })).json()) as { deviceName: string };
    say(`phone: typed "${typed}", linked "${approved.deviceName}"`);

    const checked = (await (await post("/tv/check", { pairingId })).json()) as { by: string };
    say(tvScreen("approved", checked.by));
    const { key } = (await (await post("/tv/collect", { pairingId })).json()) as { key: string };
    say(`TV:    got its key, collecting again: ${(await post("/tv/collect", { pairingId })).status}`);

    const { shows } = (await (await showsWith(key)).json()) as { shows: string[] };
    say(tvScreen("shows", shows.join(", ")));
    const strangerStatus = (await showsWith(`${key.split(".")[0]}.guessed-secret`)).status;
    say(`hub:   a TV with a guessed secret gets ${strangerStatus}`);
    return { shows, strangerStatus, pairedTvs: hub.pairedTvs() };
  } finally {
    hub.stop();
  }
};
