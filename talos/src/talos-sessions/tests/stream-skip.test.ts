import { expect, test } from "bun:test";
import { SESSION_LIMITS } from "../limits";
import { followStream } from "../runner/stream";
import { eventListeners, heldSessions, type HeldSession } from "../runner/store";

// A line too long is dropped whole: the rest of it, read in a later chunk up
// to its newline, isn't read as a line of its own, even when it parses.
test("the end of a line dropped for its length isn't read as a line", async () => {
  const usageLine = (utilization: number) => `${JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization, resetsAt: 1 } } } })}\n`;
  const encode = (text: string) => new TextEncoder().encode(text);
  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encode("x".repeat(SESSION_LIMITS.maxStreamLineBytes + 1)));
      controller.enqueue(encode(usageLine(0.5)));
      controller.enqueue(encode(usageLine(0.25)));
      controller.close();
    },
  });
  const sent: string[] = [];
  const listener = { desiredSize: 1, enqueue: (chunk: string) => sent.push(chunk), error: () => {} } as unknown as ReadableStreamDefaultController<string>;
  heldSessions.set("long", { heldId: "held-1", summary: {}, waitingPermissions: [] } as unknown as HeldSession);
  eventListeners.add(listener);
  try {
    await followStream("long", "held-1", stdout);
    expect(sent.filter((chunk) => chunk.includes("usage-limits"))).toHaveLength(1);
    expect(sent.join("")).toContain("\"percent\":25");
    expect(sent.join("")).not.toContain("\"percent\":50");
  } finally {
    eventListeners.delete(listener);
    heldSessions.delete("long");
  }
});
