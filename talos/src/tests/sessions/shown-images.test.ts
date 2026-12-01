import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSentImages } from "talos-shared";
import { TALOS_LIMITS } from "../../limits";
import { imageTypeOf } from "../../shown-images";

// Saved and read for real with a scratch TALOS_HOME, each in its own process.
const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-shown-images-")));
const home = join(root, "home");
const work = join(root, "work");
const images = join(home, "images");
const module = new URL("../../shown-images.ts", import.meta.url).pathname;
const run = (call: string): unknown => {
  const script = `import * as shown from ${JSON.stringify(module)}; console.log(JSON.stringify((await shown.${call}) ?? null));`;
  const ran = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, TALOS_HOME: home }, timeout: 15_000 });
  if (ran.exitCode !== 0) throw new Error(ran.stderr.toString());
  return JSON.parse(ran.stdout.toString());
};
const save = (path: string, outputId = "one", sessionName = "fix") => run(`saveShownImage(${JSON.stringify(path)}, ${JSON.stringify({ sessionName, outputId })})`);
const read = (imageId: string, sessionName = "fix") => run(`readShownImage(${JSON.stringify(sessionName)}, ${JSON.stringify(imageId)})`);

const PNG_START = Buffer.from("89504e470d0a1a0a", "hex");
const pngOf = (size: number) => Buffer.concat([PNG_START, Buffer.alloc(size - PNG_START.length)]);
const shelf = join(work, "shelf.png");

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  [home, work].forEach((folder) => mkdirSync(folder, { recursive: true, mode: 0o700 }));
  writeFileSync(shelf, PNG_START);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("an image is copied as it is when it's shown, for this user only, with no file access needed", () => {
  expect(save(shelf)).toBeNull();
  rmSync(shelf);
  expect(read("one")).toEqual({ image: { mediaType: "image/png", dataBase64: PNG_START.toString("base64") } });
  expect(statSync(join(images, "fix", "one")).mode & 0o777).toBe(0o600);
  expect(read("two")).toEqual({ problem: "No longer saved" });
  expect(read("one", "other")).toEqual({ problem: "No longer saved" });
}, 30_000);

test("a link is followed, but never into talos's own folder", () => {
  symlinkSync(shelf, join(work, "link.png"));
  expect(save(join(work, "link.png"))).toBeNull();
  writeFileSync(join(home, "own.png"), PNG_START);
  symlinkSync(home, join(work, "linked"));
  [join(home, "own.png"), join(work, "linked", "own.png")].forEach((path) => expect(save(path, "two")).toContain("talos's own folder"));
  expect(readdirSync(join(images, "fix"))).toEqual(["one"]);
}, 30_000);

test("only a real image up to the limit is saved, whatever its name; a pipe isn't waited on", () => {
  writeFileSync(join(work, "key.png"), "a private key");
  writeFileSync(join(work, "big.png"), pngOf(TALOS_LIMITS.maxShownImageBytes + 1));
  Bun.spawnSync(["mkfifo", join(work, "pipe.png")]);
  expect(save(join(work, "key.png"))).toContain("isn't a PNG");
  expect(save(join(work, "big.png"))).toContain("too big");
  expect(save(join(work, "pipe.png"))).toContain("isn't a file");
  expect(save(work)).toContain("isn't a file");
  expect(save(join(work, "gone.png"))).toContain("no file there");
  expect(existsSync(images)).toBe(false);

  writeFileSync(join(work, "full.png"), pngOf(TALOS_LIMITS.maxShownImageBytes));
  expect(save(join(work, "full.png"))).toBeNull();
  expect(readSentImages([(read("one") as { image: unknown }).image])).toHaveLength(1);
}, 60_000);

test("each session keeps its newest images, and one's end removes only its own", () => {
  const folder = join(images, "fix");
  mkdirSync(folder, { recursive: true });
  Array.from({ length: TALOS_LIMITS.maxShownImagesKept }, (_, index) => {
    writeFileSync(join(folder, `old-${index}`), PNG_START);
    utimesSync(join(folder, `old-${index}`), index + 1, index + 1);
  });
  expect(save(shelf, "new")).toBeNull();
  expect(readdirSync(folder)).toHaveLength(TALOS_LIMITS.maxShownImagesKept);
  expect([existsSync(join(folder, "old-0")), existsSync(join(folder, "old-1")), existsSync(join(folder, "new"))]).toEqual([false, true, true]);

  save(shelf, "one", "other");
  run('removeShownImages("fix")');
  expect(readdirSync(images)).toEqual(["other"]);
  run("removeAllShownImages()");
  expect(existsSync(images)).toBe(false);
}, 60_000);

test.each([
  ["ffd8ffe0", "image/jpeg"],
  [Buffer.from("GIF89a").toString("hex"), "image/gif"],
  [Buffer.from("RIFF1234WEBP").toString("hex"), "image/webp"],
  [Buffer.from("RIFF1234WAVE").toString("hex"), null],
  [Buffer.from("<svg>").toString("hex"), null],
  ["", null],
])("bytes %s are %p", (hex, mediaType) => {
  expect(imageTypeOf(Buffer.from(hex, "hex"))).toBe(mediaType as ReturnType<typeof imageTypeOf>);
});
