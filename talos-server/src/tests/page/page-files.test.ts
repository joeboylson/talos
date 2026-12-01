import { expect, test } from "bun:test";
import { PAGE_ASSETS_ROUTE } from "../../constants";
import { buildPageFiles } from "../../page-files";

const PAGE_ENTRY_PATH = new URL("../../../../talos-web/src/index.html", import.meta.url).pathname;

// The page's security header only allows fonts from Talos itself, so the
// browser refuses one written into the styles. Only this build can do that:
// the browser checks use development's page.
test("the page's fonts are files the server sends, not written into its styles", async () => {
  const { assetsByPath } = await buildPageFiles(PAGE_ENTRY_PATH);
  const stylesPath = [...assetsByPath.keys()].find((path) => path.endsWith(".css"))!;
  const styles = await assetsByPath.get(stylesPath)!.text();
  expect(styles.split("url(data:font").length - 1).toBe(0);

  const fontPaths = [...styles.matchAll(/url\("?([^")]+\.woff2)"?\)/g)].map((found) => new URL(found[1]!, `http://localhost${stylesPath}`).pathname);
  expect(fontPaths.length).toBeGreaterThan(0);
  for (const path of fontPaths) {
    expect(path).toStartWith(`${PAGE_ASSETS_ROUTE}/`);
    expect(assetsByPath.get(path)?.type).toBe("font/woff2");
    expect(Buffer.from(await assetsByPath.get(path)!.slice(0, 4).arrayBuffer()).toString()).toBe("wOF2");
  }
}, 30_000);
