import { expect, test } from "bun:test";
import fc from "fast-check";
import { linesLeft, readOn, shownLines, startReading, wrapText } from "../../app/reading";
import { filesWarning, folderWarning } from "../../confirm-folder";

const WARNINGS = [folderWarning("/Users/joe/a-long-folder-name/".repeat(5), true), filesWarning("/work", false)];

test("whatever the terminal's size and the keys pressed, every line has been on screen before the choices are", () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...WARNINGS, "short", ""),
      fc.integer({ min: 1, max: 80 }),
      fc.integer({ min: 1, max: 40 }),
      fc.array(fc.integer({ min: -100, max: 100 }), { maxLength: 60 }),
      (details, width, rows, steps) => {
        const seen = new Set<number>();
        const see = (reading: ReturnType<typeof startReading>) => shownLines(reading).forEach((_, index) => seen.add(reading.offset + index));
        let reading = startReading({ details, message: "Allow this?", hasReadDetails: false }, { width, rows });
        see(reading);
        for (const step of steps) {
          reading = readOn(reading, step);
          see(reading);
          if (reading.hasRead) expect(seen.size).toBe(reading.lines.length);
        }
      },
    ),
  );
});

test("reading on gets to the end, and wrapping loses nothing", () => {
  for (const warning of WARNINGS) {
    let reading = startReading({ details: warning, message: "Allow this?", hasReadDetails: false }, { width: 30, rows: 5 });
    expect(reading.hasRead).toBe(false);
    for (let page = 0; page < 100; page += 1) reading = readOn(reading, 5);
    expect([reading.hasRead, linesLeft(reading)]).toEqual([true, 0]);
    expect(wrapText(warning, 30).join("").replace(/\s/g, "")).toBe(warning.replace(/\s/g, ""));
  }
});

test("details read already aren't read again, but a new message too long to show is", () => {
  const size = { width: 40, rows: 5 };
  expect(startReading({ details: WARNINGS[0]!, message: "Sure?", hasReadDetails: true }, size)).toMatchObject({ hasRead: true });
  expect(startReading({ details: WARNINGS[0]!, message: "long words ".repeat(60), hasReadDetails: true }, size)).toMatchObject({ hasRead: false, offset: 0 });
});
