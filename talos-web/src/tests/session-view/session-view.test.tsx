import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionEntry } from "talos-shared";
import { SessionView } from "../../components/session-view";
import { TooltipProvider } from "../../components/ui/tooltip";
import type { SessionRow } from "../../session-rows";

const sessionRow = { machineId: "m1", machineName: "atlas", sessionId: "web", path: "/work", folderAddress: null, state: "idle", isMachineConnected: true, isPromptShowing: false } as SessionRow;

test("what the person couldn't do in a session is shown in it", () => {
  const html = renderToStaticMarkup(
    <TooltipProvider>
      <SessionView sessionRow={sessionRow} isLoading={false} draftKey="atlas/web" entries={[]} waitingPrompts={[]} onSend={() => true} onAnswer={() => {}} onInterrupt={() => {}} onSendNow={() => {}} onHandOff={() => {}} onChangeHandoff={() => {}} onSaveLoop={() => {}} onStopLoop={() => {}} onAnswerPermission={() => {}} onAnswerQuestions={() => {}} onSetReplyLevel={() => {}} onRename={() => true} onStop={() => {}} onLoadImage={async () => ({ problem: "none" })} onReturnedTaken={() => {}} notice="atlas: That question closed" />
    </TooltipProvider>,
  );
  expect(html).toContain('<p role="alert" class="text-sm text-destructive">atlas: That question closed</p>');
});

// A live region announces its text, not its label.
test("what a session is doing is said in words a screen reader announces", () => {
  expect(viewOf({ state: "working" })).toMatch(/role="status"[^>]*><span class="sr-only">Working<\/span>/);
  expect(viewOf({ state: "idle" }, [{ text: "hi", imagePreviewUrls: [] }])).toMatch(/role="status"[^>]*>Sending<\/span>/);
});

const decision = { id: "d1", question: "Which one?", choices: ["A", "B"], atMs: 0 };
const viewOf = (row: Partial<SessionRow>, waitingPrompts: { text: string; imagePreviewUrls: string[] }[] = [], entries: SessionEntry[] = []) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <SessionView
        sessionRow={{ ...sessionRow, state: "needs-you", decision, ...row }}
        isLoading={false}
        draftKey="atlas/web"
        entries={entries}
        waitingPrompts={waitingPrompts}
        onSend={() => true}
        onAnswer={() => {}}
        onInterrupt={() => {}} onSendNow={() => {}} onHandOff={() => {}} onChangeHandoff={() => {}} onSaveLoop={() => {}} onStopLoop={() => {}}
        onAnswerPermission={() => {}} onAnswerQuestions={() => {}} onSetReplyLevel={() => {}} onRename={() => true} onStop={() => {}} onLoadImage={async () => ({ problem: "none" })}
        onReturnedTaken={() => {}}
        notice={null}
      />
    </TooltipProvider>,
  );

test("a question's buttons show once the turn is over; mid-turn with no permission listed, the page says it's not responding", () => {
  expect(viewOf({ isPromptShowing: false })).toContain("Which one?");
  const atPrompt = viewOf({ isPromptShowing: true });
  expect(atPrompt).toContain("Not responding");
  expect(atPrompt).not.toContain("Which one?");
});

test("a running turn can be interrupted, a permission prompt's included; a ready session can't", () => {
  expect(viewOf({ state: "working" })).toContain('aria-label="Interrupt"');
  expect(viewOf({ state: "needs-you", isPromptShowing: true })).toContain('aria-label="Interrupt"');
  expect(viewOf({ state: "idle" })).not.toContain('aria-label="Interrupt"');
});

test("messages waiting from other pages show, and this page's own show once", () => {
  const html = viewOf({ state: "working", waitingMessages: [{ id: "w1", text: "from my phone" }, { id: "w2", text: "from here" }] }, [{ text: "from here", imagePreviewUrls: [] }]);
  expect(html).toContain("from my phone");
  expect(html.split("from here").length - 1).toBe(1);
});

test("a permission prompt shows its tool and what it would do, with Allow and Deny", () => {
  const html = viewOf({ state: "needs-you", isPromptShowing: true, permissionAsks: [{ id: "t1", tool: "Bash", details: [{ name: "command", text: "rm -rf build" }] }] });
  expect(html).toContain("Bash");
  expect(html).toContain("rm -rf build");
  expect(html).toMatch(/>Allow<\/button>/);
  expect(html).toMatch(/>Deny<\/button>/);
  expect(html).not.toContain("Answer in the terminal");
});

test("an offline machine's session keeps its conversation, says Offline, and can't be answered or sent to", () => {
  const html = viewOf({ isMachineConnected: false });
  expect(html).toContain("Offline");
  expect(html).not.toContain("Which one?");
  expect(html).toMatch(/aria-label="Send"[^>]*disabled|disabled[^>]*aria-label="Send"/);
});

test("while the machine list is still coming, a session isn't called missing", () => {
  const html = renderToStaticMarkup(
    <TooltipProvider>
      <SessionView sessionRow={null} isLoading draftKey="atlas/web" entries={[]} waitingPrompts={[]} onSend={() => true} onAnswer={() => {}} onInterrupt={() => {}} onSendNow={() => {}} onHandOff={() => {}} onChangeHandoff={() => {}} onSaveLoop={() => {}} onStopLoop={() => {}} onAnswerPermission={() => {}} onAnswerQuestions={() => {}} onSetReplyLevel={() => {}} onRename={() => true} onStop={() => {}} onLoadImage={async () => ({ problem: "none" })} onReturnedTaken={() => {}} notice={null} />
    </TooltipProvider>,
  );
  expect(html).not.toContain("No such session");
});

test("each waiting message can be sent now while a turn runs; one still on its way, or offline, can't", () => {
  const own = [{ text: "from here", imagePreviewUrls: [] }, { text: "on its way", imagePreviewUrls: [] }];
  const waitingMessages = [{ id: "w1", text: "from my phone" }, { id: "w2", text: "from here" }];
  const countIn = (html: string) => html.split("Send now").length - 1;
  expect(countIn(viewOf({ state: "working", waitingMessages }, own))).toBe(2);
  expect(countIn(viewOf({ state: "needs-you", isPromptShowing: true, waitingMessages }, own))).toBe(2);
  expect(countIn(viewOf({ state: "idle", waitingMessages }, own))).toBe(0);
  expect(countIn(viewOf({ state: "working", isMachineConnected: false, waitingMessages }, own))).toBe(0);
});

test("Claude's own questions show whole, not as a permission, and stay while the machine is offline", () => {
  const questions = [{ question: "Which size?", header: "Size", options: [{ label: "Small", description: "Fits the tray" }, { label: "Large", description: "" }], multiSelect: false }];
  const row = { state: "needs-you", isPromptShowing: true, permissionAsks: [{ id: "t1", tool: "AskUserQuestion", details: null, questions }] } as Partial<SessionRow>;
  const html = viewOf(row);
  ["Which size?", "Small", "Fits the tray", "Large", ">Answer</button>", ">Dismiss</button>"].forEach((text) => expect(html).toContain(text));
  expect(html).not.toContain(">Allow<");
  expect(viewOf({ ...row, isMachineConnected: false })).toContain("Which size?");
});

test("a session's newest progress shows three thin bars at a time under the box, dimmed when it's old", () => {
  const bars = ["One", "Two", "Three", "Four"].map((label) => ({ label, done: 36, doing: 20, total: 66 }));
  const progress = { id: "p1", atMs: 100, bars, counts: [], notes: [] };
  const html = viewOf({ state: "idle", progress });
  ["One", "Three", "36/66", 'aria-valuetext="36 done, 20 in progress, 10 not started"', 'aria-label="Later bars"'].forEach((text) => expect(html).toContain(text));
  expect(html).not.toContain(">Four<");
  const isDimmed = (page: string) => /aria-label="Progress" class="[^"]*\bopacity-50/.test(page);
  expect(isDimmed(html)).toBe(false);
  const loop = { message: { text: "x" }, schedule: "0 * * * *", limit: { runs: 3 }, startedAtMs: 0, sentRuns: 1, hasEnded: false, nextRunMs: null, recentRuns: [{ atMs: 200, outcome: "sent" as const }] };
  expect(isDimmed(viewOf({ state: "idle", progress, loop }))).toBe(true);
});

test("the reply length shows with its level, and a reply a shorter one replaced doesn't show", () => {
  const html = viewOf({ state: "idle", replyLevel: 3 }, [], [
    { kind: "text", entryId: "e1", position: 0, text: "the long one", isReplaced: true },
    { kind: "text", entryId: "e2", position: 1, text: "the short one" },
  ]);
  expect(html).toContain('aria-label="Reply length 3"');
  expect(html).not.toContain("the long one");
  expect(viewOf({ state: "idle" })).not.toContain("Reply length");
});

test("a message that's only an image shows that it's waiting too", () => {
  const html = viewOf({ state: "idle" }, [{ text: "", imagePreviewUrls: ["blob:shelf"] }]);
  expect(html).toContain("blob:shelf");
  expect(html).toContain("block-none");
});

test("an edit shows what it replaces and with what, and an empty part says so", () => {
  const details = [{ name: "file_path", text: "/work/a.ts" }, { name: "old_string", text: "one\n  two" }, { name: "new_string", text: "" }];
  const html = viewOf({ state: "needs-you", isPromptShowing: true, permissionAsks: [{ id: "t1", tool: "Edit", details }] });
  for (const shown of ["/work/a.ts", "Replace", "one\n  two", "With", "empty", "Allow"]) expect(html).toContain(shown);
});

test("a call that can't all be shown can be denied but not allowed", () => {
  const html = viewOf({ state: "needs-you", isPromptShowing: true, permissionAsks: [{ id: "t1", tool: "Write", details: null }] });
  expect(html).toContain("can&#x27;t be allowed");
  expect(html).toContain("Deny</button>");
  expect(html).not.toContain("Allow</button>");
});

test("mid-handoff the box is hidden, not gone, so what's typed and attached stays", () => {
  const html = viewOf({ state: "working", handoff: "writing" });
  expect(html).toContain("Handing off");
  expect(html).toMatch(/<div[^>]*hidden=""[^>]*>.*aria-label="Message"/s);
});
