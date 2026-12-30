// A period's time in columns: by day, by hour of the day or by day of the week. Each column of the
// first opens what it stands for.
import { ShEmptyState, ShFocusable, ShSection, ShSegmented } from "@shelveslabs/ui";
import { type ShColumn, ShColumnChart } from "@shelveslabs/ui/charts";
import { DAY, HOUR, type PeriodReport, type PeriodSpan, type ReportDay, weekdayOf } from "../index";
import type { PresentationKey } from "./catalogs";
import type { StatsReader, StatsScope } from "./stats-reader";
import {
  beforeText,
  dayText,
  timePlayedText,
  type StatsTab,
  shortPeriodText,
  tabOf,
  type Writing,
} from "./stats-text";

export type ChartKind = "days" | "hours" | "weekdays";

/** Over so many days a column is a week: one a day would be too thin for the screen. */
const MOST_DAYS = 45;
const WEEK = 7;
/** With more days than this a column is told by its date, not by its weekday. */
const NAMED_DAYS = 8;
/** One hour in three has its label. */
const HOUR_LABELS = 3;
// The fifth day counted was a Monday, 5 January 1970.
const MONDAY = 4;

type Unit = "days" | "weeks" | "months";

interface Column extends ShColumn {
  /** What A opens. */
  readonly opens?: PeriodSpan;
}

interface Source {
  readonly report: PeriodReport;
  readonly writing: Writing;
}

function unitOf(tab: StatsTab, { period }: PeriodReport): Unit {
  if (tab === "year") return "months";
  return period.lastDay - period.firstDay >= MOST_DAYS ? "weeks" : "days";
}

/** A stretch of days as one column; one the history does not hold says so. */
function columnOf(
  days: readonly (ReportDay | undefined)[],
  { t }: Writing,
): Pick<Column, "value" | "valueText"> {
  const known = days.filter((day) => day !== undefined);
  const value = known.reduce((sum, day) => sum + day.activeMs, 0);
  return { value, valueText: known.length > 0 ? timePlayedText(value, t) : t("stats.unknown") };
}

const daysFrom = (first: number, count: number) =>
  Array.from({ length: count }, (_, i) => first + i);

function dayColumns({ report, writing }: Source, before?: readonly ReportDay[]): Column[] {
  const { firstDay, lastDay } = report.period;
  const count = lastDay - firstDay + 1;
  const byDay = new Map(report.days.map((day) => [day.day, day]));
  const label =
    count <= NAMED_DAYS ? ({ weekday: "short" } as const) : ({ day: "numeric" } as const);
  return daysFrom(firstDay, count).map((day, i) => {
    const ahead = day > writing.today;
    return {
      id: String(day),
      label: dayText(day, writing.tag, label),
      ...columnOf([byDay.get(day)], writing),
      ...(ahead ? { valueText: "–" } : { opens: { unit: "day", day } as const }),
      ...(before && { trend: before[i]?.activeMs ?? 0 }),
    };
  });
}

function weekColumns({ report, writing }: Source): Column[] {
  const { firstDay, lastDay } = report.period;
  const byDay = new Map(report.days.map((day) => [day.day, day]));
  const weeks = Math.ceil((lastDay - firstDay + 1) / WEEK);
  return daysFrom(0, weeks).map((week) => {
    const from = firstDay + week * WEEK;
    const to = Math.min(from + WEEK - 1, lastDay);
    return {
      id: String(from),
      label: dayText(from, writing.tag, { day: "numeric", month: "short" }),
      ...columnOf(
        daysFrom(from, to - from + 1).map((day) => byDay.get(day)),
        writing,
      ),
      opens: { from, to },
    };
  });
}

function monthColumns({ report, writing }: Source): Column[] {
  const year = new Date(report.period.firstDay * DAY).getUTCFullYear();
  return daysFrom(0, 12).map((month) => {
    const day = Date.UTC(year, month, 1) / DAY;
    const own = report.days.filter((d) => new Date(d.day * DAY).getUTCMonth() === month);
    return {
      id: String(day),
      label: dayText(day, writing.tag, { month: "short" }),
      ...columnOf(own, writing),
      ...(day <= writing.today ? { opens: { unit: "month", day } as const } : { valueText: "–" }),
    };
  });
}

function hourColumns({ report, writing }: Source): Column[] {
  const { t, tag } = writing;
  const hourText = new Intl.DateTimeFormat(tag, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
  return (report.whole?.hours ?? []).map(({ activeMs }, hour) => ({
    id: String(hour),
    label: hour % HOUR_LABELS === 0 ? String(hour) : "",
    value: activeMs,
    // Two hours in three have no label, so the value names its own.
    valueText: t("stats.chart.hour", {
      hour: hourText.format(hour * HOUR),
      duration: timePlayedText(activeMs, t),
    }),
  }));
}

function weekdayColumns({ report, writing }: Source): Column[] {
  return daysFrom(MONDAY, WEEK).map((day) => {
    const weekday = report.weekdays[weekdayOf(day)];
    const value = weekday && weekday.days > 0 ? weekday.activeMs / weekday.days : 0;
    return {
      id: String(day),
      label: dayText(day, writing.tag, { weekday: "short" }),
      value,
      valueText: weekday?.days ? timePlayedText(value, writing.t) : writing.t("stats.unknown"),
    };
  });
}

const TITLES: Record<Unit | "hours" | "weekdays", PresentationKey> = {
  days: "stats.chart.by-day",
  weeks: "stats.chart.by-week",
  months: "stats.chart.by-month",
  hours: "stats.chart.by-hour",
  weekdays: "stats.chart.by-weekday",
};

const BUTTONS: Record<Unit, PresentationKey> = {
  days: "stats.chart.days",
  weeks: "stats.chart.weeks",
  months: "stats.chart.months",
};

interface ChartProps {
  readonly reader: StatsReader;
  readonly span: PeriodSpan;
  readonly scope: StatsScope;
  readonly writing: Writing;
  readonly kind: ChartKind;
  readonly onKind: (kind: ChartKind) => void;
  readonly onOpen: (span: PeriodSpan) => void;
}

function DaysChart(props: ChartProps & { readonly unit: Unit }) {
  const { reader, span, scope, writing, unit } = props;
  const tab = tabOf(span);
  const { report, before, change } = reader.period(span, scope);
  const source = { report, writing };
  const compared = change !== null && unit === "days";
  const columns = {
    days: () => dayColumns(source, compared ? reader.daysBefore(span, scope) : undefined),
    weeks: () => weekColumns(source),
    months: () => monthColumns(source),
  }[unit]();
  const open = (id: string) => {
    const opens = columns.find((column) => column.id === id)?.opens;
    if (opens) props.onOpen(opens);
  };
  return (
    <ShColumnChart
      label={writing.t(TITLES[unit])}
      columns={columns}
      legend={
        compared
          ? [{ tone: "accent", label: shortPeriodText(tab, report.period, writing) }]
          : undefined
      }
      trendLabel={beforeText(tab, report.period, before.period, writing)}
      onActivate={open}
      okLabel={writing.t("stats.chart.open")}
    />
  );
}

/** The hours, or why the period has none: a daily total does not say when its play was. */
function HoursChart(props: Source) {
  const { t } = props.writing;
  if (props.report.whole)
    return <ShColumnChart label={t(TITLES.hours)} columns={hourColumns(props)} />;
  return (
    <ShFocusable className="sh-focusable" focusable>
      <ShEmptyState title={t("stats.chart.no-hours")} />
    </ShFocusable>
  );
}

function hoursNote({ whole, totals }: PeriodReport, t: Writing["t"]): string | undefined {
  if (!whole || !totals?.folded) return undefined;
  return t("stats.chart.folded", { count: whole.sessions, folded: totals.folded });
}

/** One chart of a period at a time, chosen by three buttons. */
export function Chart(props: ChartProps) {
  const { reader, span, scope, writing, kind } = props;
  const { t } = writing;
  const { report } = reader.period(span, scope);
  const unit = unitOf(tabOf(span), report);
  const source = { report, writing };
  return (
    <ShSection
      variant="page"
      title={t(TITLES[kind === "days" ? unit : kind])}
      note={kind === "hours" ? hoursNote(report, t) : undefined}
      headerControl={
        <ShSegmented
          ariaLabel={t("stats.chart.label")}
          value={kind}
          onChange={props.onKind}
          options={[
            { value: "days", label: t(BUTTONS[unit]) },
            { value: "hours", label: t("stats.chart.hours") },
            { value: "weekdays", label: t("stats.chart.weekdays") },
          ]}
        />
      }
    >
      {kind === "days" ? <DaysChart {...props} unit={unit} /> : null}
      {kind === "hours" ? <HoursChart {...source} /> : null}
      {kind === "weekdays" ? (
        <ShColumnChart label={t(TITLES.weekdays)} columns={weekdayColumns(source)} />
      ) : null}
    </ShSection>
  );
}
