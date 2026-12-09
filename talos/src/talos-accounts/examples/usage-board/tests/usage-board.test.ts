import { expect, test } from "bun:test";
import { CLAUDE_USAGE_URL } from "../../../index";
import { START_MS } from "../../kit/kit";
import { readOffice, type OfficeData } from "../board";
import { boardLines } from "../view";

const data: OfficeData = await Bun.file(`${import.meta.dir}/../data/office.json`).json();
const NAMES = data.accounts.map(({ name }) => name);

test("each account is read once from the usage endpoint, by its own login", async () => {
  const asked: string[] = [];
  const check = await readOffice(data, asked);
  expect(asked).toEqual([CLAUDE_USAGE_URL, CLAUDE_USAGE_URL, CLAUDE_USAGE_URL]);
  expect(check.usage.ben?.limits["five-hour"]).toEqual({ percent: 91.6, resetsAtMs: Date.parse("2026-12-01T21:45:00Z") });
  expect(Object.keys(check.usage.ben?.limits ?? {})).toEqual(["five-hour", "weekly"]);
});

test("an account whose read fails shows its last numbers, a passed reset as empty, and why", async () => {
  const lines = boardLines(NAMES, await readOffice(data), START_MS);
  const shared = lines.slice(lines.indexOf("shared"));
  expect(shared[1]).toContain("five-hour ░░░░░░░░░░░░░░░░░░░░ 0%");
  expect(shared[2]).toContain("97%, resets in 2d 12h");
  expect(shared[3]).toBe("  ! the usage check refused the login (401); numbers from 18:40");
});

test("no login ever reaches the board", async () => {
  const leaky = { ...data, answers: {} };
  const check = await readOffice(leaky);
  const text = JSON.stringify(check) + boardLines(NAMES, check, START_MS).join("\n");
  expect(text).not.toContain("dummy-login");
});
