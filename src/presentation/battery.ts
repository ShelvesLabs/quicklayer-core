import type { BatteryReading, Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";

/** A battery percent as the screens show it: to two decimal places, without trailing zeros. */
export function batteryPercent(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * What a session's battery says: what it used, what it used off power when it also charged, or
 * that it charged the whole time.
 */
export function batteryUsedText(battery: BatteryReading, t: TranslateOf<PresentationKey>): string {
  if (battery.state === "charge") {
    if (battery.used === undefined) return t("stats.battery.charging");
    return t("stats.battery.used-and-charged", { percent: batteryPercent(battery.used) });
  }
  return t("stats.battery.used", {
    percent: batteryPercent(battery.used ?? battery.from - battery.to),
  });
}

/** What several sessions used together, in full charges too once it is more than one. */
export function batteryTotalText(
  used: number,
  duration: string,
  t: TranslateOf<PresentationKey>,
): string {
  const percent = batteryPercent(used);
  if (percent <= 100) return t("stats.totals.battery-used", { percent, duration });
  const count = Math.round(percent / 10) / 10;
  return t("stats.totals.battery-charges", { percent, count, duration });
}
