// A streaming service on localhost: a TV asks for a code, a viewer signed in
// on their phone types it, and the TV gets a key it then uses to load that
// viewer's shows. The service keeps only each key's hash.
import { createHash } from "node:crypto";
import { createMemoryPairingStore, createPairings, formatDeviceKey, parseDeviceKey } from "../../index";
import { MINUTE_MS } from "../kit/kit";

export type Viewer = { viewerId: string; name: string; continueWatching: string[] };
type PairedTv = { deviceId: string; keyHash: string; tvName: string; viewerId: string };

const hashOf = (secret: string): string => createHash("sha256").update(secret).digest("hex");
const LIMITS = { lifetimeMs: 15 * MINUTE_MS, maxWaiting: 50, maxWaitingPerSource: 3 };

export const startStreamingHub = (viewers: Viewer[]) => {
  const pairings = createPairings<Viewer>({ ...LIMITS, store: createMemoryPairingStore() });
  let pairedTvs: PairedTv[] = [];

  const routes: Record<string, (body: Record<string, string>, request: Request, source: string) => Response | Promise<Response>> = {
    "/tv/start": async (body, _request, source) => {
      const started = await pairings.start(body.tvName ?? "a TV", source);
      return started.ok ? Response.json(started) : Response.json(started, { status: 429 });
    },
    "/tv/check": async (body) => {
      const checked = await pairings.check(body.pairingId ?? "");
      return Response.json(checked.status === "approved" ? { status: "approved", by: checked.approver.name } : checked);
    },
    // The phone is already signed in; here that's just the viewer's id.
    "/phone/approve": async (body) => {
      const viewer = viewers.find((candidate) => candidate.viewerId === body.viewerId);
      if (!viewer) return new Response("not signed in", { status: 401 });
      const approved = await pairings.approve(body.code ?? "", viewer);
      return approved.ok ? Response.json(approved) : new Response(approved.reason, { status: 404 });
    },
    "/tv/collect": async (body) => {
      const collected = await pairings.collect(body.pairingId ?? "");
      if (!collected.ok) return new Response(collected.reason, { status: 404 });
      const { key, deviceName, approver } = collected;
      pairedTvs = [...pairedTvs, { deviceId: key.deviceId, keyHash: hashOf(key.secret), tvName: deviceName, viewerId: approver.viewerId }];
      return Response.json({ key: formatDeviceKey(key) });
    },
    "/tv/shows": (_body, request) => {
      const key = parseDeviceKey(request.headers.get("x-tv-key") ?? "");
      const tv = key && pairedTvs.find((candidate) => candidate.deviceId === key.deviceId && candidate.keyHash === hashOf(key.secret));
      const viewer = tv && viewers.find((candidate) => candidate.viewerId === tv.viewerId);
      return viewer ? Response.json({ viewer: viewer.name, shows: viewer.continueWatching }) : new Response("unknown TV", { status: 401 });
    },
  };

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request, bunServer) => {
      const route = routes[new URL(request.url).pathname];
      if (!route) return new Response("no such page", { status: 404 });
      const body = request.method === "POST" ? ((await request.json()) as Record<string, string>) : {};
      return route(body, request, bunServer.requestIP(request)?.address ?? "unknown");
    },
  });

  return { url: `http://127.0.0.1:${server.port}`, pairedTvs: () => pairedTvs, stop: () => server.stop(true) };
};
