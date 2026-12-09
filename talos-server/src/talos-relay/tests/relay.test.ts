import { afterEach, describe, expect, test } from "bun:test";
import { createRelay, RELAY_CLOSES, steadyNow, type RelayOptions, type RelaySocket, type Who } from "../index";

// Fake sockets: the relay's handlers run on them without a network. send
// answers what Bun's does: 1 sent, -1 queued while backed up, 0 dropped.
type Data = { who: Who; name: string };
type Fake = { data: Data; sent: string[]; pinged: number; closedWith: number | null; sendStatus: number; send: (text: string) => number; ping: () => void; close: (code: number) => void };
const fake = (who: Who, name = "x"): Fake => {
  const socket: Fake = {
    data: { who, name },
    sent: [],
    pinged: 0,
    closedWith: null,
    sendStatus: 1,
    send: (text) => (socket.sendStatus === 1 && socket.sent.push(text), socket.sendStatus),
    ping: () => void (socket.pinged += 1),
    close: (code) => void (socket.closedWith = code),
  };
  return socket;
};
const device = (deviceId: string, owner: string, checkedAtMs = steadyNow()) => fake({ kind: "device", deviceId, owner, checkedAtMs }, deviceId);
const viewer = (owner: string, { expiresAtMs = Date.now() + 60_000, checkedAtMs = steadyNow() } = {}) =>
  fake({ kind: "viewer", owner, expiresAtMs, checkedAtMs });
const asSocket = (socket: Fake) => socket as unknown as RelaySocket<Data>;

type Report = { temp: number | null };
type Device = { id: string };
const timers: (() => void)[] = [];
afterEach(() => timers.splice(0).forEach((stop) => stop()));

const setUp = (extra: Partial<RelayOptions<Data, Device, Report, string>> = {}, devicesByOwner: Record<string, string[]> = {}) => {
  const heard: string[] = [];
  const errors: unknown[] = [];
  let reads = 0;
  const relay = createRelay<Data, Device, Report, { asked: string }, string>({
    identify: (data) => data.who,
    nothingReported: { temp: null },
    readDevices: async (owner) => (reads++, (devicesByOwner[owner] ?? []).map((id) => ({ id }))),
    deviceListMessage: (owner, devices, view) =>
      JSON.stringify({ owner, devices: devices.map(({ id }) => ({ id, temp: view.shownReports.get(id)?.temp ?? null, isOnline: view.connectedDeviceIds.has(id) })) }),
    mergeFeed: (kept, added) => [...kept, ...added].slice(-3),
    onDeviceMessage: (socket, raw) => void heard.push(`${socket.data.name}: ${raw}`),
    onViewerMessage: (_socket, raw) => void heard.push(`viewer: ${raw}`),
    onError: (_socket, error) => void errors.push(error),
    onDeviceListFailed: (_owner, error) => void errors.push(error),
    limits: { deviceListCoalesceMs: 0 },
    ...extra,
  });
  const handlers = relay.websocketHandlers as unknown as Record<string, (...args: unknown[]) => void>;
  const open = async (socket: Fake) => {
    handlers.open?.(socket);
    await Bun.sleep(1);
    return socket;
  };
  const say = (socket: Fake, text: string) => handlers.message?.(socket, text);
  const close = async (socket: Fake) => {
    handlers.close?.(socket);
    await Bun.sleep(1);
  };
  return { relay, handlers, open, say, close, heard, errors, reads: () => reads };
};
const lastList = (socket: Fake) => JSON.parse(socket.sent.filter((text) => text.startsWith('{"owner"')).at(-1) ?? "null");

describe("carrying messages", () => {
  test("each message goes to the program unread, with who sent it", async () => {
    const { open, say, heard } = setUp();
    const thermostat = await open(device("hall", "ann"));
    const phone = await open(viewer("ann"));
    say(thermostat, "not json at all");
    say(phone, '{"set":21}');
    expect(heard).toEqual(["hall: not json at all", 'viewer: {"set":21}']);
  });

  test("sends to viewers reach only that owner's", async () => {
    const { relay, open } = setUp();
    const anns = await open(viewer("ann"));
    const bobs = await open(viewer("bob"));
    const before = bobs.sent.length;
    relay.sendToViewers("ann", "hello ann");
    expect(anns.sent.at(-1)).toBe("hello ann");
    expect(bobs.sent.length).toBe(before);
  });

  test("a send to a device that isn't connected says so", async () => {
    const { relay, open } = setUp();
    const hall = await open(device("hall", "ann"));
    expect(relay.sendToDevice("hall", "go")).toBe(true);
    expect(hall.sent).toEqual(["go"]);
    expect(relay.sendToDevice("attic", "go")).toBe(false);
  });

  test("a send Bun drops says so; one it queues still counts", async () => {
    const { relay, open } = setUp();
    const hall = await open(device("hall", "ann"));
    hall.sendStatus = 0;
    expect(relay.sendToDevice("hall", "go")).toBe(false);
    hall.sendStatus = -1;
    expect(relay.sendToDevice("hall", "go")).toBe(true);
  });

  test("a handler's error is that socket's, not everyone's", async () => {
    const { open, say, errors } = setUp({ onDeviceMessage: () => { throw new Error("bad"); } });
    const hall = await open(device("hall", "ann"));
    expect(() => say(hall, "x")).not.toThrow();
    expect(errors).toHaveLength(1);
  });
});

describe("devices", () => {
  test("a newer connection replaces the older, and the older closing late changes nothing", async () => {
    const { relay, open, close } = setUp();
    const first = await open(device("hall", "ann"));
    const second = await open(device("hall", "ann"));
    expect(first.closedWith).toBe(RELAY_CLOSES.replaced.code);
    await close(first);
    expect(relay.connectedDeviceIds("ann")).toEqual(["hall"]);
    expect(relay.sendToDevice("hall", "go")).toBe(true);
    expect(second.sent).toEqual(["go"]);
  });

  test("a removed device is cut off, and so is one whose check began before the removal", async () => {
    const { relay, open } = setUp();
    const checkedAtMs = steadyNow();
    const hall = await open(device("hall", "ann"));
    relay.removeDevice("hall");
    expect(hall.closedWith).toBe(RELAY_CLOSES.removed.code);
    const late = await open(device("hall", "ann", checkedAtMs));
    expect(late.closedWith).toBe(RELAY_CLOSES.removed.code);
    const paired = await open(device("hall", "ann", steadyNow() + 1));
    expect(paired.closedWith).toBeNull();
  });

  test("its program data can change while it's connected", async () => {
    const { relay, open } = setUp();
    await open(device("hall", "ann"));
    relay.updateDevice("hall", (data) => ({ ...data, name: "landing" }));
    expect(relay.deviceData("hall")?.name).toBe("landing");
  });
});

describe("reports and the device list", () => {
  test("a viewer opening gets the owner's device list, and each connect or disconnect sends it again", async () => {
    const { open, close } = setUp({}, { ann: ["hall", "attic"] });
    const phone = await open(viewer("ann"));
    expect(lastList(phone).devices).toEqual([
      { id: "hall", temp: null, isOnline: false },
      { id: "attic", temp: null, isOnline: false },
    ]);
    const hall = await open(device("hall", "ann"));
    expect(lastList(phone).devices[0].isOnline).toBe(true);
    await close(hall);
    expect(lastList(phone).devices[0].isOnline).toBe(false);
  });

  test("the last report stays shown while the device is offline, but the live one goes", async () => {
    const { relay, open, close } = setUp({}, { ann: ["hall"] });
    const phone = await open(viewer("ann"));
    const hall = await open(device("hall", "ann"));
    relay.keepReport(asSocket(hall), { temp: 19.5 });
    await Bun.sleep(5);
    expect(lastList(phone).devices[0]).toEqual({ id: "hall", temp: 19.5, isOnline: true });
    await close(hall);
    expect(lastList(phone).devices[0]).toEqual({ id: "hall", temp: 19.5, isOnline: false });
    expect(relay.liveReport("hall")).toBeUndefined();
    await open(device("hall", "ann"));
    expect(relay.liveReport("hall")).toEqual({ temp: null });
    expect(relay.shownReport("hall")).toEqual({ temp: 19.5 });
  });

  test("a burst of reports is one list, built from the kept read", async () => {
    const { relay, open, reads } = setUp({ limits: { deviceListCoalesceMs: 20 } }, { ann: ["hall"] });
    const phone = await open(viewer("ann"));
    const hall = await open(device("hall", "ann"));
    const [listsBefore, readsBefore] = [phone.sent.length, reads()];
    Array.from({ length: 50 }, (_, index) => relay.keepReport(asSocket(hall), { temp: index }));
    await Bun.sleep(60);
    expect(phone.sent.length - listsBefore).toBe(1);
    expect(reads() - readsBefore).toBe(0);
    expect(lastList(phone).devices[0].temp).toBe(49);
  });

  test("an older read finishing last never sends its older list", async () => {
    const pending: ((devices: Device[]) => void)[] = [];
    const { relay, open } = setUp({ readDevices: () => new Promise((resolve) => pending.push(resolve)) });
    const phone = viewer("ann");
    void open(phone);
    await Bun.sleep(1);
    pending.shift()?.([]);
    await Bun.sleep(1);
    const before = phone.sent.length;
    const older = relay.refreshDeviceList("ann");
    const newer = relay.refreshDeviceList("ann");
    pending[1]?.([{ id: "new" }]);
    await newer;
    pending[0]?.([{ id: "old" }]);
    await older;
    expect(phone.sent.slice(before).map((text) => JSON.parse(text).devices.map(({ id }: Device) => id))).toEqual([["new"]]);
  });
});

describe("feeds", () => {
  test("entries are kept with the program's merge, until the feed ends or the device is removed", async () => {
    const { relay, open } = setUp();
    await open(device("hall", "ann"));
    relay.keepFeed("hall", "log", ["a", "b"]);
    relay.keepFeed("hall", "log", ["c", "d"]);
    relay.keepFeed("hall", "alarms", ["x"]);
    expect(relay.feed("hall", "log")).toEqual(["b", "c", "d"]);
    expect(relay.feedNames("hall")).toEqual(["log", "alarms"]);
    relay.endFeed("hall", "alarms");
    expect(relay.feedNames("hall")).toEqual(["log"]);
    relay.removeDevice("hall");
    expect(relay.feed("hall", "log")).toEqual([]);
  });
});

describe("remembered requests", () => {
  test("an answer reaches only the viewer that asked, only once, and only if it's the answer", async () => {
    const { relay, open } = setUp();
    const asking = await open(viewer("ann"));
    await open(viewer("ann"));
    const id = relay.rememberRequest(asSocket(asking), { asked: "temp" });
    expect(relay.takeRequest("bob", id, () => true)).toBeNull();
    expect(relay.takeRequest("ann", id, (request) => request.asked === "humidity")).toBeNull();
    expect(relay.takeRequest("ann", id, (request) => request.asked === "temp")?.viewer).toBe(asSocket(asking));
    expect(relay.takeRequest("ann", id, () => true)).toBeNull();
  });

  test("each viewer forgets its oldest past the cap", async () => {
    const { relay, open } = setUp({ limits: { maxRequestsPerViewer: 2 } });
    const phone = asSocket(await open(viewer("ann")));
    const [first, second, third] = ["a", "b", "c"].map((asked) => relay.rememberRequest(phone, { asked }));
    expect(relay.takeRequest("ann", first!, () => true)).toBeNull();
    expect(relay.takeRequest("ann", second!, () => true)).not.toBeNull();
    expect(relay.takeRequest("ann", third!, () => true)).not.toBeNull();
  });
});

describe("viewers", () => {
  test("a backed-up viewer's sends wait for it to drain, in order", async () => {
    const { relay, handlers, open } = setUp();
    const phone = await open(viewer("ann"));
    phone.sendStatus = 0;
    relay.sendToViewer(asSocket(phone), "one");
    relay.sendToViewer(asSocket(phone), "two");
    phone.sendStatus = 1;
    handlers.drain?.(phone);
    expect(phone.sent.slice(-2)).toEqual(["one", "two"]);
  });

  test("a viewer too far behind is closed", async () => {
    const { relay, open } = setUp({ limits: { maxWaitingViewerBytes: 10 } });
    const phone = await open(viewer("ann"));
    phone.sendStatus = 0;
    relay.sendToViewer(asSocket(phone), "12345");
    relay.sendToViewer(asSocket(phone), "1234567890");
    expect(phone.closedWith).toBe(RELAY_CLOSES.tooFarBehind.code);
  });

  test("signing out closes the owner's viewers, and one whose check began before it", async () => {
    const { relay, open } = setUp();
    const checkedAtMs = steadyNow();
    const anns = await open(viewer("ann"));
    const bobs = await open(viewer("bob"));
    relay.signOut("ann");
    expect(anns.closedWith).toBe(RELAY_CLOSES.signedOut.code);
    expect(bobs.closedWith).toBeNull();
    expect((await open(viewer("ann", { checkedAtMs }))).closedWith).toBe(RELAY_CLOSES.signedOut.code);
    expect((await open(viewer("ann", { checkedAtMs: steadyNow() + 1 }))).closedWith).toBeNull();
  });
});

describe("keep-alive and budgets", () => {
  test("each tick pings, sends the program's keep-alive to devices, closes the silent and the expired", async () => {
    const { relay, open } = setUp({ deviceKeepAliveText: "ping", closes: { expired: { code: 4100, reason: "expired" } } });
    const hall = await open(device("hall", "ann"));
    const phone = await open(viewer("ann"));
    const expired = await open(viewer("ann", { expiresAtMs: Date.now() - 1 }));
    relay.pingAll();
    expect(hall.sent).toContain("ping");
    expect(phone.pinged).toBe(1);
    expect(phone.sent).not.toContain("ping");
    expect(expired.closedWith).toBe(4100);
    relay.pingAll(steadyNow() + 76_000);
    expect(hall.closedWith).toBe(RELAY_CLOSES.silent.code);
    expect(phone.closedWith).toBe(RELAY_CLOSES.silent.code);
  });

  test("a tick closes the viewers the program says signed out elsewhere, and only those", async () => {
    const asked: string[][] = [];
    const recheckViewers = {
      findSignedOut: async (viewers: RelaySocket<Data>[]) => (asked.push(viewers.map(({ data }) => data.name)), viewers.filter(({ data }) => data.name === "old")),
      onFailed: () => {},
    };
    const { relay, open } = setUp({ recheckViewers });
    const stale = await open(fake({ kind: "viewer", owner: "ann", expiresAtMs: Date.now() + 60_000, checkedAtMs: steadyNow() }, "old"));
    const current = await open(viewer("ann"));
    relay.pingAll();
    await Bun.sleep(1);
    expect(asked).toEqual([["old", "x"]]);
    expect(stale.closedWith).toBe(RELAY_CLOSES.signedOut.code);
    expect(current.closedWith).toBeNull();
  });

  test("a tick removes the devices the program says were removed elsewhere, and only those", async () => {
    const recheckDevices = {
      findRemoved: async (devices: RelaySocket<Data>[]) => devices.filter(({ data }) => data.name === "attic"),
      onFailed: () => {},
    };
    const { relay, open } = setUp({ recheckDevices }, { ann: ["attic", "hall"] });
    const attic = await open(device("attic", "ann"));
    const hall = await open(device("hall", "ann"));
    relay.keepFeed("attic", "temps", ["20"]);
    relay.pingAll();
    await Bun.sleep(1);
    expect(attic.closedWith).toBe(RELAY_CLOSES.removed.code);
    expect(relay.feed("attic", "temps")).toEqual([]);
    expect(hall.closedWith).toBeNull();
  });

  test("a socket over its message or byte budget is dropped before the program sees it", async () => {
    const { open, say, heard } = setUp({ limits: { maxMessagesPerWindow: 3, maxBytesPerWindow: 10, budgetWindowMs: 60_000 } });
    const hall = await open(device("hall", "ann"));
    say(hall, "0123456789a");
    say(hall, "12345");
    say(hall, "12345");
    say(hall, "1");
    say(hall, "2");
    expect(heard).toEqual(["hall: 12345", "hall: 12345"]);
  });
});

test("it runs on Bun's real sockets", async () => {
  const relay = createRelay<Data, Device, Report, never, never>({
    identify: (data) => data.who,
    nothingReported: { temp: null },
    readDevices: async () => [],
    deviceListMessage: () => "list",
    mergeFeed: (kept) => kept,
    onDeviceMessage: (_socket, raw) => relay.sendToViewers("ann", `hall says ${raw}`),
    onViewerMessage: () => {},
    onError: () => {},
    onDeviceListFailed: () => {},
  });
  const server = Bun.serve<Data>({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, upgrader) => {
      const kind = new URL(request.url).searchParams.get("kind");
      const who: Who = kind === "device" ? { kind: "device", deviceId: "hall", owner: "ann", checkedAtMs: steadyNow() } : { kind: "viewer", owner: "ann", expiresAtMs: Date.now() + 60_000, checkedAtMs: steadyNow() };
      return upgrader.upgrade(request, { data: { who, name: kind ?? "" } }) ? undefined : new Response("?", { status: 400 });
    },
    websocket: relay.websocketHandlers,
  });
  timers.push(() => server.stop(true));
  const received: string[] = [];
  const phone = new WebSocket(`ws://127.0.0.1:${server.port}/?kind=viewer`);
  phone.onmessage = (event) => void received.push(String(event.data));
  await new Promise((resolve) => (phone.onopen = resolve));
  const hall = new WebSocket(`ws://127.0.0.1:${server.port}/?kind=device`);
  await new Promise((resolve) => (hall.onopen = resolve));
  hall.send("20.5");
  const giveUpAt = Date.now() + 2000;
  while (!received.includes("hall says 20.5") && Date.now() < giveUpAt) await Bun.sleep(5);
  expect(received).toContain("hall says 20.5");
  phone.close();
  hall.close();
});
