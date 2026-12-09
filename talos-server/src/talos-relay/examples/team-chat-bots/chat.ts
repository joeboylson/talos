// team-chat-bots' run: two teams' members ask their bots questions through a
// talos-relay hub. Each answer reaches only the member who asked; a bot from
// another team can't answer for one; a chattering bot is cut to its budget;
// and members are closed when they sign out or their sign-in runs out.
import { createRelay, RELAY_CLOSES } from "../../index";
import { connectClient, identifyPeer, parseOrNull, serveHub, until, type Client, type Peer } from "../kit/hub";
import { canAsk, describeChat, type ChatMessage, type Question } from "./view";

export type Teams = { botsByTeam: Record<string, string[]>; replies: Record<string, string>; questions: Question[] };
type Asked = { bot: string };

// Plenty for a bot answering people; far too few for one stuck in a loop.
const MESSAGES_PER_MINUTE = 20;
const CHATTER_BURST = 50;
const SHORT_SIGN_IN_MS = 50;

export const runChat = async (teams: Teams, say: (line: string) => void) => {
  let chatterHeard = 0;
  const relay = createRelay<Peer, string, object, Asked, never>({
    identify: identifyPeer,
    nothingReported: {},
    readDevices: async (team) => teams.botsByTeam[team] ?? [],
    deviceListMessage: (_team, bots, view) => JSON.stringify({ type: "bots", online: bots.filter((bot) => view.connectedDeviceIds.has(bot)) }),
    mergeFeed: (kept) => kept,
    onViewerMessage: (member, raw) => {
      const message = parseOrNull(raw);
      if (message?.type !== "ask") return;
      const bot = String(message.bot);
      const reply = (chat: ChatMessage) => relay.sendToViewer(member, JSON.stringify(chat));
      if (!canAsk(member.data.who.owner, relay.deviceData(bot)?.who.owner)) return reply({ type: "refused", bot });
      // The bot sees only the hub's id for the question, never who asked.
      const id = relay.rememberRequest(member, { bot });
      relay.sendToDevice(bot, JSON.stringify({ type: "ask", id, question: message.question }));
    },
    onDeviceMessage: (botSocket, raw) => {
      const message = parseOrNull(raw);
      const who = botSocket.data.who;
      if (who.kind !== "device") return;
      if (message?.type === "chatter") chatterHeard += 1;
      if (message?.type !== "answer") return;
      const taken = relay.takeRequest(who.owner, String(message.id), (asked) => asked.bot === who.deviceId);
      if (taken) relay.sendToViewer(taken.viewer, JSON.stringify({ type: "answer", bot: who.deviceId, text: String(message.text) }));
    },
    onError: (_socket, error) => say(`hub: ${error}`),
    onDeviceListFailed: (team, error) => say(`hub: couldn't send ${team}'s bots: ${error}`),
    limits: { maxMessagesPerWindow: MESSAGES_PER_MINUTE, budgetWindowMs: 60_000 },
  });
  const hub = serveHub(relay.websocketHandlers);
  const connectBot = (team: string, bot: string) =>
    connectClient(hub.url, { device: bot, owner: team }, (message, send) => {
      if (message.type === "ask") send({ type: "answer", id: message.id, text: teams.replies[bot] });
    });
  const answersTo = (member: Client) => member.received.filter((message) => message.type === "answer" || message.type === "refused");

  try {
    const bots = new Map<string, Client>();
    for (const [team, names] of Object.entries(teams.botsByTeam)) {
      for (const bot of names) bots.set(bot, await connectBot(team, bot));
    }
    const members = new Map<string, Client>();
    for (const { member, team } of teams.questions) {
      if (!members.has(member)) members.set(member, await connectClient(hub.url, { viewer: member, owner: team }));
    }
    teams.questions.forEach(({ member, bot, question }) => members.get(member)?.send({ type: "ask", bot, question }));
    const asked = (member: string) => teams.questions.filter((question) => question.member === member).length;
    await until(() => [...members].every(([member, client]) => answersTo(client).length === asked(member)));
    [...members].forEach(([member, client]) => describeChat(member, client.received).forEach(say));

    // The ops bot tries to answer a question the design team asked.
    const stolenId = bots.get("weather-bot")?.received.find((message) => message.type === "ask")?.id;
    bots.get("pager-bot")?.send({ type: "answer", id: stolenId, text: "sunny all day" });
    await Bun.sleep(50);
    const mia = members.get("mia");
    const miaAnswers = mia ? answersTo(mia).length : 0;
    say(`pager-bot answers mia's question with its id: ${miaAnswers === 1 ? "dropped" : "reached her"}`);

    const standup = bots.get("standup-bot");
    Array.from({ length: CHATTER_BURST }, (_, index) => standup?.send({ type: "chatter", index }));
    await Bun.sleep(100);
    say(`standup-bot sends ${CHATTER_BURST} messages at once; the hub passes on ${chatterHeard}`);

    const oli = await connectClient(hub.url, { viewer: "oli", owner: "ops", expiresInMs: String(SHORT_SIGN_IN_MS) });
    await Bun.sleep(SHORT_SIGN_IN_MS * 2);
    relay.pingAll();
    const isOliClosed = await until(() => oli.closedWith() === RELAY_CLOSES.expired.code);
    say(`oli's sign-in runs out; the next keep-alive closes him: ${isOliClosed ? "closed" : "still open"}`);

    relay.signOut("design");
    const isDesignClosed = await until(() => [...members.values()].every((member) => member.closedWith() === RELAY_CLOSES.signedOut.code));
    say(`the design team signs out everywhere: ${isDesignClosed ? "mia and noah closed" : "still open"}`);
    return {
      chats: Object.fromEntries([...members].map(([member, client]) => [member, answersTo(client)])),
      miaAnswers,
      chatterHeard,
      isOliClosed,
      isDesignClosed,
    };
  } finally {
    hub.stop();
  }
};
