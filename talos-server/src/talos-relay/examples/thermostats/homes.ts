// thermostats' run: a home's thermostats report through a talos-relay hub,
// the family's phone sees them all and warms the hall, the attic's goes
// offline (its last reading stays shown) and the hall's reconnects.
import { createRelay, RELAY_CLOSES } from "../../index";
import { connectClient, identifyPeer, parseOrNull, serveHub, until, type Client, type Peer } from "../kit/hub";
import { canSet, describeList, NOTHING_YET, thermostatList, type Homes, type Setting, type ThermostatLine } from "./view";

export type Reading = { home: string; thermostat: string } & { tempC: number; targetC: number };
export type HomesData = Homes & { readings: Reading[]; warmUp: { thermostat: string; targetC: number }; neighboursThermostat: string };

const listOf = (client: Client): ThermostatLine[] =>
  (client.received.filter((message) => message.type === "thermostats").at(-1)?.thermostats as ThermostatLine[] | undefined) ?? [];
const lineFor = (client: Client, thermostat: string) => listOf(client).find((line) => line.thermostat === thermostat);

export const runHomes = async (data: HomesData, say: (line: string) => void) => {
  const relay = createRelay<Peer, string, Setting, never, never>({
    identify: identifyPeer,
    nothingReported: NOTHING_YET,
    readDevices: async (home) => data.thermostatsByHome[home] ?? [],
    deviceListMessage: (_home, thermostats, view) => JSON.stringify({ type: "thermostats", thermostats: thermostatList(thermostats, view) }),
    mergeFeed: (kept) => kept,
    onDeviceMessage: (thermostat, raw) => {
      const message = parseOrNull(raw);
      if (message?.type === "reading") relay.keepReport(thermostat, { tempC: Number(message.tempC), targetC: Number(message.targetC) });
    },
    onViewerMessage: (phone, raw) => {
      const message = parseOrNull(raw);
      const thermostat = String(message?.thermostat);
      if (message?.type !== "set-target") return;
      if (!canSet(phone.data.who.owner, relay.deviceData(thermostat)?.who.owner)) {
        return relay.sendToViewer(phone, JSON.stringify({ type: "refused", thermostat }));
      }
      relay.sendToDevice(thermostat, JSON.stringify({ type: "set-target", targetC: message.targetC }));
    },
    onError: (_socket, error) => say(`hub: ${error}`),
    onDeviceListFailed: (home, error) => say(`hub: couldn't send ${home}'s list: ${error}`),
    // A home's phone needs no more than a few updates a second.
    limits: { deviceListCoalesceMs: 50 },
  });
  const hub = serveHub(relay.websocketHandlers);

  // Each thermostat answers a new target with a fresh reading.
  const connectThermostat = (reading: Reading) =>
    connectClient(hub.url, { device: reading.thermostat, owner: reading.home }, (message, send) => {
      if (message.type === "set-target") send({ type: "reading", tempC: reading.tempC, targetC: message.targetC });
    });

  try {
    const phone = await connectClient(hub.url, { viewer: "phone", owner: "parks" });
    const thermostats = new Map<string, Client>();
    for (const reading of data.readings) {
      const thermostat = await connectThermostat(reading);
      thermostat.send({ type: "reading", tempC: reading.tempC, targetC: reading.targetC });
      thermostats.set(reading.thermostat, thermostat);
    }
    const parksThermostats = data.thermostatsByHome.parks ?? [];
    await until(() => listOf(phone).filter((line) => line.tempC !== null).length === parksThermostats.length);
    say("the parks' phone sees:");
    describeList(listOf(phone)).forEach((line) => say(`  ${line}`));

    const { thermostat: warmed, targetC } = data.warmUp;
    phone.send({ type: "set-target", thermostat: warmed, targetC });
    const isWarmed = await until(() => lineFor(phone, warmed)?.targetC === targetC);
    say(`the phone sets the ${warmed} to ${targetC}°: ${isWarmed ? "done" : "never arrived"}`);

    phone.send({ type: "set-target", thermostat: data.neighboursThermostat, targetC: 30 });
    const isRefused = await until(() => phone.received.some((message) => message.type === "refused"));
    say(`the phone tries the neighbours' ${data.neighboursThermostat}: ${isRefused ? "refused" : "not refused"}`);

    thermostats.get("attic")?.close();
    await until(() => lineFor(phone, "attic")?.isOnline === false);
    const oldHall = thermostats.get(warmed);
    const hallReading = data.readings.find((reading) => reading.thermostat === warmed);
    if (hallReading) await connectThermostat(hallReading);
    await until(() => oldHall?.closedWith() === RELAY_CLOSES.replaced.code);
    say(`the attic goes offline; the ${warmed} reconnects (its old connection closed: ${oldHall?.closedWith() === RELAY_CLOSES.replaced.code ? "replaced" : "still open"})`);
    await until(() => lineFor(phone, warmed)?.isOnline === true);
    say("the phone now sees:");
    describeList(listOf(phone)).forEach((line) => say(`  ${line}`));
    return { phoneList: listOf(phone), isWarmed, isRefused };
  } finally {
    hub.stop();
  }
};
