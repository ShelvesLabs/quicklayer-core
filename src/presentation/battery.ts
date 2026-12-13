/** A battery percent as the screens show it: to two decimal places, without trailing zeros. */
export function batteryPercent(value: number): number {
  return Math.round(value * 100) / 100;
}
