import { expect, test } from "bun:test";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readIfThere } from "../../talos-folder";

test("a file swapped for a longer one while it's read is never cut short, and a missing one is null", async () => {
  const folder = mkdtempSync(join(tmpdir(), "talos-read-"));
  const path = join(folder, "list.json");
  const texts = [JSON.stringify(["a"]), JSON.stringify(Array.from({ length: 50 }, (_, n) => `folder-${n}`))];
  const swapTo = (text: string) => {
    writeFileSync(`${path}.new`, text);
    renameSync(`${path}.new`, path);
  };
  try {
    expect(await readIfThere(path)).toBeNull();
    for (let round = 0; round < 300; round++) {
      swapTo(texts[0]!);
      const reads = Array.from({ length: 8 }, () => readIfThere(path));
      // Swapped partway through the reads, at a different point each time.
      for (let turn = 0; turn < round % 4; turn++) await Promise.resolve();
      if (round % 2) await new Promise(setImmediate);
      swapTo(texts[1]!);
      (await Promise.all(reads)).forEach((text) => expect(texts).toContain(text!));
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
