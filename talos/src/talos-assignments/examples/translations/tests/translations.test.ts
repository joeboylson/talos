import { expect, test } from "bun:test";
import { runDesk } from "../desk";

test("a rushed report is turned back, two failures hold a document, and a person's release lets it finish", async () => {
  const said: string[] = [];
  const board = runDesk(await Bun.file(`${import.meta.dir}/../data/pipeline.json`).json(), await Bun.file(`${import.meta.dir}/../data/documents.json`).json(), (line) => said.push(line));
  expect(said.find((line) => line.includes("turned back"))).toContain('checks read "pass: <what>"');
  expect(said.find((line) => line.startsWith("A third try isn't made"))).toContain("waits for a person");
  expect(board.assignments.filter(({ task }) => task === "menu-ja").map(({ fhir }) => fhir.status)).toEqual(["failed", "failed", "completed"]);
  expect(board.notes.at(-1)).toMatchObject({ by: "owner", text: "released: the glossary is in the shared drive" });
  expect(said.at(-1)).toBe("Held for a person: 0");
});
