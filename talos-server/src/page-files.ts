import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { BunPlugin } from "bun";
import tailwindPlugin from "bun-plugin-tailwind";
import { PAGE_ASSETS_ROUTE } from "./constants";

// The page, built once when the server starts, so the server can send each
// file itself, with its own security headers. (Bun's built-in page serving
// can't add headers.) Development keeps Bun's own serving, for live reload.
export type PageFiles = { pageHtml: Blob; assetsByPath: Map<string, Blob> };

// Keeps fonts as files: Bun writes them into the styles, where the security
// header blocks them. Browsers keep files for good, so a font's name has its hash.
const keepFontFiles = (onFont: (fontPath: string, font: Blob) => void): BunPlugin => ({
  name: "keep-font-files",
  setup: (build) => {
    build.onResolve({ filter: /\.woff2$/ }, ({ path, importer }) => {
      const bytes = readFileSync(resolve(dirname(importer), path));
      const fontPath = `${PAGE_ASSETS_ROUTE}/${basename(path, ".woff2")}-${Bun.hash(bytes).toString(36)}.woff2`;
      onFont(fontPath, new Blob([bytes], { type: "font/woff2" }));
      return { path: fontPath, external: true };
    });
  },
});

export const buildPageFiles = async (pageEntryPath: string): Promise<PageFiles> => {
  const fontsByPath = new Map<string, Blob>();
  const build = await Bun.build({
    entrypoints: [pageEntryPath],
    plugins: [keepFontFiles((fontPath, font) => fontsByPath.set(fontPath, font)), tailwindPlugin],
    minify: true,
    publicPath: `${PAGE_ASSETS_ROUTE}/`,
  });
  if (!build.success) throw new AggregateError(build.logs, "the page didn't build");

  const pageHtml = build.outputs.find((output) => output.path.endsWith(".html"));
  if (!pageHtml) throw new Error("the page build has no HTML file");
  const assets = build.outputs.filter((output) => output !== pageHtml);
  const assetsByPath = new Map([...fontsByPath, ...assets.map((asset) => [`${PAGE_ASSETS_ROUTE}/${asset.path.replace(/^\.\//, "")}`, asset as Blob] as const)]);
  return { pageHtml, assetsByPath };
};
