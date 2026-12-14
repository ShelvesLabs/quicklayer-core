/** The places QuickLayer can show something on the client's own surfaces: a section in three of
 *  its Quick Access tabs. */
export type NativeArea = "performance" | "notifications" | "quick-settings";

/** The areas of the client the user can allow, in the panel's order. */
export const NATIVE_AREAS: readonly NativeArea[] = [
  "performance",
  "notifications",
  "quick-settings",
];

/** Each area's own switch among the declared settings. */
export const AREA_SWITCH: Readonly<Record<NativeArea, string>> = {
  performance: "nativePerformance",
  notifications: "nativeNotifications",
  "quick-settings": "nativeQuickSettings",
};

/** The id of the setting that turns every native integration on or off. */
export const NATIVE_MASTER = "nativeIntegrations";
/** The id of the setting that stores which areas the user accepted. */
export const NATIVE_CONSENT = "nativeConsent";

type Values = Readonly<Record<string, unknown>>;

const isArea = (id: string): id is NativeArea => (NATIVE_AREAS as readonly string[]).includes(id);

/** The areas the user accepted; anything else in the stored text is skipped. */
export function consentedAreas(values: Values): NativeArea[] {
  const text = values[NATIVE_CONSENT];
  if (typeof text !== "string") return [];
  return text
    .split(",")
    .map((id) => id.trim())
    .filter(isArea);
}

/** The consent text with these areas added. */
export function withConsent(values: Values, areas: readonly NativeArea[]): string {
  return [...new Set([...consentedAreas(values), ...areas])].join(",");
}

/** On only with the master, the area's own switch and the user's consent to it. */
export function nativeAreaOn(values: Values, area: NativeArea): boolean {
  return (
    values[NATIVE_MASTER] === true &&
    values[AREA_SWITCH[area]] === true &&
    consentedAreas(values).includes(area)
  );
}
