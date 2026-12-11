import { expect, test } from "bun:test";
import { LOCAL_STATUS_PORT, LOCAL_STATUS_URL, createLogger } from "talos-shared";
import { answerLocalStatusRequest } from "../../local-status-server";

const answer = answerLocalStatusRequest({
  allowedOrigin: "http://localhost:7070",
  readLocalStatus: () => ({ machineName: "work-mac", isConnected: true }),
  log: createLogger("quiet", () => {}, () => {}),
});
const requestWithHost = (host: string) => answer(new Request(LOCAL_STATUS_URL, { headers: { host } }));

test("refuses a request whose Host isn't loopback, as a DNS-rebinding site's would be", () => {
  expect(requestWithHost(`evil.example:${LOCAL_STATUS_PORT}`).status).toBe(403);
  expect(requestWithHost(`127.0.0.1:${LOCAL_STATUS_PORT}`).status).toBe(200);
});
