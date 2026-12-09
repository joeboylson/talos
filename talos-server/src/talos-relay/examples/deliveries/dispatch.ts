// deliveries' run: couriers of two companies report each stop through a
// talos-relay hub. A dispatcher who opens late still sees each route so far,
// a finished route leaves every board, and no company sees another's.
import { createRelay } from "../../index";
import { connectClient, identifyPeer, parseOrNull, serveHub, until, type Client, type Peer } from "../kit/hub";
import { applyToBoard, describeBoard, mergeStops, type Board, type DispatchMessage, type Stop } from "./view";

type Update = { company: string; courier: string; route: string } & Stop;
export type Day = {
  couriersByCompany: Record<string, string[]>;
  morning: Update[];
  afternoon: Update[];
  finished: { courier: string; route: string };
};

const boardOf = (client: Client): Board =>
  client.received.filter((message) => message.type === "route" || message.type === "route-done").reduce<Board>((board, message) => applyToBoard(board, message as DispatchMessage), new Map());

export const runDay = async (day: Day, say: (line: string) => void) => {
  const send = (message: DispatchMessage) => JSON.stringify(message);
  const relay = createRelay<Peer, string, object, never, Stop>({
    identify: identifyPeer,
    nothingReported: {},
    readDevices: async (company) => day.couriersByCompany[company] ?? [],
    deviceListMessage: (_company, couriers, view) =>
      JSON.stringify({ type: "couriers", couriers: couriers.map((courier) => ({ courier, isOnline: view.connectedDeviceIds.has(courier) })) }),
    mergeFeed: mergeStops,
    onDeviceMessage: (courierSocket, raw) => {
      const message = parseOrNull(raw);
      const who = courierSocket.data.who;
      if (who.kind !== "device") return;
      const { deviceId: courier, owner: company } = who;
      const route = String(message?.route);
      if (message?.type === "stop") {
        const stop = { stop: String(message.stop), status: String(message.status) };
        relay.keepFeed(courier, route, [stop]);
        return relay.sendToViewers(company, send({ type: "route", courier, route, stops: [stop] }));
      }
      if (message?.type === "route-done") {
        relay.endFeed(courier, route);
        relay.sendToViewers(company, send({ type: "route-done", courier, route }));
      }
    },
    onViewerMessage: () => {},
    // A dispatcher who opens late gets every route kept so far, offline
    // couriers' too.
    onViewerOpened: (dispatcher) => {
      const company = dispatcher.data.who.owner;
      (relay.deviceList(company) ?? []).forEach((courier) =>
        relay.feedNames(courier).forEach((route) => relay.sendToViewer(dispatcher, send({ type: "route", courier, route, stops: relay.feed(courier, route) }))),
      );
    },
    onError: (_socket, error) => say(`hub: ${error}`),
    onDeviceListFailed: (company, error) => say(`hub: couldn't send ${company}'s couriers: ${error}`),
  });
  const hub = serveHub(relay.websocketHandlers);
  const sendUpdates = (couriers: Map<string, Client>, updates: Update[]) =>
    updates.forEach(({ courier, route, stop, status }) => couriers.get(courier)?.send({ type: "stop", route, stop, status }));
  const keptStops = () => [...relay.feedNames("ana"), ...relay.feedNames("ben")].length;

  try {
    const pedalDesk = await connectClient(hub.url, { viewer: "desk", owner: "pedal" });
    const couriers = new Map<string, Client>();
    for (const [company, names] of Object.entries(day.couriersByCompany)) {
      for (const courier of names) couriers.set(courier, await connectClient(hub.url, { device: courier, owner: company }));
    }
    sendUpdates(couriers, day.morning);
    await until(() => keptStops() === 2 && relay.feed("ana", "north").length === 2 && boardOf(pedalDesk).size === 1);
    say("morning: swift's couriers are out; swift's desk opens late and sees");

    const swiftDesk = await connectClient(hub.url, { viewer: "desk", owner: "swift" });
    await until(() => boardOf(swiftDesk).size === 2);
    describeBoard(boardOf(swiftDesk)).forEach((line) => say(`  ${line}`));

    sendUpdates(couriers, day.afternoon);
    const { courier, route } = day.finished;
    couriers.get(courier)?.send({ type: "route-done", route });
    await until(() => boardOf(swiftDesk).size === 1 && (boardOf(swiftDesk).get("ben/harbour")?.length ?? 0) === 2);
    say(`afternoon: ${courier} finishes ${route}; swift's desk now sees`);
    describeBoard(boardOf(swiftDesk)).forEach((line) => say(`  ${line}`));

    const nightDesk = await connectClient(hub.url, { viewer: "night-desk", owner: "swift" });
    await until(() => boardOf(nightDesk).size === 1);
    say(`swift's night desk opens and sees ${[...boardOf(nightDesk).keys()].join(", ")}`);
    say(`pedal's desk only ever saw ${[...boardOf(pedalDesk).keys()].join(", ")}`);
    return { swiftDesk: boardOf(swiftDesk), nightDesk: boardOf(nightDesk), pedalDesk: boardOf(pedalDesk) };
  } finally {
    hub.stop();
  }
};
