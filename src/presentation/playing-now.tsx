// The running game at a glance, the current card widened: how long it has run, its place among
// the week's sessions, its usual length and the battery it used, each only when the history and
// the readings can tell it.
import { ShSection, ShValueRow } from "@shelveslabs/ui";
import type { BatteryReading, CurrentSession, Engine, Translate as TranslateOf } from "../index";
import { formatDuration } from "../index";
import { batteryPercent } from "./battery";
import type { PresentationKey } from "./catalogs";
import { useStore } from "./hooks";
import { type GameNames, gameName } from "./names";

type Translate = TranslateOf<PresentationKey>;

/** What the block needs from the engine: its read model and its cached reads. */
export type PlayingEngine = Pick<Engine, "state" | "current" | "summary" | "detail">;

/** What the block says of the running game. */
export interface PlayingNowFacts {
  /** The running session. */
  readonly current: CurrentSession;
  /** The running session's place among the game's sessions this week, itself included. */
  readonly weekPlace: number;
  /** The game's finished sessions in the last 30 days, on average; null with none. */
  readonly averageMs: number | null;
  /** Only with two battery readings or more taken while it ran. */
  readonly battery: BatteryReading | null;
}

function averageBefore(engine: PlayingEngine, current: CurrentSession): number | null {
  const month = engine.summary("month").games.find((g) => g.appId === current.appId);
  const finished = (month?.sessions ?? 1) - 1;
  if (!month || finished <= 0) return null;
  return Math.round((month.activeMs - current.activeMs) / finished);
}

function batteryOf(engine: PlayingEngine, current: CurrentSession): BatteryReading | null {
  const running = engine
    .detail(current.appId, "today")
    .sessions.find((s) => s.start === current.start);
  return running?.battery ?? null;
}

/** The facts of the running game, or null while nothing runs. */
export function playingNow(engine: PlayingEngine): PlayingNowFacts | null {
  const current = engine.current();
  if (!current) return null;
  const week = engine.summary("week").games.find((g) => g.appId === current.appId);
  return {
    current,
    weekPlace: week?.sessions ?? 1,
    averageMs: averageBefore(engine, current),
    battery: batteryOf(engine, current),
  };
}

function durationText(current: CurrentSession, t: Translate): string {
  if (current.startUncertain) return t("explanation.current.unknown");
  const key = current.uncertainMs > 0 ? "explanation.current.about" : "explanation.current.exact";
  return t(key, { duration: formatDuration(current.activeMs, t) });
}

function batteryLine(battery: BatteryReading | null, t: Translate): string[] {
  if (!battery) return [];
  if (battery.state === "charge") return [t("stats.battery.charging")];
  return [t("stats.battery.used", { percent: batteryPercent(battery.from - battery.to) })];
}

/** The lines under the game: the week's place from the second session on, the average, the battery. */
export function playingLines(facts: PlayingNowFacts, t: Translate): string[] {
  return [
    ...(facts.weekPlace >= 2 ? [t("explanation.current.place", { count: facts.weekPlace })] : []),
    ...(facts.averageMs === null
      ? []
      : [t("playing.average", { duration: formatDuration(facts.averageMs, t) })]),
    ...batteryLine(facts.battery, t),
  ];
}

/** Draws nothing while no game runs. */
export function PlayingNow(props: {
  readonly engine: PlayingEngine;
  readonly t: Translate;
  /** The client's name for a game whose session has none. */
  readonly names?: GameNames;
}) {
  const { t } = props;
  useStore(props.engine.state);
  const facts = playingNow(props.engine);
  if (!facts) return null;
  const lines = playingLines(facts, t);
  return (
    <ShSection title={t("stats.now.label")}>
      <ShValueRow
        label={gameName(facts.current, t, props.names)}
        value={durationText(facts.current, t)}
        description={lines.length > 0 ? lines.join(t("explanation.separator")) : undefined}
      />
    </ShSection>
  );
}
