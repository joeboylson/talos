// Local times as the examples write and print them.
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const twoDigits = (value: number): string => String(value).padStart(2, "0");

// "2026-06-08T09:00", read as local time, as cron is.
export const at = (text: string): number => new Date(text).getTime();

// Mon 06-08 09:00
export const showTime = (ms: number): string => {
  const date = new Date(ms);
  return `${WEEKDAYS[date.getDay()]} ${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
};
