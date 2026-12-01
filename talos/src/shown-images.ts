// The images sessions show. Each is copied as it's shown, so the page asks for
// a copy by its id and never names a file, and later changes don't reach it.
import { constants, rmSync } from "node:fs";
import { mkdir, open, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { subfolderPathWithin, type SentImage } from "talos-shared";
import { IMAGES_FOLDER, TALOS_FOLDER } from "./constants";
import { TALOS_LIMITS } from "./limits";
import { runDiskCheck } from "./subfolders";

// By its first bytes, never its name, so no other kind of file is shown.
export const imageTypeOf = (bytes: Buffer): SentImage["mediaType"] | null => {
  const hasAt = (text: string, at = 0) => bytes.toString("latin1", at, at + text.length) === text;
  if (hasAt("\x89PNG\r\n\x1a\n")) return "image/png";
  if (hasAt("\xff\xd8\xff")) return "image/jpeg";
  if (hasAt("GIF87a") || hasAt("GIF89a")) return "image/gif";
  return hasAt("RIFF") && hasAt("WEBP", 8) ? "image/webp" : null;
};

// We follow links (on a Mac, /tmp is one), so we check the real path against
// talos's own folder. O_NONBLOCK keeps a pipe from holding up the open.
const readImageFile = async (path: string): Promise<{ bytes: Buffer } | { problem: string }> => {
  const realPath = await realpath(path);
  if (subfolderPathWithin(await realpath(TALOS_FOLDER), realPath)) return { problem: "Files in talos's own folder can't be shown." };
  const file = await open(realPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await file.stat();
    const { size } = opened;
    if (!opened.isFile()) return { problem: "That isn't a file." };
    if (size > TALOS_LIMITS.maxShownImageBytes) return { problem: `That image is too big (${TALOS_LIMITS.maxShownImageBytes / 1_000_000} MB at most). Show a smaller copy.` };
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size + 1), 0, size + 1, 0);
    if (bytesRead !== size) return { problem: "That file changed while it was read. Try again." };
    const bytes = buffer.subarray(0, bytesRead);
    return imageTypeOf(bytes) ? { bytes } : { problem: "That isn't a PNG, JPEG, GIF or WebP image." };
  } finally {
    await file.close();
  }
};

const removeOldest = async (folder: string): Promise<void> => {
  const names = await readdir(folder);
  if (names.length <= TALOS_LIMITS.maxShownImagesKept) return;
  const dated = await Promise.all(names.map(async (name) => ({ name, atMs: (await stat(join(folder, name))).mtimeMs })));
  const oldest = dated.toSorted((first, second) => second.atMs - first.atMs).slice(TALOS_LIMITS.maxShownImagesKept);
  await Promise.all(oldest.map(({ name }) => rm(join(folder, name), { force: true })));
};

// Null once it's saved, or what the session is told. A disk that doesn't
// answer holds one slot at most, however many images wait on it.
export const saveShownImage = async (path: string, { sessionName, outputId }: { sessionName: string; outputId: string }): Promise<string | null> => {
  const saved = await runDiskCheck({ key: IMAGES_FOLDER, limitMs: TALOS_LIMITS.saveImageMs }, async (shouldStop) => {
    const read = await readImageFile(path).catch(() => ({ problem: "There's no file there that can be read." }));
    if ("problem" in read) return read;
    const folder = join(IMAGES_FOLDER, sessionName);
    if (shouldStop()) return { problem: null };
    await mkdir(folder, { recursive: true, mode: 0o700 });
    if (shouldStop()) return { problem: null };
    await writeFile(join(folder, outputId), read.bytes, { mode: 0o600, flag: "wx" });
    await removeOldest(folder);
    return { problem: null };
  });
  return typeof saved === "string" ? "That took too long to read. Try again." : saved.problem;
};

// Both names were checked as the message was read, so neither can lead elsewhere.
export const readShownImage = async (sessionName: string, imageId: string): Promise<{ image: SentImage } | { problem: string }> => {
  const bytes = await readFile(join(IMAGES_FOLDER, sessionName, imageId)).catch(() => null);
  const mediaType = bytes && imageTypeOf(bytes);
  return mediaType ? { image: { mediaType, dataBase64: bytes.toString("base64") } } : { problem: "No longer saved" };
};

// Synchronous, so a new session with the same name can't lose its images.
export const removeShownImages = (sessionName: string): void => rmSync(join(IMAGES_FOLDER, sessionName), { recursive: true, force: true });
export const removeAllShownImages = (): void => rmSync(IMAGES_FOLDER, { recursive: true, force: true });
