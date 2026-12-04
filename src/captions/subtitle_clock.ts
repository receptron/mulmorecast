export const MS_PER_S = 1000;
export const CS_PER_S = 100;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;

export const pad = (value: number, width: number): string => String(value).padStart(width, "0");

export const clockParts = (time_s: number, unitsPerSecond: number): { hours: number; minutes: number; seconds: number; fraction: number } => {
  const units = Math.max(0, Math.round(time_s * unitsPerSecond));
  const whole_s = Math.floor(units / unitsPerSecond);
  return {
    hours: Math.floor(whole_s / SECONDS_PER_HOUR),
    minutes: Math.floor((whole_s % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE),
    seconds: whole_s % SECONDS_PER_MINUTE,
    fraction: units % unitsPerSecond,
  };
};
