import { expect, test } from "bun:test";
import { clearDrafts } from "../../components/message-composer";
import { isStillThere } from "../../page-state";

const withFakeStorage = (stored: Map<string, string>, run: () => void) => {
  const fakeStorage = {
    get length() { return stored.size; },
    key: (index: number) => [...stored.keys()][index] ?? null,
    removeItem: (key: string) => void stored.delete(key),
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: fakeStorage, configurable: true });
  try {
    run();
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
};

test("signing out clears every session's draft and nothing else", () => {
  const stored = new Map([["talos:draft:m1:web", "half a message"], ["talos:draft:m1:api", "another"], ["talos:theme", "dark"]]);
  withFakeStorage(stored, () => clearDrafts());
  expect([...stored.keys()]).toEqual(["talos:theme"]);
});

test("an ended session's draft goes; a running one's, and an offline machine's, stay", () => {
  const stored = new Map([["talos:draft:m1:web", "a"], ["talos:draft:m1:ended", "b"], ["talos:draft:m2:web", "c"], ["talos:theme", "dark"]]);
  const session = { sessionId: "web", name: "web", folderName: "talos", path: "/work", state: "idle" as const, asks: {}, openOutputs: [] };
  const machine = (machineId: string, sessions: (typeof session)[] | null) => ({ machineId, machineName: machineId, isConnected: sessions !== null, areFoldersReady: false, folders: null, recentFolders: null, sessions, accounts: null });
  withFakeStorage(stored, () => clearDrafts(isStillThere([machine("m1", [session]), machine("m2", null)])));
  expect([...stored.keys()]).toEqual(["talos:draft:m1:web", "talos:draft:m2:web", "talos:theme"]);
});
