// How the statistics page writes a period, the one before it, a date and a time.
import {
  type CalendarPeriod,
  DAY,
  formatDuration,
  MINUTE,
  type PeriodSpan,
  type Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { exactDuration } from "./game-detail";

/** The texts and the language a view of the page writes with. */
export interface Writing {
  readonly t: TranslateOf<PresentationKey>;
  readonly tag: string;
  /** The local day of now. */
  readonly today: number;
}

export type StatsTab = "day" | "week" | "month" | "year" | "range";

export const tabOf = (span: PeriodSpan): StatsTab => ("unit" in span ? span.unit : "range");

/** A time played, to the minute. */
export const timePlayedText = (ms: number, t: Writing["t"]) =>
  ms > 0 && ms < MINUTE ? formatDuration(ms, t) : exactDuration(ms, t);

export const joined = (parts: readonly (string | undefined)[], t: Writing["t"]) =>
  parts.filter(Boolean).join(t("explanation.separator"));

type Format = Intl.DateTimeFormatOptions;

/** Local days are counted in UTC. */
const formatOf = (tag: string, format: Format) =>
  new Intl.DateTimeFormat(tag, { ...format, timeZone: "UTC" });

export const dayText = (day: number, tag: string, format: Format) =>
  formatOf(tag, format).format(day * DAY);

const capital = (text: string, tag: string) =>
  text.charAt(0).toLocaleUpperCase(tag) + text.slice(1);

const yearOf = (day: number) => new Date(day * DAY).getUTCFullYear();

export const timeText = (at: number, tag: string) =>
  new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }).format(at);

export const momentText = (at: number, tag: string) =>
  new Intl.DateTimeFormat(tag, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);

const SHORT_DAY = { weekday: "short", day: "numeric", month: "short" } as const;

/** Two dates, with the year when it is not this one. */
function rangeText({ firstDay, lastDay }: CalendarPeriod, { tag, today }: Writing): string {
  const thisYear = yearOf(firstDay) === yearOf(today) && yearOf(lastDay) === yearOf(today);
  const format = formatOf(tag, { ...SHORT_DAY, ...(!thisYear && { year: "numeric" }) });
  return format.formatRange(firstDay * DAY, lastDay * DAY);
}

const MONTH = { month: "long", year: "numeric" } as const;
const YEAR = { year: "numeric" } as const;

function longDay({ firstDay }: CalendarPeriod, { t, tag, today }: Writing): string {
  if (firstDay === today) return t("stats.period.today");
  const year = yearOf(firstDay) === yearOf(today) ? {} : YEAR;
  return dayText(firstDay, tag, { weekday: "long", day: "numeric", month: "long", ...year });
}

const PERIOD: Record<StatsTab, (period: CalendarPeriod, writing: Writing) => string> = {
  day: longDay,
  week: rangeText,
  month: ({ firstDay }, { tag }) => dayText(firstDay, tag, MONTH),
  year: ({ firstDay }, { tag }) => dayText(firstDay, tag, YEAR),
  range: rangeText,
};

/** A period's name inside a sentence: its day, its dates, its month or its year. */
export const periodName = (tab: StatsTab, period: CalendarPeriod, writing: Writing) =>
  PERIOD[tab](period, writing);

/** A period's name on its own. */
export const periodText = (tab: StatsTab, period: CalendarPeriod, writing: Writing) =>
  capital(periodName(tab, period, writing), writing.tag);

/** A period's name where the page already says which one it is. */
export function shortPeriodText(tab: StatsTab, period: CalendarPeriod, writing: Writing): string {
  if (tab === "month")
    return capital(dayText(period.firstDay, writing.tag, { month: "long" }), writing.tag);
  if (tab === "week" && period.inProgress) return writing.t("stats.period.week");
  return periodText(tab, period, writing);
}

const BEFORE = {
  day: ["stats.before.yesterday", "stats.before.day"],
  week: ["stats.before.last-week", "stats.before.week"],
} as const;

/** The name of the period before the one shown. */
export function beforeText(
  tab: StatsTab,
  shown: CalendarPeriod,
  before: CalendarPeriod,
  writing: Writing,
): string {
  const { t } = writing;
  if (tab === "range") return t("stats.before.days", { count: shown.firstDay - before.firstDay });
  if (tab === "month" || tab === "year") return shortPeriodText(tab, before, writing);
  const [ofThisOne, ofAnother] = BEFORE[tab];
  return t(shown.inProgress ? ofThisOne : ofAnother);
}
