import { randomBytes, randomUUID } from "node:crypto";
import { isUuid } from "./uuid";

// A device key is "<deviceId>.<secret>". Keep only a hash of the secret, so a
// leaked store can't be used to connect.
export type DeviceKey = { deviceId: string; secret: string };

const SECRET_BYTES = 32;

export const createDeviceKey = (): DeviceKey => ({ deviceId: randomUUID(), secret: randomBytes(SECRET_BYTES).toString("base64url") });

export const formatDeviceKey = ({ deviceId, secret }: DeviceKey): string => `${deviceId}.${secret}`;

export const parseDeviceKey = (keyText: string): DeviceKey | null => {
  const [deviceId, secret, ...extraParts] = keyText.split(".");
  if (!deviceId || !secret || extraParts.length > 0) return null;
  if (!isUuid(deviceId)) return null;
  return { deviceId, secret };
};
