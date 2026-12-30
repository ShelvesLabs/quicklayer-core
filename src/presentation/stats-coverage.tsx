// What the page says of a period the history does not hold whole.
import { ShBanner } from "@shelveslabs/ui";
import { localDay, type PeriodReport, type PeriodSpan, periodOf } from "../index";
import type { StatsReader } from "./stats-reader";
import { dayText, periodName, type StatsTab, type Writing } from "./stats-text";

interface CoverageProps {
  readonly tab: StatsTab;
  readonly report: PeriodReport;
  readonly reader: StatsReader;
  readonly writing: Writing;
  /** Whether an account or a device narrows the page: the history told of is then only theirs. */
  readonly filtered?: boolean;
  readonly onShow: (span: PeriodSpan) => void;
}

type Told = Pick<CoverageProps, "writing" | "filtered"> & { readonly first: string };

/** The period of the tab that holds the history's first day. */
function firstSpan(tab: StatsTab, first: number, { period }: PeriodReport, today: number) {
  if (tab !== "range") return { unit: tab, day: first };
  const days = period.lastDay - period.firstDay;
  return { from: first, to: Math.min(today, first + days) };
}

function Partial({ first, writing, filtered }: Told) {
  const title = filtered ? "stats.coverage.partial-filtered" : "stats.coverage.partial";
  return (
    <ShBanner focusable state="info" title={writing.t(title, { date: first })}>
      {writing.t("stats.coverage.partial-body")}
    </ShBanner>
  );
}

function Before(props: CoverageProps & { readonly day: number; readonly first: string }) {
  const { tab, writing, reader } = props;
  const { t } = writing;
  const span = firstSpan(tab, props.day, props.report, writing.today);
  const period = periodName(tab, periodOf(span, reader.calendar), writing);
  const title = props.filtered ? "stats.coverage.before-filtered" : "stats.coverage.before";
  return (
    <ShBanner
      state="info"
      title={t(title, { date: props.first })}
      action={{
        label: t("stats.coverage.go", { period }),
        onActivate: () => props.onShow(span),
      }}
    >
      {t("stats.coverage.before-body")}
    </ShBanner>
  );
}

/** Where the history starts, for a period that is not all in it; nothing for one that is. */
export function CoverageNotice(props: CoverageProps) {
  const { report, reader, writing } = props;
  const { status, since } = report.coverage;
  if (status === "known") return null;
  if (since === null)
    return <ShBanner focusable state="info" title={writing.t("stats.coverage.none")} />;
  const day = localDay(since, reader.calendar);
  const first = dayText(day, writing.tag, { dateStyle: "long" });
  return status === "partial" ? (
    <Partial first={first} writing={writing} filtered={props.filtered} />
  ) : (
    <Before {...props} day={day} first={first} />
  );
}
