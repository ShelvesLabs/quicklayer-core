// The running game at a glance, a wide card at the panel's top: its art, how long it has run, its
// time this week and in the client's library, its place among the week's sessions, its usual
// length and the battery it used, each only when the history and the readings can tell it.
import { ShMediaCard, ShSkeleton } from "@shelveslabs/ui";
import type { BatteryReading, CurrentSession, Engine, Translate as TranslateOf } from "../index";
import { formatDuration, MINUTE } from "../index";
import type { GameArt } from "./art";
import { batteryUsedText } from "./battery";
import type { PresentationKey } from "./catalogs";
import { type PageArt, useGamesArt } from "./game-art";
import { type ClientPlaytime, useClientMinutes } from "./game-detail";
import { useNames, useStore } from "./hooks";
import { type GameNames, gameName, nameReading } from "./names";
import { IN, tokens } from "./theme";

type Translate = TranslateOf<PresentationKey>;

/** What the block needs from the engine: its read model and its cached reads. */
export type PlayingEngine = Pick<Engine, "state" | "current" | "summary" | "detail">;

/** What the block says of the running game. */
export interface PlayingNowFacts {
  /** The running session. */
  readonly current: CurrentSession;
  /** The running session's place among the game's sessions this week, itself included. */
  readonly weekPlace: number;
  /** The game's active time this week, the running session included. */
  readonly weekMs: number;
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
    weekMs: week?.activeMs ?? current.activeMs,
    averageMs: averageBefore(engine, current),
    battery: batteryOf(engine, current),
  };
}

/** How long the running session has run, as the views say it. */
export function runningText(current: CurrentSession, t: Translate): string {
  if (current.startUncertain) return t("explanation.current.unknown");
  const key = current.uncertainMs > 0 ? "explanation.current.about" : "explanation.current.exact";
  return t(key, { duration: formatDuration(current.activeMs, t) });
}

function batteryLine(battery: BatteryReading | null, t: Translate): string[] {
  return battery ? [batteryUsedText(battery, t)] : [];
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

/** The card's lines: the week's time and the library's total, then the other facts. */
function cardLines(facts: PlayingNowFacts, libraryMinutes: number | undefined, t: Translate) {
  return [
    t("playing.week", { duration: formatDuration(facts.weekMs, t) }),
    ...(libraryMinutes === undefined
      ? []
      : [t("stats.detail.client", { duration: formatDuration(libraryMinutes * MINUTE, t) })]),
    ...playingLines(facts, t),
  ];
}

// The wide banner suits the card's frame; the cover, cut to it, stands in without one.
const wideFirst = (art: GameArt | undefined) => [...(art?.header ?? []), ...(art?.capsule ?? [])];

function useCardArt(art: PageArt | undefined, appId: number): string | undefined {
  const known = useGamesArt(art, [appId])[appId];
  const first = art?.untried(wideFirst(known))[0];
  return first === undefined ? undefined : art?.held(first);
}

/** The card's own spacing in the panel, and the box behind its art. */
export const PLAYING_CSS = `${tokens(`
--ql-playing-pad:8px var(--ql-pad-x) 4px;
--ql-playing-fill:var(--ql-surface-raised);
`)}
${IN} .ql-playing{padding:var(--ql-playing-pad)}
`;

/** What the running game's card draws from. */
export interface PlayingNowProps {
  readonly engine: PlayingEngine;
  readonly t: Translate;
  /** The client's name for a game whose session has none. */
  readonly names?: GameNames;
  /** The game's art; the card shows its name on a plain box without it. */
  readonly art?: PageArt;
  /** The client's own total for the game, shown apart from the history's. */
  readonly clientPlaytime?: ClientPlaytime;
  /** A on the card, such as opening the statistics. */
  readonly onOpen?: () => void;
}

function PlayingCard(props: PlayingNowProps & { facts: PlayingNowFacts }) {
  const { facts, t } = props;
  const { appId } = facts.current;
  const library = useClientMinutes(appId, props.clientPlaytime);
  const names = useNames(props.names);
  const reading = nameReading(facts.current, names);
  return (
    <div className="ql-playing">
      <style>{PLAYING_CSS}</style>
      <ShMediaCard
        size="featured"
        title={reading ? <ShSkeleton lines={1} /> : gameName(facts.current, t, names)}
        label={reading ? t("overlay.card.reading-name") : undefined}
        art={useCardArt(props.art, appId)}
        fill="var(--ql-playing-fill)"
        caption={runningText(facts.current, t)}
        description={cardLines(facts, library, t).join(t("explanation.separator"))}
        onActivate={props.onOpen}
      />
    </div>
  );
}

/** The running game's card; nothing while no game runs. */
export function PlayingNow(props: PlayingNowProps) {
  useStore(props.engine.state);
  const facts = playingNow(props.engine);
  if (!facts) return null;
  return <PlayingCard key={facts.current.appId} {...props} facts={facts} />;
}
