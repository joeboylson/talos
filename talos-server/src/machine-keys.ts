import { BEARER_PREFIX } from "talos-shared";
import { parseDeviceKey, type DeviceKey } from "./talos-pairing";

// A machine sends its key as "Bearer <machineId>.<secret>".
export const parseMachineKey = (authorizationHeader: string | null): DeviceKey | null => {
  if (!authorizationHeader?.startsWith(BEARER_PREFIX)) return null;
  return parseDeviceKey(authorizationHeader.slice(BEARER_PREFIX.length));
};
