import { PAGE_ICON_NAMES, PAGE_ICONS_ROUTE } from "./constants";
import type { RouteHandler } from "./server-routes";

const PAGE_ICONS_FOLDER = new URL("../../talos-web/src/icons/", import.meta.url);

// Bun renames the files it builds but doesn't update the icon paths inside
// the manifest, so the server sends these icons from fixed addresses.
export const buildPageIconRoutes = (): Record<string, RouteHandler> =>
  Object.fromEntries(
    PAGE_ICON_NAMES.map((iconName) => {
      const iconFile = Bun.file(new URL(iconName, PAGE_ICONS_FOLDER));
      return [`${PAGE_ICONS_ROUTE}/${iconName}`, () => new Response(iconFile)];
    }),
  );
