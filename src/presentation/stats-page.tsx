// The statistics page: the session running now, then one period's totals, chart, games and details,
// or one day's sessions, and each game's detail. The panel opens it; the cards stay as they are.
import {
  ShBlock,
  ShBlockGrid,
  ShFocusable,
  type ShHeaderAction,
  ShIcon,
  ShPageShell,
  ShPillTabs,
  ShProvider,
  ShSection,
  ShValueRow,
  type HostUiPort,
  type ShPillTab,
  type ShSettingsPort,
  useShDialogs,
} from "@shelveslabs/ui";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
  type CurrentSession,
  describeCurrent,
  type Engine,
  type GameState,
  type I18nView,
  type PeriodReport,
  type PeriodSpan,
  periodOf,
  type PlayFilesPort,
  type Session,
  type Translate as TranslateOf,
} from "../index";
import { accountIn, useShownScope } from "./account-choice";
import type { PresentationKey } from "./catalogs";
import { ChangeNotice } from "./change-notice";
import { changesIn } from "./changes";
import { ChangesPage } from "./changes-page";
import type { Dialog } from "./dialogs";
import { GamePicture, type PageArt, useGamesArt } from "./game-art";
import { IdleLeftOutRow } from "./idle-left-out";
import { type ClientPlaytime, GameDetailView } from "./game-detail";
import { notesAccount, StateChoice, stateOf } from "./game-state";
import { HistoryData, type HistoryDataEngine, sizeText, storageText } from "./history-data";
import { useNames, useNamesRetry, useStore, useTranslator } from "./hooks";
import type { HistoryFiles } from "./files";
import { ImportPage } from "./import-page";
import { useLevelFocus } from "./level-focus";
import { STOP } from "./open-focus";
import { type GameNames, gameName } from "./names";
import { Level } from "./page-level";
import { deleteOption, openAddSession, type SessionDialogs, shapeOptions } from "./session-actions";
import type { AddSessionOf } from "./session-add";
import { gameNote, NoteRow, sessionNote } from "./note";
import { NoteDialog } from "./note-dialog";
import { type Changed, type Changing, refusalText, revised, sessionLine } from "./session-change";
import { EditSession } from "./session-edit";
import { ShortSessionsPage } from "./short-sessions-page";
import type { SessionOptions } from "./session-menu";
import { Chart, type ChartKind } from "./stats-chart";
import { CoverageNotice } from "./stats-coverage";
import { STATS_CSS } from "./stats-css";
import { DaySessions } from "./stats-day";
import {
  type DeviceNames,
  deviceNames,
  Filters,
  type GameGroup,
  type PageFilter,
} from "./stats-filters";
import { type GamesView, Games } from "./stats-games";
import { More } from "./stats-more";
import { LAST_WEEK, RangePicker } from "./stats-range";
import { type StatsReader, type StatsScope, useStatsReader } from "./stats-reader";
import {
  joined,
  periodText,
  timePlayedText,
  type StatsTab,
  tabOf,
  timeText,
  type Writing,
} from "./stats-text";
import { Totals } from "./stats-totals";
import { QUICKLAYER_ID } from "./theme";

export { STATS_CSS } from "./stats-css";
export type { GameGroup } from "./stats-filters";

type Translate = TranslateOf<PresentationKey>;

/**
 * A screen of the page besides its periods and games: the history's data, the changes the user
 * made, the short sessions to delete together, or the import of a history.
 * @since 0.3.0
 */
export type StatsScreen = "data" | "changes" | "short-sessions" | "import";

/** What the page needs from the engine: the history as of now, the running session, whose play is
 *  counted, the changes to sessions, the import of a history and what keeps its data in order. */
export type StatsEngine = HistoryDataEngine &
  Pick<
    Engine,
    | "current"
    | "historyView"
    | "correct"
    | "today"
    | "accounts"
    | "chooseScope"
    | "revise"
    | "previewRevision"
    | "removeForGood"
    | "setGameState"
    | "setNote"
    | "previewPlan"
    | "importPlan"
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
  /**
   * The sets of games the page can be narrowed to, such as the user's collections.
   * @since 0.3.0
   */
  readonly groups?: readonly GameGroup[];
  /**
   * Opens the setting for how long sessions are kept whole, offered on a day that has only totals.
   * @since 0.3.0
   */
  readonly openRetention?: () => void;
  /**
   * The screen the page opens on, read when it opens; back from it leaves the page. With `game`,
   * the changes are that game's.
   * @since 0.3.0
   */
  readonly screen?: StatsScreen;
  /**
   * Where the `import` screen opens QuickLayer's own file and the ones to pick for a program, and
   * the `data` screen saves and opens the backup and the history's file; without it only the
   * histories `playFiles` finds are offered, and no backup.
   * @since 0.3.0
   */
  readonly files?: HistoryFiles;
  /**
   * What finds and reads the histories of other programs; without it the `import` screen offers
   * none of them, and the `data` screen imports QuickLayer's own file at once.
   * @since 0.3.0
   */
  readonly playFiles?: PlayFilesPort;
  /**
   * The declared settings, for the choices a game's page writes there; without them it offers none.
   * @since 0.3.0
   */
  readonly settings?: { readonly port: ShSettingsPort; readonly writable: boolean };
}

/** A game's name as the page writes it. */
type Named = (game: { readonly appId: number; readonly name?: string }) => string;

function currentText(current: CurrentSession, t: Translate): string {
  if (current.startUncertain) return t("explanation.current.unknown");
  const { activeMs, uncertainMs } = current;
  return describeCurrent(activeMs, uncertainMs > 0, t, timePlayedText(activeMs, t));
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

const TABS: readonly (readonly [StatsTab, PresentationKey, PeriodSpan])[] = [
  ["day", "stats.tab.day", { unit: "day" }],
  ["week", "stats.tab.week", { unit: "week" }],
  ["month", "stats.tab.month", { unit: "month" }],
  ["year", "stats.tab.year", { unit: "year" }],
  ["range", "stats.period.range", LAST_WEEK],
];

type LevelFocus = ReturnType<typeof useLevelFocus>;

const NO_GROUPS: readonly GameGroup[] = [];

/** The period shown, and the ones it was opened from: back goes through them. */
function useShownSpan(focus: LevelFocus) {
  const [trail, setTrail] = useState<readonly PeriodSpan[]>([TABS[0][2]]);
  return {
    span: trail[trail.length - 1],
    nested: trail.length > 1,
    show(span: PeriodSpan) {
      focus.forget();
      setTrail([span]);
    },
    /** From a button that goes with the period it was in. */
    goTo(span: PeriodSpan) {
      focus.land();
      setTrail([span]);
    },
    open(span: PeriodSpan) {
      focus.enter();
      setTrail([...trail, span]);
    },
    back() {
      focus.leave();
      setTrail(trail.slice(0, -1));
    },
  };
}

type Shown = ReturnType<typeof useShownSpan>;

/** The game whose detail is shown; back from it goes to the list, or out of the page when the
 *  page opened on it. */
function useShownGame(start: number | undefined, goBack: () => void, focus: LevelFocus) {
  const [game, setGame] = useState<number | null>(start ?? null);
  const openGame = (appId: number) => {
    focus.enter();
    setGame(appId);
  };
  const closeGame = () => {
    focus.leave();
    setGame(null);
  };
  return {
    game,
    openGame,
    dropGame: () => setGame(null),
    leaveGame: start === undefined ? closeGame : goBack,
  };
}

/** The screens over the period or the game, the last one shown; back from it goes to what it
 *  covers, or out of the page when the page opened on it. */
function useShownScreen(start: StatsScreen | undefined, goBack: () => void, focus: LevelFocus) {
  const [screens, setScreens] = useState<readonly StatsScreen[]>(start ? [start] : []);
  const openScreen = (next: StatsScreen) => {
    focus.enter();
    setScreens([...screens, next]);
  };
  const closeScreen = () => {
    focus.leave();
    setScreens(screens.slice(0, -1));
  };
  const isFirst = start !== undefined && screens.length === 1;
  return {
    screen: screens.at(-1) ?? null,
    openScreen,
    /** To the period under them, wherever the page opened. */
    dropScreen: () => setScreens([]),
    leaveScreen: isFirst ? goBack : closeScreen,
  };
}

/** What the user chose to see of a period, kept while a game or a session covers it. */
interface Look {
  readonly chart: ChartKind;
  readonly games: GamesView;
}

/** What every part of the page reads and writes with. */
interface Page {
  readonly props: StatsPageProps;
  readonly reader: StatsReader;
  readonly scope: StatsScope;
  readonly shown: Shown;
  readonly devices: DeviceNames;
  /** The line of choices, after one of the page's own when given. */
  readonly filters: (lead?: ReactNode) => ReactNode;
  readonly writing: Writing;
  readonly named: Named;
  readonly look: Look;
  readonly onLook: (look: Look) => void;
  /** What the dialogs that change sessions work with. */
  readonly changing: Changing;
  /** Opens a dialog over the page. */
  readonly open: (dialog: Dialog) => void;
  /** What the last change did, while the page stays where it was made. */
  readonly notice: ReactNode;
  /** Opens a finished session to set its hours. */
  readonly onSession: (session: Session) => void;
  /** Takes a revision back and says so over the sessions. */
  readonly undo: (revision: string, body: string) => void;
  readonly onGame: (appId: number) => void;
  readonly onScreen: (screen: StatsScreen) => void;
  /** Shows the period given in place of whatever is over it. */
  readonly onPeriod: (span: PeriodSpan) => void;
  /** Given while a device or a set of games narrows the page. */
  readonly onClear?: () => void;
}

/** The arrows that step through a calendar unit, off where the history or time ends. */
function periodActions({ shown, writing }: Page, report: PeriodReport): ShHeaderAction[] {
  const { span } = shown;
  if (!("unit" in span)) return [];
  const { t, today } = writing;
  const { firstDay, lastDay } = report.period;
  const step = (day: number) => () => shown.show({ unit: span.unit, day });
  return [
    {
      id: "before",
      icon: <ShIcon name="chevron" className="sh-flip" />,
      label: t("stats.step.before"),
      onActivate: step(firstDay - 1),
      disabled: report.coverage.status === "unknown",
    },
    {
      id: "after",
      icon: <ShIcon name="chevron" />,
      label: t("stats.step.after"),
      onActivate: step(lastDay + 1),
      disabled: lastDay >= today,
    },
  ];
}

function usePictures(art: PageArt | undefined, appIds: readonly number[]) {
  const known = useGamesArt(art, appIds);
  return (appId: number) => <GamePicture appId={appId} art={known[appId]} memory={art} />;
}

function Range({ props, reader, shown, writing }: Page) {
  const { retentionDays, historyDays } = props.engine.state.get();
  const { firstDay, lastDay } = periodOf(shown.span, reader.calendar);
  return (
    <RangePicker
      range={{ from: firstDay, to: lastDay }}
      first={writing.today - historyDays + 1}
      retentionDays={retentionDays}
      writing={writing}
      onChange={shown.show}
    />
  );
}

/** A period's chart, games and details, or a day's sessions with them. */
function PeriodBody({ page }: { page: Page }) {
  const { props, reader, scope, shown, writing, named, look, onLook } = page;
  const { report } = reader.period(shown.span, scope);
  const day = tabOf(shown.span) === "day" ? reader.day(report.period.firstDay, scope) : null;
  const picture = usePictures(props.art, [
    ...new Set([
      ...report.games.map(({ appId }) => appId),
      ...(day?.sessions.map(({ session }) => session.appId) ?? []),
    ]),
  ]);
  const parts = { picture, named, writing };
  if (!report.totals) return null;
  return (
    <>
      {day ? (
        <DaySessions
          key={day.day}
          {...parts}
          play={day}
          calendar={reader.calendar}
          account={props.engine.state.get().account}
          own={reader.history}
          devices={page.devices}
          notice={page.notice}
          onSession={page.onSession}
          options={sessionOptions(page)}
          onAdd={addSession(page, { day: day.day })}
          noteOf={noteOfSession(page)}
          onGame={page.onGame}
          onRetention={props.openRetention}
        />
      ) : null}
      <ShBlockGrid>
        {day ? null : (
          <ShBlock span="half">
            <Chart
              reader={reader}
              span={shown.span}
              scope={scope}
              writing={writing}
              kind={look.chart}
              onKind={(chart) => onLook({ ...look, chart })}
              onOpen={shown.open}
            />
          </ShBlock>
        )}
        <ShBlock span="half">
          <Games
            {...parts}
            view={look.games}
            onView={(games) => onLook({ ...look, games })}
            report={report}
            onOpen={page.onGame}
            stateOf={(appId) => stateOf(reader.history.notes, appId, notesOf(page))}
            onClear={page.onClear}
          />
        </ShBlock>
        <ShBlock span="half">
          <More
            report={report}
            sessions={reader.sessions(shown.span, scope)}
            devices={page.devices}
            named={named}
            writing={writing}
          />
        </ShBlock>
      </ShBlockGrid>
    </>
  );
}

function PeriodPage({ page }: { page: Page }) {
  const { props, reader, scope, shown, writing, named } = page;
  const { t, tag } = writing;
  const tab = tabOf(shown.span);
  const reading = reader.period(shown.span, scope);
  const { report } = reading;
  const partial = report.coverage.status === "partial";
  const notice = (
    <CoverageNotice
      tab={tab}
      report={report}
      reader={reader}
      writing={writing}
      filtered={scope.account !== undefined || scope.device !== undefined}
      onShow={shown.goTo}
    />
  );
  const tabs: ShPillTab<StatsTab>[] = TABS.map(([id, label]) => ({ id, label: t(label) }));
  const select = (id: StatsTab) => {
    const chosen = TABS.find(([own]) => own === id);
    if (chosen) shown.show(chosen[2]);
  };
  return (
    <ShPageShell
      title={props.name}
      onBack={shown.nested ? shown.back : props.goBack}
      backLabel={t("stats.back")}
      headerExtra={periodText(tab, report.period, writing)}
      actions={periodActions(page, report)}
      centered
      tabs={
        <ShPillTabs
          bumperMarks
          tabs={tabs}
          active={tab}
          onChange={select}
          ariaLabel={t("stats.periods")}
        />
      }
    >
      <Now current={props.engine.current()} named={named} t={t} />
      {page.filters()}
      {tab === "range" ? <Range {...page} /> : null}
      {partial ? notice : null}
      <Totals tab={tab} reading={reading} writing={writing} />
      {partial ? null : notice}
      <PeriodBody page={page} />
      <ShFocusable className="sh-focusable" focusable>
        <ShSection note={t("stats.asof", { time: timeText(reader.calendar.now, tag) })} />
      </ShFocusable>
    </ShPageShell>
  );
}

/** Whose states and notes the page shows. */
const notesOf = ({ scope, props }: Page) =>
  notesAccount(scope.account, props.engine.state.get().account);

/** The choice of a game's state; a state the history does not take is told over the sessions. */
function StateOfGame(props: { page: Page; game: number }) {
  const { page, game } = props;
  const { t } = page.writing;
  const whose = notesOf(page);
  const give = async (state: GameState | null) => {
    const given = page.props.engine.setGameState(game, state, whose ?? null);
    const answer = await given.catch(() => "unsaved" as const);
    if (answer === true) return;
    const body = t(answer ? "stats.state.unsaved-body" : "stats.state.refused-body");
    page.changing.onChanged({ title: t("stats.state.refused"), body, failed: true });
  };
  return (
    <StateChoice
      state={stateOf(page.reader.history.notes, game, whose)}
      onChange={(state) => void give(state)}
      t={t}
    />
  );
}

/** A game's note, of whom the page shows the notes of, and the dialog that writes it. */
function NoteOfGame(props: { page: Page; game: number; name: string }) {
  const { page, game, name } = props;
  const { t, tag } = page.writing;
  const whose = notesOf(page);
  const note = gameNote(page.reader.history.notes, game, whose);
  const write = (text: string) =>
    page.props.engine.setNote({ appId: game, account: whose ?? null }, text);
  const open = () =>
    page.open((close) => (
      <NoteDialog name={name} text={note?.text ?? ""} onSave={write} close={close} t={t} />
    ));
  return <NoteRow note={note} onOpen={open} tag={tag} t={t} />;
}

/** What is written on each session. */
const noteOfSession =
  ({ reader }: Page) =>
  ({ id }: Session) =>
    sessionNote(reader.history.notes, id);

/** Opens the dialog that writes a session's note. */
function openSessionNote(page: Page, session: Session) {
  const { writing, props } = page;
  page.open((close) => (
    <NoteDialog
      name={page.named(session)}
      session={sessionLine(session, writing)}
      text={noteOfSession(page)(session) ?? ""}
      onSave={(text) => props.engine.setNote({ session: session.id }, text)}
      close={close}
      t={writing.t}
    />
  ));
}

function GamePage(props: { page: Page; game: number; onBack: () => void }) {
  const { page, game } = props;
  const { reader, scope, shown, writing } = page;
  const { t, tag } = writing;
  const detail = reader.game(game, shown.span, scope);
  const changes = useMemo(() => changesIn(reader.history, game).length, [reader, game]);
  const { period } = reader.period(shown.span, scope).report;
  const name = page.named({ appId: game, name: detail.name });
  return (
    <ShPageShell
      title={name}
      onBack={props.onBack}
      backLabel={t("stats.back")}
      headerExtra={periodText(tabOf(shown.span), period, writing)}
      centered
    >
      <GameDetailView
        accounts={page.filters(<StateOfGame page={page} game={game} />)}
        note={<NoteOfGame page={page} game={game} name={name} />}
        sessionNote={noteOfSession(page)}
        detail={detail}
        account={page.props.engine.state.get().account}
        clientPlaytime={page.props.clientPlaytime}
        time={reader.gameTime(game, scope)}
        tag={tag}
        t={t}
        notice={page.notice}
        options={sessionOptions(page)}
        onCorrect={page.onSession}
        changes={
          changes > 0 ? { count: changes, onOpen: () => page.onScreen("changes") } : undefined
        }
        onAdd={addSession(page, { game: { appId: game, name: detail.name } })}
        idleChoice={idleChoiceOf(page, game)}
      />
    </ShPageShell>
  );
}

function idleChoiceOf(page: Page, game: number) {
  const settings = page.props.settings;
  if (!settings) return undefined;
  return <IdleLeftOutRow settings={settings} appId={game} t={page.writing.t} />;
}

interface ScreenProps {
  readonly page: Page;
  readonly screen: StatsScreen;
  readonly game: number | null;
  readonly onBack: () => void;
}

function ScreenPage(props: ScreenProps) {
  const { page } = props;
  if (props.screen === "changes") return <ChangesOf {...props} />;
  if (props.screen === "import") return <ImportOver page={page} onBack={props.onBack} />;
  if (props.screen === "data") return <DataOver page={page} onBack={props.onBack} />;
  return (
    <ShortSessionsPage
      changing={page.changing}
      art={page.props.art}
      notice={page.notice}
      onBack={props.onBack}
    />
  );
}

/** The import of a history; its way to the year leaves for the period under it. */
function ImportOver({ page, onBack }: Pick<ScreenProps, "page" | "onBack">) {
  const { props } = page;
  return (
    <ImportPage
      engine={props.engine}
      changing={page.changing}
      files={props.files}
      playFiles={props.playFiles}
      art={props.art}
      names={props.names}
      onBack={onBack}
      onYear={() => page.onPeriod({ unit: "year" })}
    />
  );
}

/** The history's data, with where it is saved and its size; its other screens open over it. */
function DataOver({ page, onBack }: Pick<ScreenProps, "page" | "onBack">) {
  const { files, playFiles, name, engine } = page.props;
  const { t, tag } = page.writing;
  const state = useStore(engine.state);
  const size = state.historyBytes > 0 ? sizeText(state.historyBytes, tag) : "";
  return (
    <ShPageShell
      title={t("panel.data.title")}
      onBack={onBack}
      backLabel={t("stats.back")}
      headerExtra={joined([storageText(state, t), size], t)}
      centered
    >
      <HistoryData
        engine={engine}
        name={name}
        files={files}
        openImport={playFiles && (() => page.onScreen("import"))}
        openChanges={() => page.onScreen("changes")}
        openShortSessions={() => page.onScreen("short-sessions")}
        locale={tag}
        t={t}
      />
    </ShPageShell>
  );
}

/** The changes of the game under it, or of every game over the period. */
function ChangesOf(props: ScreenProps) {
  const { page, game } = props;
  const { reader, scope, shown } = page;
  const changes = useMemo(() => changesIn(reader.history, game ?? undefined), [reader, game]);
  const name = game === null ? undefined : reader.game(game, shown.span, scope).name;
  return (
    <ChangesPage
      changes={changes}
      game={game === null ? undefined : { appId: game, name }}
      writing={page.writing}
      calendar={reader.calendar}
      named={page.named}
      art={page.props.art}
      notice={page.notice}
      onUndo={page.undo}
      onBack={props.onBack}
    />
  );
}

/** What the dialogs over the page's sessions open with. */
const dialogsOf = (page: Page): SessionDialogs => ({
  changing: page.changing,
  open: page.open,
  accounts: page.props.engine,
});

/** Opens the dialog that adds a session of the account signed in. */
const addSession = (page: Page, of: Omit<AddSessionOf, "account">) => () =>
  openAddSession(dialogsOf(page), { ...of, account: page.props.engine.state.get().account });

/** A closed session's menu: its hours, its note, its shape, what takes its last change back and
 *  its deletion. */
function sessionOptions(page: Page): SessionOptions {
  const { t } = page.writing;
  const dialogs = dialogsOf(page);
  return (session) => {
    const last = session.revised?.at(-1);
    return [
      {
        id: "edit",
        label: t("stats.session.edit"),
        onSelect: () => page.onSession(session),
        group: "session",
      },
      {
        id: "note",
        label: t("stats.note.label"),
        onSelect: () => openSessionNote(page, session),
        group: "session",
      },
      ...shapeOptions(dialogs, session),
      {
        id: "undo",
        label: t("stats.session.undo"),
        disabled: last === undefined,
        onSelect: () => last && page.undo(last, sessionLine(session, page.writing)),
        group: "last",
      },
      deleteOption(dialogs, session),
    ];
  };
}

/** A dialog drawn in place, a screen or a game over the period, with what back does in it. */
function levelOver(page: Page, held: Held, { game, screen, leaveGame, leaveScreen }: Over) {
  if (held.dialog)
    return { back: held.close, view: <div className="ql-dialog-level">{held.dialog}</div> };
  if (screen) {
    const view = <ScreenPage page={page} screen={screen} game={game} onBack={leaveScreen} />;
    return { back: leaveScreen, view };
  }
  if (game === null) return null;
  return { back: leaveGame, view: <GamePage page={page} game={game} onBack={leaveGame} /> };
}

/** The game and the screen over the period, and what leaves each. */
interface Over {
  readonly game: number | null;
  readonly screen: StatsScreen | null;
  readonly leaveGame: () => void;
  readonly leaveScreen: () => void;
}

interface Held {
  readonly dialog: ReactNode;
  readonly close: () => void;
}

function useScope(props: StatsPageProps, filter: PageFilter): StatsScope {
  const { account } = useStore(props.engine.state);
  const group = props.groups?.find(({ id }) => id === filter.group);
  return {
    account: accountIn(useShownScope(props.engine), account),
    device: filter.device,
    group: group?.id,
    games: group?.games,
  };
}

/** Where the notice of a change takes the focus. */
const NOTICE = `.ql-change ${STOP}`;

/** The last change's notice, kept while the page shows what it showed when the change was made. */
function useNotice(engine: StatsEngine, focus: LevelFocus, about: NoticeTexts, where: string) {
  const [made, setMade] = useState<Changed | null>(null);
  // Another period or another game is another page.
  useEffect(() => setMade(null), [where]);
  const tell = (change: Changed) => {
    focus.goTo(NOTICE);
    setMade(change);
  };
  const undo = async (revision: string, body?: string) => {
    const outcome = await revised(engine, { kind: "undo", revision });
    if (outcome.ok) return tell({ title: about.t("stats.changed.undone"), body });
    tell({ ...refusalText(outcome.reason, about), failed: true });
  };
  const notice = made ? (
    <ChangeNotice
      change={made}
      onUndo={() => void undo(made.revision ?? "", made.about ?? made.body)}
      t={about.t}
    />
  ) : null;
  return { notice, tell, undo: (revision: string, body: string) => void undo(revision, body) };
}

interface NoticeTexts extends Pick<Changing, "writing" | "retentionDays" | "named"> {
  readonly t: Translate;
}

/** What the page shares with the page around it. */
interface Around {
  readonly game: number | null;
  readonly screen: StatsScreen | null;
  readonly openGame: (appId: number) => void;
  readonly openScreen: (screen: StatsScreen) => void;
  readonly toPeriod: () => void;
  readonly open: (dialog: Dialog) => void;
}

/** The filters' state and the row that draws them. */
function useFilters(props: StatsPageProps, reader: StatsReader, focus: LevelFocus, t: Translate) {
  const [filter, setFilter] = useState<PageFilter>({});
  const devices = useMemo(() => deviceNames(reader.history, t), [reader, t]);
  const clear = () => {
    focus.land();
    setFilter({});
  };
  const filters = (lead?: ReactNode) => (
    <Filters
      engine={props.engine}
      devices={devices}
      groups={props.groups ?? NO_GROUPS}
      filter={filter}
      onChange={setFilter}
      t={t}
      lead={lead}
    />
  );
  return { filter, devices, filters, onClear: filter.device || filter.group ? clear : undefined };
}

/** The page's state, and what its parts share of it. */
function usePage(props: StatsPageProps, focus: LevelFocus, around: Around): Page {
  const { engine } = props;
  const reader = useStatsReader(engine);
  const t = useTranslator(props.i18n);
  const { tag } = useStore(props.i18n.state);
  const [look, setLook] = useState<Look>({ chart: "days", games: { name: "", order: "time" } });
  // One game's detail counts that game whatever the set, so no set is offered over it.
  const sets = around.game === null ? props.groups : NO_GROUPS;
  const { filter, ...filtered } = useFilters({ ...props, groups: sets }, reader, focus, t);
  const shown = useShownSpan(focus);
  const writing = { t, tag, today: engine.today() };
  const names = useNames(props.names);
  useNamesRetry(names, engine);
  const named: Named = (played) => gameName(played, t, names);
  const { retentionDays } = engine.state.get();
  const where = JSON.stringify([shown.span, around.game, around.screen]);
  const told = useNotice(engine, focus, { t, writing, retentionDays, named }, where);
  const changing: Changing = {
    engine,
    history: reader.history,
    calendar: reader.calendar,
    writing,
    retentionDays,
    named,
    onChanged: told.tell,
  };
  return {
    props,
    reader,
    scope: useScope(props, filter),
    shown,
    ...filtered,
    writing,
    named,
    look,
    onLook: setLook,
    changing,
    open: around.open,
    notice: told.notice,
    undo: told.undo,
    onSession: (session) =>
      around.open((close) => <EditSession {...changing} session={session} close={close} />),
    onGame: around.openGame,
    onScreen: around.openScreen,
    onPeriod(span) {
      around.toPeriod();
      shown.goTo(span);
    },
  };
}

/** The period, or what is over it: a game, a screen, or a dialog where the client has no place
 *  for one. */
function Levels({ props, styles }: { props: StatsPageProps; styles: RefObject<Element | null> }) {
  const focus = useLevelFocus(styles, props.ui);
  const dialogs = useShDialogs({ onCover: focus.cover, onUncover: focus.leave });
  const { game, openGame, dropGame, leaveGame } = useShownGame(props.game, props.goBack, focus);
  const { screen, openScreen, dropScreen, leaveScreen } = useShownScreen(
    props.screen,
    props.goBack,
    focus,
  );
  const page = usePage(props, focus, {
    game,
    screen,
    openGame,
    openScreen,
    toPeriod() {
      dropGame();
      dropScreen();
    },
    open: dialogs.open,
  });
  const held = { dialog: dialogs.held, close: dialogs.close };
  const over = levelOver(page, held, { game, screen, leaveGame, leaveScreen });
  const back = over?.back ?? (page.shown.nested ? page.shown.back : undefined);
  return (
    <Level nested={back !== undefined} onBack={back ?? props.goBack}>
      {over?.view ?? <PeriodPage page={page} />}
    </Level>
  );
}

/**
 * The statistics page: a period's totals, chart and games beside the period before it, a day's
 * sessions, each game's detail, the dialogs that change a session, the changes made, the short
 * sessions to delete together and the history's data.
 */
export function StatsPage(props: StatsPageProps) {
  const styles = useRef<HTMLStyleElement>(null);
  return (
    <ShProvider
      pluginId={props.pluginId ?? QUICKLAYER_ID}
      ui={props.ui}
      surface="page"
      css={props.css}
    >
      <style ref={styles}>{STATS_CSS}</style>
      <Levels props={props} styles={styles} />
    </ShProvider>
  );
}
