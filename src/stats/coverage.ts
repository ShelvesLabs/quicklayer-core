// What a history can say of a period: what it does not hold is told as unknown, never as zero.
import { type Calendar, type CalendarPeriod, dayStart, localDay } from "./periods";
import { grouped, type Play } from "./plays";

/**
 * One account in the history, and what a period holds of it.
 * @since 0.3.0
 */
export interface AccountCoverage {
  /** The account's id; null for play with no known account. */
  readonly account: string | null;
  /** Its first play in the whole history, in ms since the epoch. */
  readonly since: number;
  /** Its sessions in the period; zero for an account the period says nothing about. */
  readonly sessions: number;
}

/**
 * How much of a period the history can speak for. It reads the whole history, whatever a report
 * is narrowed to.
 * @since 0.3.0
 */
export interface Coverage {
  /**
   * `known` when the history begins before the period does, `partial` when it begins inside,
   * `unknown` when it has nothing to say: no history, or a period before it or after now.
   */
  readonly status: "known" | "partial" | "unknown";
  /** The first instant of the history's first local day, in ms since the epoch; null without play. */
  readonly since: number | null;
  /** The part of the period the history covers, up to now; null when unknown. */
  readonly covered: { readonly from: number; readonly to: number } | null;
  /** A line per account in the history, first played first. */
  readonly accounts: readonly AccountCoverage[];
}

const firstOf = (plays: readonly Play[]) => plays.reduce((a, b) => (b.start < a.start ? b : a));

/** The plays that started in the period, up to the end of today: a clock set back, or another
 *  device's ahead, leaves some on days still to come. */
export function within(plays: readonly Play[], period: CalendarPeriod, calendar: Calendar) {
  const tomorrow = dayStart(localDay(calendar.now, calendar) + 1, calendar);
  const end = Math.min(period.to, tomorrow);
  return plays.filter((p) => p.start >= period.from && p.start < end);
}

function accountsOf(
  plays: readonly Play[],
  period: CalendarPeriod,
  calendar: Calendar,
): AccountCoverage[] {
  return [...grouped(plays, (p) => p.account ?? null)]
    .map(([account, own]) => ({
      account,
      since: firstOf(own).start,
      sessions: within(own, period, calendar).reduce((n, p) => n + p.sessions, 0),
    }))
    .sort((a, b) => a.since - b.since);
}

export function coverageOf(
  plays: readonly Play[],
  period: CalendarPeriod,
  calendar: Calendar,
): Coverage {
  const accounts = accountsOf(plays, period, calendar);
  if (plays.length === 0) return { status: "unknown", since: null, covered: null, accounts };
  const since = dayStart(firstOf(plays).day, calendar);
  const from = Math.max(period.from, since);
  const to = Math.min(period.to, calendar.now);
  if (from > to || since >= period.to) return { status: "unknown", since, covered: null, accounts };
  const status = from === period.from ? "known" : "partial";
  return { status, since, covered: { from, to }, accounts };
}
