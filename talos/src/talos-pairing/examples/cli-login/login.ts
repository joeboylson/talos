// The run: `jot login` on a laptop. It prints a code, waits while Rosa opens
// the site and types it, checks it was her, and keeps the key it gets.
import { pairDevice } from "../../index";
import { createExampleHub, memoryStore, QUICK_CHECKS } from "../kit/kit";
import { loggedIn, loginPrompt, waitingDots } from "./view";

export type Login = { deviceName: string; owner: string; service: string };
export const ENTERED_ON_CHECK = 3;

export const runLogin = async ({ deviceName, owner, service }: Login, say: (line: string) => void): Promise<string | null> => {
  const hub = createExampleHub((checkNumber, exampleHub) => {
    if (checkNumber === ENTERED_ON_CHECK) exampleHub.enterNewestCode(owner);
  });
  let checks = 0;
  const paired = await pairDevice({
    ...QUICK_CHECKS,
    hub: service,
    deviceName,
    calls: hub.calls,
    store: memoryStore(),
    confirmApprover: async (approver) => approver === owner,
    onCode: ({ code }) => say(loginPrompt(service, code)),
    onStillWaiting: () => say(waitingDots((checks += 1))),
  });
  if (!paired.ok) return null;
  say(loggedIn(paired.approver, paired.key));
  return paired.key;
};
