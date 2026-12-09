// The pure part of team-chat-bots: who may ask which bot, and how a member's
// chat reads.
export type Question = { member: string; team: string; bot: string; question: string };
export type ChatMessage = { type: "answer"; bot: string; text: string } | { type: "refused"; bot: string };

// A member may ask only their own team's bots, and only one that's online.
export const canAsk = (memberTeam: string, botTeam: string | undefined): boolean => botTeam === memberTeam;

export const describeChat = (member: string, messages: readonly Record<string, unknown>[]): string[] =>
  messages.flatMap((message) => {
    if (message.type === "answer") return [`${member} ← ${message.bot}: ${message.text}`];
    if (message.type === "refused") return [`${member} ← hub: ${message.bot} isn't one of your team's bots`];
    return [];
  });
