// The pure part of thermostats: what a home's phone is sent, and how it reads.
import type { DeviceListView } from "../../index";

export type Setting = { tempC: number | null; targetC: number | null };
export const NOTHING_YET: Setting = { tempC: null, targetC: null };
export type ThermostatLine = { thermostat: string; isOnline: boolean } & Setting;
export type Homes = { thermostatsByHome: Record<string, string[]> };

export const thermostatList = (thermostats: string[], view: DeviceListView<Setting>): ThermostatLine[] =>
  thermostats.map((thermostat) => ({
    thermostat,
    isOnline: view.connectedDeviceIds.has(thermostat),
    ...(view.shownReports.get(thermostat) ?? NOTHING_YET),
  }));

const degrees = (value: number | null) => (value === null ? "  –  " : `${value.toFixed(1)}°`);

export const describeList = (lines: ThermostatLine[]): string[] =>
  lines.map(({ thermostat, isOnline, tempC, targetC }) =>
    `${thermostat.padEnd(8)} ${degrees(tempC)} → ${degrees(targetC)}  ${isOnline ? "online" : "offline (last seen)"}`,
  );

// A phone may set only its own home's thermostats, and only one that's on.
export const canSet = (phoneHome: string, thermostatHome: string | undefined): boolean => thermostatHome === phoneHome;
