// The only way into talos-pairing (the device's half): everything a program
// passes in and gets out. See docs/MODULES.md.
export {
  pairDevice,
  type DevicePaired,
  type DevicePairingOptions,
  type DeviceRefused,
  type HubAnswer,
  type HubCalls,
  type StartedPairing,
  type WaitingPairing,
  type WaitingStore,
} from "./pair-device";
