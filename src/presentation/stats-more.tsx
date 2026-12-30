// The rest of a period's numbers: its sessions' lengths, its days, its battery and its devices.
import { ShKeyValue, type ShKeyValueItem, ShSection, ShValueRow } from "@shelveslabs/ui";
import {
  batteryUse,
  type PeriodReport,
  type ReportDevice,
  type ReportTotals,
  type Session,
  type SessionMeasures,
} from "../index";
import { batteryPercent } from "./battery";
import type { DeviceNames } from "./stats-filters";
import { dayText, joined, momentText, timePlayedText, type Writing } from "./stats-text";

interface MoreProps {
  readonly report: PeriodReport;
  readonly sessions: readonly Session[];
  readonly devices: DeviceNames;
  readonly named: (game: { readonly appId: number; readonly name?: string }) => string;
  readonly writing: Writing;
}

const isItem = (item: ShKeyValueItem | null) => item !== null;

function lengthItems(
  { longest, medianMs }: SessionMeasures,
  { named, writing }: MoreProps,
): (ShKeyValueItem | null)[] {
  const { t, tag } = writing;
  return [
    medianMs === null
      ? null
      : { key: "median", label: t("stats.more.median"), value: timePlayedText(medianMs, t) },
    longest && {
      key: "longest",
      label: t("stats.more.longest"),
      value: timePlayedText(longest.activeMs, t),
      note: joined([named(longest), momentText(longest.start, tag)], t),
    },
  ];
}

/** The days' records, for more than one day. */
function dayItems(totals: ReportTotals, { report, writing }: MoreProps): ShKeyValueItem[] {
  const { t, tag } = writing;
  const { longestDay } = totals;
  if (!longestDay || report.period.firstDay === report.period.lastDay) return [];
  return [
    {
      key: "day",
      label: t("stats.more.longest-day"),
      value: timePlayedText(longestDay.activeMs, t),
      note: dayText(longestDay.day, tag, { weekday: "short", day: "numeric", month: "short" }),
    },
    {
      key: "run",
      label: t("stats.more.run"),
      value: t("stats.more.days", { count: totals.longestStreak }),
    },
  ];
}

const doubtItems = (measures: SessionMeasures, { t }: Writing) => [
  ...inputItems(measures, t),
  { key: "idle", label: t("stats.more.idle"), value: timePlayedText(measures.idleMs, t) },
  {
    key: "uncertain",
    label: t("stats.more.uncertain"),
    value: timePlayedText(measures.uncertainMs, t),
    note:
      measures.doubtful > 0 ? t("stats.more.doubtful", { count: measures.doubtful }) : undefined,
  },
];

/** The play time with input and without, shown once some of it had none. */
function inputItems({ inputMs, noInputMs }: SessionMeasures, t: Writing["t"]): ShKeyValueItem[] {
  if (noInputMs === 0) return [];
  return [
    { key: "input", label: t("stats.more.with-input"), value: timePlayedText(inputMs, t) },
    { key: "no-input", label: t("stats.more.no-input"), value: timePlayedText(noInputMs, t) },
  ];
}

function items(totals: ReportTotals, props: MoreProps): ShKeyValueItem[] {
  const { t } = props.writing;
  const { whole } = props.report;
  const average = {
    key: "average",
    label: t("stats.more.average"),
    value: timePlayedText(totals.averageMs ?? 0, t),
  };
  return [
    average,
    ...(whole ? lengthItems(whole, props) : []),
    ...dayItems(totals, props),
    ...(whole ? doubtItems(whole, props.writing) : []),
  ].filter(isItem);
}

function wholeNote({ whole, totals }: PeriodReport, t: Writing["t"]): string | undefined {
  if (!totals?.folded) return undefined;
  return whole ? t("stats.more.whole", { count: whole.sessions }) : t("stats.more.only-totals");
}

function Battery({ sessions, writing }: MoreProps) {
  const battery = batteryUse(sessions);
  if (!battery) return null;
  const { t } = writing;
  return (
    <ShValueRow
      focusable
      label={t("stats.totals.battery")}
      value={t("stats.totals.battery-used", {
        percent: batteryPercent(battery.percent),
        duration: timePlayedText(battery.playedMs, t),
      })}
    />
  );
}

function Device(props: { device: ReportDevice; name: string; t: Writing["t"] }) {
  const { device, t } = props;
  const sessions = t("stats.games.sessions", { count: device.sessions });
  return (
    <ShValueRow
      focusable
      label={props.name}
      value={joined([timePlayedText(device.activeMs, t), sessions], t)}
    />
  );
}

/** What a period's totals leave out; nothing for a period without play. */
export function More(props: MoreProps) {
  const { report, devices, writing } = props;
  const { t } = writing;
  if (!report.totals || report.totals.sessions === 0) return null;
  return (
    <ShSection variant="page" title={t("stats.more.title")} note={wholeNote(report, t)}>
      <ShKeyValue items={items(report.totals, props).map((item) => ({ ...item, mono: false }))} />
      <Battery {...props} />
      {report.devices.map((device) => (
        <Device
          key={device.device}
          device={device}
          name={devices.get(device.device) ?? t("stats.device.other")}
          t={t}
        />
      ))}
    </ShSection>
  );
}
