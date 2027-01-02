// A period's four numbers, each with the one of the period before it.
import { ShSection, ShTileGrid } from "@shelveslabs/ui";
import { ShMetric, type ShMetricChange } from "@shelveslabs/ui/charts";
import { MINUTE, type ReportChange, type ReportTotals } from "../index";
import type { PeriodReading } from "./stats-reader";
import {
  beforeText,
  joined,
  momentText,
  timePlayedText,
  type StatsTab,
  type Writing,
} from "./stats-text";

/** The narrowest a number gets before the line breaks, in px. */
const NARROWEST = 170;

interface TotalsProps {
  readonly tab: StatsTab;
  readonly reading: PeriodReading;
  readonly writing: Writing;
}

const DIRECTIONS = {
  up: ["+", "stats.change.up"],
  down: ["−", "stats.change.down"],
} as const;

function changeOf(
  value: number,
  text: string,
  approximate: boolean,
  t: Writing["t"],
): ShMetricChange {
  if (value === 0) {
    const same = t("stats.change.same");
    return { direction: "flat", text: same, directionText: "" };
  }
  const direction = value > 0 ? "up" : "down";
  const [sign, name] = DIRECTIONS[direction];
  const change = `${sign}${text}`;
  return {
    direction,
    text: approximate ? t("stats.change.about", { change }) : change,
    directionText: t(name),
  };
}

// "About under a minute" says nothing.
const isAbout = (change: ReportChange, key: keyof ReportTotals) =>
  change.approximate && (key !== "activeMs" || Math.abs(change.activeMs) >= MINUTE);

const MEASURES = [
  { key: "activeMs", label: "stats.totals.time", text: timePlayedText },
  { key: "sessions", label: "stats.totals.sessions", text: String },
  { key: "activeDays", label: "stats.totals.days", text: String },
] as const;

function notes(totals: ReportTotals, change: ReportChange | null, props: TotalsProps) {
  const { t, tag } = props.writing;
  const { to } = props.reading.before.period;
  return joined(
    [
      change?.sameStretch ? t("stats.note.same-stretch", { time: momentText(to, tag) }) : undefined,
      totals.estimated ? t("stats.note.estimated") : undefined,
      totals.sharedMs > 0 ? t("stats.note.overlap") : undefined,
    ],
    t,
  );
}

function Known(props: TotalsProps & { readonly totals: ReportTotals }) {
  const { totals, writing } = props;
  const { report, before, change } = props.reading;
  const { t } = writing;
  const name = beforeText(props.tab, report.period, before.period, writing);
  const was = (value: string) =>
    change ? t("stats.before.value", { period: name, value }) : undefined;
  return (
    <ShSection note={notes(totals, change, props)}>
      <ShTileGrid minWidth={NARROWEST} fill label={t("stats.totals.title")}>
        {MEASURES.map(({ key, label, text }) => (
          <ShMetric
            key={key}
            label={t(label)}
            value={text(totals[key], t)}
            change={
              change
                ? changeOf(change[key], text(Math.abs(change[key]), t), isAbout(change, key), t)
                : undefined
            }
            detail={was(text(before.totals?.[key] ?? 0, t))}
          />
        ))}
        <ShMetric
          label={t("stats.totals.games")}
          value={report.games.length}
          detail={was(String(before.games.length))}
        />
      </ShTileGrid>
    </ShSection>
  );
}

function Unknown({ t }: Pick<Writing, "t">) {
  const labels = [...MEASURES.map(({ label }) => label), "stats.totals.games"] as const;
  return (
    <ShSection>
      <ShTileGrid minWidth={NARROWEST} fill label={t("stats.totals.title")}>
        {labels.map((label) => (
          <ShMetric key={label} label={t(label)} value={t("stats.unknown")} />
        ))}
      </ShTileGrid>
    </ShSection>
  );
}

/** The play time, the sessions, the days played and the games, or that there is no data. */
export function Totals(props: TotalsProps) {
  const { totals } = props.reading.report;
  return totals ? <Known {...props} totals={totals} /> : <Unknown t={props.writing.t} />;
}
