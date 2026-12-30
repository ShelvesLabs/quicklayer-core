// The days a range covers: the last 7, 30 or 90, or two dates chosen on a calendar.
import { ShDropdownRow, ShSection } from "@shelveslabs/ui";
import { ShDateRow } from "@shelveslabs/ui/pickers";
import { DAY, type DayRange, type PeriodSpan } from "../index";
import type { PresentationKey } from "./catalogs";
import type { Writing } from "./stats-text";

const PICKS: readonly (readonly [number, PresentationKey])[] = [
  [7, "stats.range.week"],
  [30, "stats.period.month"],
  [90, "stats.period.quarter"],
];

/** The range the page opens on. */
export const LAST_WEEK: PeriodSpan = { lastDays: 7 };

const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const dayOf = (date: string) => Date.parse(date) / DAY;

interface RangeProps {
  /** The days shown. */
  readonly range: DayRange;
  /** The earliest day the history may keep. */
  readonly first: number;
  /** The days sessions are kept whole. */
  readonly retentionDays: number;
  readonly writing: Writing;
  readonly onChange: (span: PeriodSpan) => void;
}

function DateRow(props: RangeProps & { label: string; day: number; onDay: (day: number) => void }) {
  const { t, tag, today } = props.writing;
  return (
    <ShDateRow
      label={props.label}
      title={props.label}
      value={dateOf(props.day)}
      min={dateOf(props.first)}
      max={dateOf(today)}
      today={dateOf(today)}
      locale={tag}
      onChange={(date) => props.onDay(dayOf(date))}
      texts={{
        previous: t("stats.range.month-before"),
        next: t("stats.range.month-after"),
        choose: t("stats.range.choose"),
        none: "",
        cancel: t("stats.correct.cancel"),
      }}
    />
  );
}

/** The range's shortcuts and its two dates; one past the other moves both. */
export function RangePicker(props: RangeProps) {
  const { range, writing, onChange } = props;
  const { t, today } = writing;
  const picks = PICKS.filter(([days]) => days < 90 || props.retentionDays >= days);
  const length = range.to === today ? today - range.from + 1 : 0;
  return (
    <ShSection>
      <ShDropdownRow
        presentation="inline"
        label={t("stats.range.picks")}
        menuTitle={t("stats.range.picks")}
        options={picks.map(([days, label]) => ({ value: days, label: t(label) }))}
        value={length}
        onChange={(lastDays) => onChange({ lastDays })}
      />
      <DateRow
        {...props}
        label={t("stats.range.from")}
        day={range.from}
        onDay={(from) => onChange({ from, to: Math.max(range.to, from) })}
      />
      <DateRow
        {...props}
        label={t("stats.range.to")}
        day={range.to}
        onDay={(to) => onChange({ from: Math.min(range.from, to), to })}
      />
    </ShSection>
  );
}
