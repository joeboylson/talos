import { describe, expect, test } from "bun:test";
import type { LoopShown } from "talos-shared";
import { changeFromForm, formFromLoop, isChangeSaved } from "@/loop-form";

const UNTIL = new Date("2026-12-01T09:00:59").getTime();
const loop = (changes: Partial<LoopShown> = {}): LoopShown => ({
  message: { text: "check the build" },
  schedule: "0 * * * *",
  limit: { runs: 3 },
  startedAtMs: 1,
  sentRuns: 0,
  hasEnded: false,
  nextRunMs: 5,
  recentRuns: [],
  ...changes,
});

describe("changeFromForm", () => {
  test("a new loop needs a message, a schedule and a limit", () => {
    const form = { ...formFromLoop(undefined), text: "go" };
    expect(changeFromForm("start", form, undefined)).toEqual({ action: "start", message: { text: "go" }, schedule: "0 * * * *", limit: { runs: 24 } });
    expect(changeFromForm("start", { ...form, text: " " }, undefined)).toBeNull();
    expect(changeFromForm("start", { ...form, schedule: "" }, undefined)).toBeNull();
    expect(changeFromForm("start", { ...form, runs: "1.5" }, undefined)).toBeNull();
    expect(changeFromForm("start", { ...form, limitKind: "until" }, undefined)).toBeNull();
  });

  test("a message that's unchanged isn't sent: text, a file or a cut message", () => {
    expect(changeFromForm("edit", formFromLoop(loop()), loop())).toEqual({ action: "edit", schedule: "0 * * * *", limit: { runs: 3 } });
    expect(changeFromForm("edit", { ...formFromLoop(loop()), text: "new" }, loop())?.message).toEqual({ text: "new" });
    [loop({ message: { file: "/work/prompt.md" } }), loop({ message: { text: "long", isCut: true } })].forEach((fixed) => {
      expect(changeFromForm("restart", formFromLoop(fixed), fixed)).toEqual({ action: "restart", schedule: "0 * * * *", limit: { runs: 3 } });
    });
  });

  test("text can become a file, and a file another", () => {
    const form = { ...formFromLoop(loop()), messageKind: "file" as const };
    expect(changeFromForm("edit", form, loop())).toBeNull();
    expect(changeFromForm("edit", { ...form, file: " /code/prompt.md " }, loop())?.message).toEqual({ file: "/code/prompt.md" });
  });

  test("an end that wasn't changed keeps its seconds", () => {
    const untilLoop = loop({ limit: { untilMs: UNTIL } });
    const form = formFromLoop(untilLoop);
    expect(changeFromForm("edit", form, untilLoop)?.limit).toEqual({ untilMs: UNTIL });
    expect(changeFromForm("edit", { ...form, until: "2026-12-01T10:00" }, untilLoop)?.limit).toEqual({ untilMs: new Date("2026-12-01T10:00").getTime() });
  });
});

test("a change is saved once the machine reports it, and a restart once it counts from a new time", () => {
  const edit = { action: "edit" as const, message: { text: "new" }, schedule: "0 * * * *", limit: { runs: 3 } };
  expect(isChangeSaved(edit, loop(), loop())).toBe(false);
  expect(isChangeSaved(edit, loop(), loop({ message: { text: "new" } }))).toBe(true);
  const restart = { action: "restart" as const, schedule: "0 * * * *", limit: { runs: 3 } };
  expect(isChangeSaved(restart, loop(), loop())).toBe(false);
  expect(isChangeSaved(restart, loop(), loop({ startedAtMs: 2 }))).toBe(true);
});
