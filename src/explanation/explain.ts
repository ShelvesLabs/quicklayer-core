// The words of a card, built only from its evidence; English unless a translator is given.
import { type Translate, translator } from "../i18n/translate";
import { HOUR, MINUTE } from "../shared/time";
import { REASONS_EN_US, type ReasonKey } from "./en-us";
import { REASONS_PT_BR } from "./pt-br";

/** The reasons in every shipped language, the catalog of record first. */
export const REASON_CATALOGS = [REASONS_EN_US, REASONS_PT_BR] as const;

/** Translates reason keys into English; the default of the functions here. */
export const english: Translate<ReasonKey> = /* @__PURE__ */ translator(REASONS_EN_US);

/** One fact behind a card, in numbers. `explain` and `describe` turn it into a sentence. */
export type Evidence =
  | { readonly kind: "sessions-week"; readonly count: number }
  | { readonly kind: "days-week"; readonly count: number }
  | { readonly kind: "time-week"; readonly ms: number }
  | { readonly kind: "last-played"; readonly daysAgo: number }
  | { readonly kind: "resumed"; readonly count: number }
  | { readonly kind: "current"; readonly ms: number | null; readonly uncertain: boolean };

/** "under a minute", "42 min", "1.5 h", "12 h": to the minute, to the half hour below ten hours, to the hour from there. */
export function formatDuration(ms: number, t: Translate<ReasonKey> = english): string {
  if (ms < MINUTE) return t("explanation.duration.under-minute");
  if (ms < HOUR) return t("explanation.duration.minutes", { count: Math.round(ms / MINUTE) });
  const hours = ms / HOUR;
  if (hours >= 10) return t("explanation.duration.hours", { count: Math.round(hours) });
  const halves = Math.round(hours * 2);
  return halves % 2 === 0
    ? t("explanation.duration.hours", { count: halves / 2 })
    : t("explanation.duration.half-hours", { count: (halves - 1) / 2 });
}

/**
 * The length of the session in progress as a sentence; `duration` is that time in words.
 * @example
 * describeCurrent(1_200_000, true); // "About 20 min so far"
 * @since 0.3.0
 */
export function describeCurrent(
  ms: number,
  uncertain: boolean,
  t: Translate<ReasonKey> = english,
  duration: string = formatDuration(ms, t),
): string {
  // "About under a minute" says nothing.
  if (ms < MINUTE) return t("explanation.current.under-minute");
  const key = uncertain ? "explanation.current.about" : "explanation.current.exact";
  return t(key, { duration });
}

/**
 * One piece of evidence as a sentence.
 * @example
 * describe({ kind: "sessions-week", count: 2 }); // "Played twice this week"
 */
export function describe(e: Evidence, t: Translate<ReasonKey> = english): string {
  switch (e.kind) {
    case "sessions-week":
      return t("explanation.sessions-week", { count: e.count });
    case "days-week":
      return t("explanation.days-week", { count: e.count });
    case "time-week":
      return t("explanation.time-week", { duration: formatDuration(e.ms, t) });
    case "last-played":
      return t("explanation.last-played", { count: e.daysAgo });
    case "resumed":
      return t("explanation.resumed", { count: e.count });
    case "current":
      if (e.ms === null) return t("explanation.current.unknown");
      return describeCurrent(e.ms, e.uncertain, t);
  }
}

/**
 * A card's text from its evidence. `weekSession` is the current session's place in the week
 * (sessions of the game this week plus one); from the second on, it ends the text.
 *
 * @example
 * explain([{ kind: "sessions-week", count: 2 }, { kind: "time-week", ms: 5_400_000 }]);
 * // "Played twice this week · about 1.5 h in total"
 */
export function explain(
  evidence: readonly Evidence[],
  weekSession?: number,
  t: Translate<ReasonKey> = english,
): string {
  const texts = evidence.map((e) => describe(e, t));
  // "Played twice this week · about 1 h in total" rather than repeating "this week".
  if (evidence[0]?.kind === "sessions-week" && evidence[1]?.kind === "time-week")
    texts[1] = t("explanation.time-total", { duration: formatDuration(evidence[1].ms, t) });
  const tail =
    weekSession !== undefined && weekSession >= 2
      ? [t("explanation.current.place", { count: weekSession })]
      : [];
  return [...texts, ...tail].join(t("explanation.separator"));
}
