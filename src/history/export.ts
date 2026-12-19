// The history as one self-describing file: units, unambiguous instants, sources and ids an
// importer can dedupe by. Pure, so the same history always exports the same text.
import type { Session } from "../sessions/sessions";
import { DAY, SECOND } from "../shared/time";
import { dailyKey, type DailyAggregate } from "./records";
import type { HistoryView } from "./store";

/** What an export is written from. */
export interface ExportInput {
  /** The history to write. */
  readonly view: Pick<HistoryView, "sessions" | "daily" | "device">;
  /** When the export is made, in ms since the epoch. */
  readonly now: number;
  /** The client's offset at `now`, with `Date#getTimezoneOffset` meaning. */
  readonly tzOffsetMin: number;
  /** The IANA time zone, written into the file when known. */
  readonly timeZone?: string;
}

type Mark = "start-uncertain" | "end-uncertain" | "sleep-uncertain" | "capped" | "clock-adjusted";

const instant = (ms: number) => new Date(ms).toISOString();
const seconds = (ms: number) => Math.round(ms / SECOND);

function marks(s: Session): Mark[] {
  const f = s.flags;
  const out: Mark[] = [];
  if (f.startUncertain) out.push("start-uncertain");
  if (f.endUncertain) out.push("end-uncertain");
  if (f.suspendUncertain) out.push("sleep-uncertain");
  if (f.capped) out.push("capped");
  if (f.clockAdjusted) out.push("clock-adjusted");
  return out;
}

const named = (name: string | undefined) => (name !== undefined ? { name } : {});

function sessionEntry(s: Session, device: string) {
  return {
    // An imported session keeps the id it arrived with, so it stays one entry on every device.
    id: s.device ? s.id : `${device}/${s.id}`,
    kind: "session",
    appId: s.appId,
    ...named(s.name),
    start: instant(s.start),
    end: instant(s.end),
    activeSeconds: seconds(s.activeMs),
    observedSeconds: seconds(s.corrected?.observedMs ?? s.activeMs),
    source: s.corrected ? "manual" : "observed",
    account: s.account ?? null,
    marks: marks(s),
    ...(s.battery
      ? { battery: { state: s.battery.state, from: s.battery.from, to: s.battery.to } }
      : {}),
  };
}

function dailyEntry(d: DailyAggregate) {
  return {
    id: dailyKey(d),
    kind: "daily",
    appId: d.appId,
    ...named(d.name),
    day: new Date(d.day * DAY).toISOString().slice(0, 10),
    start: instant(d.start),
    end: instant(d.end),
    account: d.account ?? null,
    sessions: d.sessions,
    activeSeconds: seconds(d.activeMs),
    corrected: d.corrected ?? 0,
    source: d.corrected ? "mixed" : "observed",
  };
}

/** The closed sessions and the daily totals of the view; open sessions wait for their end. */
export function exportHistory(input: ExportInput): string {
  const { view } = input;
  const entries = [
    ...view.sessions.filter((s) => s.endReason !== "open").map((s) => sessionEntry(s, view.device)),
    ...view.daily.map(dailyEntry),
  ].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  const doc = {
    format: "quicklayer-history",
    version: 1,
    exportedAt: instant(input.now),
    timeZone: input.timeZone ?? null,
    // ISO 8601 sign: east of UTC is positive, the opposite of `getTimezoneOffset`.
    utcOffsetMinutes: input.tzOffsetMin === 0 ? 0 : -input.tzOffsetMin,
    durationUnit: "seconds",
    device: view.device,
    entries,
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}
