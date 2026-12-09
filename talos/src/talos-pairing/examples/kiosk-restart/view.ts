// The pure part of kiosk-restart: what the kiosk's screen shows.
export const kioskScreen = (boot: number, code: string): string => `[boot ${boot}] staff: enter ${code} in the collections app`;

export const kioskEvent = (event: "power-cut" | "expired" | "ready", detail = ""): string => {
  if (event === "power-cut") return "-- the power goes out mid-wait; the kiosk boots again";
  if (event === "expired") return "-- that code ran out; the kiosk asks for a new one";
  return `ready: linked by ${detail}`;
};
