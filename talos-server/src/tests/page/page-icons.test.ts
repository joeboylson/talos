import { describe, expect, test } from "bun:test";
import type { BunRequest, Server } from "bun";
import type { SocketData } from "../../connections";
import { buildPageIconRoutes } from "../../page-icons";
import { testRequest } from "../helpers/fakes";

type Manifest = { icons: { src: string; sizes: string; type: string }[] };

const manifestFile = Bun.file(new URL("../../../../talos-web/src/manifest.webmanifest", import.meta.url));
const manifest: Manifest = await manifestFile.json();
const iconRoutes = buildPageIconRoutes();
const fakeServer = {} as Server<SocketData>;

const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;
const readPngSizes = (png: ArrayBuffer): string => {
  const header = new DataView(png);
  return `${header.getUint32(PNG_WIDTH_OFFSET)}x${header.getUint32(PNG_HEIGHT_OFFSET)}`;
};

describe("the icons of the installed page", () => {
  test("the server has exactly the icons the manifest names", () => {
    expect(Object.keys(iconRoutes).sort()).toEqual(manifest.icons.map(({ src }) => src).sort());
  });

  test.each(manifest.icons)("$src is the type and size the manifest says", async ({ src, sizes, type }) => {
    const request: BunRequest = testRequest({ path: src });
    const response = await iconRoutes[src]!(request, fakeServer);
    expect(response.headers.get("content-type")).toBe(type);
    expect(readPngSizes(await response.arrayBuffer())).toBe(sizes);
  });
});
