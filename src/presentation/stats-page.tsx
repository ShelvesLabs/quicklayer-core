// The statistics page: the session running now and one period's or range's totals and games, read
// from the engine's cached summaries, and each game's detail. The panel opens it; the cards stay
// as they are.
import {
  nextTabId,
  ShEmptyState,
  ShFocusable,
  ShNavRow,
  ShPageShell,
  ShPillTabs,
  ShProvider,
  ShSection,
  ShSliderRow,
  ShValueRow,
  type HostUiPort,
  type ShPillTab,
  type ShPress,
} from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import {
  type AccountScope,
  batteryUse,
  type CurrentSession,
  type DayRange,
  type Engine,
  formatDuration,
  type GameSummary,
  type I18nView,
  type PeriodSummary,
  type Session,
  STATS_PERIODS,
  type StatsPeriod,
  type SummarySpan,
  type Translate as TranslateOf,
} from "../index";
import { AccountChoice, useShownScope } from "./account-choice";
import { batteryPercent } from "./battery";
import type { PresentationKey } from "./catalogs";
import { GamePicture, type PageArt, useGamesArt } from "./game-art";
import { type ClientPlaytime, CorrectView, dayLabel, GameDetailView } from "./game-detail";
import { useStore, useTranslator } from "./hooks";
import { type GameNames, gameName } from "./names";
import { PeriodIcon } from "./stats-icons";
import { IN, QUICKLAYER_ID, tokens } from "./theme";

type Translate = TranslateOf<PresentationKey>;

/** The page's own rules, beside the UI library's stylesheet: a level below the first keeps the
 *  page's full height, and each game's picture its box. */
export const STATS_CSS = `${tokens(`
--ql-game-art-size:32px;
--ql-game-art-capsule-height:48px;
--ql-game-art-radius:var(--ql-radius-sm);
--ql-game-art-bg:var(--ql-surface-raised);
`)}
${IN}{--ql-game-art-radius:var(--ql-radius-sm)}
${IN} .ql-level{height:100%}
${IN} .ql-game-art{display:block;flex:0 0 auto;width:var(--ql-game-art-size);height:var(--ql-game-art-size);border-radius:var(--ql-game-art-radius);object-fit:cover;background:var(--ql-game-art-bg)}
${IN} .ql-game-art--capsule{height:var(--ql-game-art-capsule-height)}
`;

/** What the page needs from the engine: the read model, its cached reads and the correction. */
export type StatsEngine = Pick<
  Engine,
  "state" | "current" | "summary" | "detail" | "correct" | "today" | "accounts" | "chooseScope"
>;

/** What the statistics page draws from. */
export interface StatsPageProps {
  /** Reads and the correction. */
  readonly engine: StatsEngine;
  /** The active catalog's text; the page re-renders when the language changes. */
  readonly i18n: I18nView<PresentationKey>;
  /** The root's plugin id; the page's rules and a theme's selectors expect `QUICKLAYER_ID`, the
   *  default. */
  readonly pluginId?: string;
  /** The product's name, for the page's title. */
  readonly name: string;
  /** The host's UI port; the page draws with the UI library's defaults without it. */
  readonly ui?: HostUiPort;
  /** The UI library's stylesheet text, as the edition loads it. */
  readonly css?: string;
  /** Called when the user leaves the page. */
  readonly goBack: () => void;
  /** The client's own playtime per game, from the platform's library; shown apart, never summed. */
  readonly clientPlaytime?: ClientPlaytime;
  /** The client's name for a game whose sessions have none. */
  readonly names?: GameNames;
  /** The games' art beside their names; empty boxes without it. */
  readonly art?: PageArt;
  /** The game whose detail the page opens on, read when it opens; back from it leaves the page. */
  readonly game?: number;
}

/** A game's name as the page writes it. */
type Named = (game: { readonly appId: number; readonly name?: string }) => string;

type Tab = StatsPeriod | "range";

const PERIOD: Record<Tab, PresentationKey> = {
  today: "stats.period.today",
  week: "stats.period.week",
  month: "stats.period.month",
  quarter: "stats.period.quarter",
  range: "stats.period.range",
};

function currentText(current: CurrentSession, t: Translate): string {
  if (current.startUncertain) return t("explanation.current.unknown");
  const key = current.uncertainMs > 0 ? "explanation.current.about" : "explanation.current.exact";
  return t(key, { duration: formatDuration(current.activeMs, t) });
}

function Now(props: { current: CurrentSession | null; named: Named; t: Translate }) {
  const { current, t } = props;
  return (
    <ShSection>
      <ShValueRow
        label={t("stats.now.label")}
        description={current ? currentText(current, t) : undefined}
        value={current ? props.named(current) : t("stats.now.none")}
        focusable
      />
    </ShSection>
  );
}

function notes(summary: PeriodSummary, t: Translate): string | undefined {
  const lines = [
    ...(summary.quality === "estimated" ? [t("stats.note.estimated")] : []),
    ...(summary.overlapMs > 0 ? [t("stats.note.overlap")] : []),
  ];
  return lines.length > 0 ? lines.join(t("explanation.separator")) : undefined;
}

/** "0 min" for a period without play, where "under a minute" would mislead. */
function playTime(ms: number, t: Translate): string {
  return ms > 0 ? formatDuration(ms, t) : t("explanation.duration.minutes", { count: 0 });
}

/** The battery the period's sessions on this device used while it drained, from each game's
 *  detail of the same span. */
function periodBattery(
  engine: StatsEngine,
  summary: PeriodSummary,
  span: SummarySpan,
  scope: AccountScope,
) {
  const sessions = summary.games.flatMap((g) => engine.detail(g.appId, span, scope).sessions);
  return batteryUse(sessions);
}

function Totals(props: {
  engine: StatsEngine;
  summary: PeriodSummary;
  span: SummarySpan;
  scope: AccountScope;
  t: Translate;
}) {
  const { summary, t } = props;
  const battery = periodBattery(props.engine, summary, props.span, props.scope);
  return (
    <ShSection title={t(PERIOD[summary.period])} note={notes(summary, t)}>
      <ShValueRow label={t("stats.totals.time")} value={playTime(summary.activeMs, t)} focusable />
      <ShValueRow label={t("stats.totals.sessions")} value={String(summary.sessions)} focusable />
      <ShValueRow label={t("stats.totals.games")} value={String(summary.games.length)} focusable />
      {battery ? (
        <ShValueRow
          focusable
          label={t("stats.totals.battery")}
          value={t("stats.totals.battery-used", {
            percent: batteryPercent(battery.percent),
            duration: formatDuration(battery.playedMs, t),
          })}
        />
      ) : null}
    </ShSection>
  );
}

function Games(props: {
  games: readonly GameSummary[];
  named: Named;
  art?: PageArt;
  t: Translate;
  onOpen: (appId: number) => void;
}) {
  const { games, t } = props;
  const art = useGamesArt(
    props.art,
    games.map((game) => game.appId),
  );
  return (
    <ShSection title={t("stats.games.title")}>
      {games.length === 0 ? (
        <ShFocusable className="sh-focusable" focusable>
          <ShEmptyState title={t("stats.games.empty")} />
        </ShFocusable>
      ) : (
        games.map((game) => (
          <ShNavRow
            key={game.appId}
            icon={<GamePicture appId={game.appId} art={art[game.appId]} memory={props.art} />}
            label={props.named(game)}
            description={t("stats.games.sessions", { count: game.sessions })}
            meta={formatDuration(game.activeMs, t)}
            onActivate={() => props.onOpen(game.appId)}
          />
        ))
      )}
    </ShSection>
  );
}

// B on a game or on a correction goes back one level, not out of the page: the press is taken
// before the client goes back on its own. Both ways only set the level, so either may run.
function Level(props: { nested: boolean; onBack: () => void; children: ReactNode }) {
  const { onBack } = props;
  if (!props.nested) return props.children;
  const onPress = (press: ShPress) => {
    if (press.button !== "CANCEL") return false;
    onBack();
    return true;
  };
  return (
    <ShFocusable className="ql-level" onCancel={onBack} onPress={onPress}>
      {props.children}
    </ShFocusable>
  );
}

function RangePicker(props: {
  range: DayRange;
  first: number;
  today: number;
  tag: string;
  t: Translate;
  onChange: (range: DayRange) => void;
}) {
  const { range, first, today, tag, t, onChange } = props;
  const date = (day: number) => dayLabel(day, tag);
  return (
    <ShSection>
      <ShSliderRow
        label={t("stats.range.from")}
        value={range.from}
        min={first}
        max={today}
        onChange={(from) => onChange({ from, to: Math.max(range.to, from) })}
        formatValue={date}
      />
      <ShSliderRow
        label={t("stats.range.to")}
        value={range.to}
        min={first}
        max={today}
        onChange={(to) => onChange({ from: Math.min(range.from, to), to })}
        formatValue={date}
      />
    </ShSection>
  );
}

function asOf(at: number, tag: string): string {
  return new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }).format(at);
}

/** The game whose detail is shown; back from it goes to the list, or out of the page when the
 *  page opened on it. */
function useShownGame(start: number | undefined, goBack: () => void) {
  const [game, openGame] = useState<number | null>(start ?? null);
  const leaveGame = start === undefined ? () => openGame(null) : goBack;
  return { game, openGame, leaveGame };
}

/**
 * The statistics page: a period's totals and games, each game's detail and the correction of a session.
 */
export function StatsPage(props: StatsPageProps) {
  const { engine } = props;
  // Re-renders on every engine change; the reads are cached per change and per minute.
  const { retentionDays, historyDays, account } = useStore(engine.state);
  const t = useTranslator(props.i18n);
  const named: Named = (game) => gameName(game, t, props.names);
  const { tag } = useStore(props.i18n.state);
  const [period, setPeriod] = useState<Tab>("today");
  const [range, setRange] = useState<DayRange>(() => {
    const today = engine.today();
    return { from: today - 6, to: today };
  });
  const scope = useShownScope(engine);
  const { game, openGame, leaveGame } = useShownGame(props.game, props.goBack);
  const [correcting, setCorrecting] = useState<Session | null>(null);
  const tabIds: Tab[] = [
    ...STATS_PERIODS.filter((id) => id !== "quarter" || retentionDays >= 90),
    "range",
  ];
  const tabs: ShPillTab<Tab>[] = tabIds.map((id) => ({
    id,
    label: t(PERIOD[id]),
    icon: <PeriodIcon period={id} />,
  }));
  const onBumper = (dir: -1 | 1) => {
    const next = nextTabId(tabs, period, dir);
    if (!next) return false;
    setPeriod(next);
    return true;
  };
  const span = period === "range" ? range : period;
  const summary = engine.summary(span, scope);
  const today = engine.today();
  const shell = (title: string, onBack: () => void, body: ReactNode, withTabs: boolean) => {
    const page = (
      <ShPageShell
        title={title}
        onBack={onBack}
        backLabel={t("stats.back")}
        onBumper={withTabs ? onBumper : undefined}
        tabs={
          withTabs ? (
            <ShPillTabs
              tabs={tabs}
              active={period}
              onChange={setPeriod}
              ariaLabel={t("stats.periods")}
            />
          ) : undefined
        }
      >
        {body}
      </ShPageShell>
    );
    return (
      <ShProvider
        pluginId={props.pluginId ?? QUICKLAYER_ID}
        ui={props.ui}
        surface="page"
        css={props.css}
      >
        <style>{STATS_CSS}</style>
        <Level nested={!withTabs} onBack={onBack}>
          {page}
        </Level>
      </ShProvider>
    );
  };

  if (game !== null) {
    const detail = engine.detail(game, span, scope);
    const title = named({ appId: game, name: detail.name });
    if (correcting) {
      const close = () => setCorrecting(null);
      const save = (activeMs: number) => void engine.correct(correcting.id, activeMs).then(close);
      return shell(
        title,
        close,
        <CorrectView session={correcting} tag={tag} t={t} onSave={save} onCancel={close} />,
        false,
      );
    }
    return shell(
      title,
      leaveGame,
      <GameDetailView
        accounts={<AccountChoice engine={engine} t={t} />}
        detail={detail}
        account={account}
        clientPlaytime={props.clientPlaytime}
        tag={tag}
        t={t}
        onCorrect={setCorrecting}
      />,
      false,
    );
  }

  return shell(
    props.name,
    props.goBack,
    <>
      <Now current={engine.current()} named={named} t={t} />
      <AccountChoice engine={engine} t={t} />
      {period === "range" ? (
        <RangePicker
          range={range}
          first={today - historyDays + 1}
          today={today}
          tag={tag}
          t={t}
          onChange={setRange}
        />
      ) : null}
      <Totals engine={engine} summary={summary} span={span} scope={scope} t={t} />
      <Games games={summary.games} named={named} art={props.art} t={t} onOpen={openGame} />
      <ShFocusable className="sh-focusable" focusable>
        <ShSection note={t("stats.asof", { time: asOf(summary.asOf, tag) })} />
      </ShFocusable>
    </>,
    true,
  );
}
