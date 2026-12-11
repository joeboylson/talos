import { LOCAL_STATUS_HOST, LOCAL_STATUS_PORT, LOCAL_STATUS_ROUTE, type LocalStatus, type Logger } from "talos-shared";
import { buildCorsHeaders } from "./cors";

type LocalStatusServerOptions = {
  allowedOrigin: string;
  readLocalStatus: () => LocalStatus;
  log: Logger;
};

const isPortTaken = (error: unknown): boolean =>
  typeof error === "object" && error !== null && Reflect.get(error, "code") === "EADDRINUSE";

export const answerLocalStatusRequest =
  ({ allowedOrigin, readLocalStatus, log }: LocalStatusServerOptions) =>
  (request: Request): Response => {
    // A DNS-rebinding site reaches 127.0.0.1 under its own hostname; its Host
    // header won't be loopback, so refuse anything that isn't.
    const host = request.headers.get("host");
    if (host !== `${LOCAL_STATUS_HOST}:${LOCAL_STATUS_PORT}` && host !== `localhost:${LOCAL_STATUS_PORT}`) {
      return new Response("Forbidden", { status: 403 });
    }
    const corsHeaders = buildCorsHeaders(request.headers.get("origin"), allowedOrigin);
    const isPreflight = request.method === "OPTIONS";
    if (isPreflight) return new Response(null, { status: 204, headers: corsHeaders });

    const isStatusRequest = new URL(request.url).pathname === LOCAL_STATUS_ROUTE;
    if (!isStatusRequest) return new Response("Not found", { status: 404 });
    log.detail(`talos: the page asked for this machine's status (from ${request.headers.get("origin") ?? "no site"})`);
    return Response.json(readLocalStatus(), { headers: corsHeaders });
  };

const serveLocalStatus = (options: LocalStatusServerOptions): void => {
  Bun.serve({ hostname: LOCAL_STATUS_HOST, port: LOCAL_STATUS_PORT, fetch: answerLocalStatusRequest(options) });
};

// Lets the page, opened on this same machine, show its "This machine" panel.
// A second talos on the same machine (like one with its own TALOS_HOME) finds
// the port taken and goes without the panel rather than stopping.
export const startLocalStatusServer = (options: LocalStatusServerOptions): void => {
  try {
    serveLocalStatus(options);
  } catch (error) {
    if (!isPortTaken(error)) throw error;
    options.log.warn(`talos: port ${LOCAL_STATUS_PORT} is taken, so the page's "This machine" panel won't show this talos`);
  }
};
