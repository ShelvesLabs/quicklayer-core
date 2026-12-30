// The sessions too short to be play, found by how long they are, when they were and of which game.
// The marked ones are deleted together, and one undo brings them all back.
import {
  openShModal,
  ShButton,
  ShDropdownRow,
  ShEmptyState,
  ShPageShell,
  ShSection,
  ShSliderRow,
  ShTickRow,
  useSh,
} from "@shelveslabs/ui";
import { type ReactNode, useMemo, useState } from "react";
import {
  type Calendar,
  DAY,
  localDay,
  MINUTE,
  periodOf,
  type Session,
  shortSessions,
} from "../index";
import { type PageArt, useGamePictures } from "./game-art";
import type { Dialog } from "./dialogs";
import { Question } from "./question";
import { type Changing, refusalText, revised } from "./session-change";
import {
  joined,
  momentText,
  periodName,
  periodText,
  timePlayedText,
  type Writing,
} from "./stats-text";

const MOST_MINUTES = 30;
const START_MINUTES = 10;
/** The choice of every month kept, and of every game. */
const EVERY = 0;

/** What the sessions are found by: the month by its first day. */
interface Query {
  readonly minutes: number;
  readonly month: number;
  readonly game: number;
}

/** The first day of the month a day is in. */
function monthOf(day: number): number {
  const date = new Date(day * DAY);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / DAY;
}

const monthPeriod = (month: number, calendar: Calendar) =>
  periodOf({ unit: "month", day: month }, calendar);

/** The least time that reads as the minutes: half a minute under them, and a whole one for one,
 *  as all below it reads "under a minute". */
const leastFor = (minutes: number) => Math.max(minutes * MINUTE - MINUTE / 2, MINUTE);

/** The sessions the page would show as shorter than the minutes asked, the newest first. */
function shortIn(sessions: readonly Session[], calendar: Calendar, query: Query): Session[] {
  const { from, to } = query.month === EVERY ? {} : monthPeriod(query.month, calendar);
  const found = shortSessions(
    { sessions: [...sessions] },
    {
      maxMs: leastFor(query.minutes) - 1,
      now: calendar.now,
      from,
      to,
      games: query.game === EVERY ? undefined : new Set([query.game]),
    },
  );
  return [...found.sessions].reverse();
}

/** This month and every month with a session kept whole, the newest first, then all of them. */
function monthChoices(sessions: readonly Session[], calendar: Calendar, writing: Writing) {
  const played = sessions.map((s) => monthOf(localDay(s.start, calendar)));
  const months = [...new Set([monthOf(writing.today), ...played])].sort((a, b) => b - a);
  return [
    ...months.map((month) => ({
      value: month,
      label: periodText("month", monthPeriod(month, calendar), writing),
    })),
    { value: EVERY, label: writing.t("stats.short.all-time") },
  ];
}

/** Every game, then each game with a session kept whole, by name. */
function gameChoices({ history, named, writing }: Changing) {
  const names = new Map(history.sessions.map((s) => [s.appId, named(s)]));
  const games = [...names].map(([value, label]) => ({ value, label }));
  return [
    { value: EVERY, label: writing.t("stats.filter.all-games") },
    ...games.sort((a, b) => a.label.localeCompare(b.label, writing.tag)),
  ];
}

/** What the sessions were found by, for the notice of their deletion. */
function foundByText(query: Query, { calendar, writing }: Changing): string {
  const { t } = writing;
  const duration = timePlayedText(query.minutes * MINUTE, t);
  if (query.month === EVERY) return t("stats.short.deleted-all", { duration });
  const period = periodName("month", monthPeriod(query.month, calendar), writing);
  return t("stats.short.deleted-body", { duration, period });
}

/** The query, the sessions it finds and the ones of them still marked. */
function useShort(changing: Changing) {
  const { history, calendar, writing } = changing;
  const [query, setQuery] = useState<Query>({
    minutes: START_MINUTES,
    month: monthOf(writing.today),
    game: EVERY,
  });
  const [spared, setSpared] = useState<ReadonlySet<string>>(new Set());
  const found = useMemo(
    () => shortIn(history.sessions, calendar, query),
    [history, calendar, query],
  );
  const mark = (id: string, on: boolean) =>
    setSpared(new Set(on ? [...spared].filter((other) => other !== id) : [...spared, id]));
  return {
    query,
    set: (next: Partial<Query>) => setQuery({ ...query, ...next }),
    found,
    marked: found.filter(({ id }) => !spared.has(id)),
    mark,
  };
}

/** Deletes the marked sessions as one change after a question, and after a second one when no
 *  restore point could be saved: on the client's modal stack where it has one, in the page
 *  otherwise. */
function useRemoval(changing: Changing, marked: readonly Session[], foundBy: string) {
  const { t } = changing.writing;
  const place = useSh();
  const [held, setHeld] = useState<Dialog | null>(null);
  const count = marked.length;
  const remove = async (withoutRestorePoint: boolean) => {
    const change = { kind: "exclude", sessions: marked.map(({ id }) => id) } as const;
    const outcome = await revised(changing.engine, change, { withoutRestorePoint });
    if (!outcome.ok && outcome.reason === "no-restore-point") return ask(anyway);
    if (!outcome.ok)
      return changing.onChanged({ ...refusalText(outcome.reason, changing), failed: true });
    const title = t("stats.short.deleted", { count });
    changing.onChanged({ title, body: foundBy, revision: outcome.revision });
  };
  const keep = t(count === 1 ? "stats.delete.keep" : "stats.short.keep");
  const first: Dialog = (close) => (
    <Question
      title={t("stats.short.ask", { count })}
      description={t("stats.short.note", { count })}
      label={t("stats.delete.action")}
      keep={keep}
      onDelete={() => void remove(false)}
      close={close}
    />
  );
  const anyway: Dialog = (close) => (
    <Question
      title={t("stats.refusal.no-restore-point")}
      description={t("stats.short.unsaved")}
      label={t("stats.short.anyway")}
      keep={keep}
      onDelete={() => void remove(true)}
      close={close}
    />
  );
  const ask = (dialog: Dialog) => {
    if (!openShModal(place, dialog)) setHeld(() => dialog);
  };
  return { ask: () => ask(first), question: held?.(() => setHeld(null)) ?? null };
}

interface FoundProps {
  readonly short: ReturnType<typeof useShort>;
  readonly changing: Changing;
  readonly picture: (appId: number) => ReactNode;
}

/** The sessions found, each marked until the user takes its mark off. */
function Found({ short, changing, picture }: FoundProps) {
  const { writing, named } = changing;
  const { t, tag } = writing;
  const time = short.marked.reduce((sum, s) => sum + s.activeMs, 0);
  const count = t("stats.short.marked", { marked: short.marked.length, count: short.found.length });
  return (
    <ShSection
      variant="page"
      title={t("stats.short.found")}
      headerControl={<span className="ql-dim">{joined([count, timePlayedText(time, t)], t)}</span>}
    >
      {short.found.length === 0 ? <ShEmptyState title={t("stats.short.none")} /> : null}
      {short.found.map((s) => (
        <ShTickRow
          key={s.id}
          icon={picture(s.appId)}
          label={joined([named(s), timePlayedText(s.activeMs, t)], t)}
          description={momentText(s.start, tag)}
          checked={short.marked.includes(s)}
          onChange={(on) => short.mark(s.id, on)}
        />
      ))}
    </ShSection>
  );
}

/** What the page of short sessions draws from. */
export interface ShortSessionsPageProps {
  /** The history, and what deletes from it and tells the page so. */
  readonly changing: Changing;
  readonly art?: PageArt;
  /** What the last deletion or its undo did. */
  readonly notice: ReactNode;
  readonly onBack: () => void;
}

/** The short sessions of a month or of all the detail kept, and the button that deletes the
 *  marked ones. */
export function ShortSessionsPage(props: ShortSessionsPageProps) {
  const { changing } = props;
  const { history, calendar, writing } = changing;
  const { t } = writing;
  const short = useShort(changing);
  const { query, marked } = short;
  const removal = useRemoval(changing, marked, foundByText(query, changing));
  const picture = useGamePictures(
    props.art,
    short.found.map(({ appId }) => appId),
  );
  return (
    <ShPageShell
      title={t("stats.short.title")}
      onBack={props.onBack}
      backLabel={t("stats.back")}
      centered
    >
      {props.notice}
      <ShSection>
        <ShSliderRow
          label={t("stats.short.under")}
          value={query.minutes}
          min={1}
          max={MOST_MINUTES}
          step={1}
          onChange={(minutes) => short.set({ minutes })}
          formatValue={(minutes) => timePlayedText(minutes * MINUTE, t)}
        />
        <ShDropdownRow
          presentation="menu"
          label={t("stats.short.period")}
          menuTitle={t("stats.short.period")}
          options={monthChoices(history.sessions, calendar, writing)}
          value={query.month}
          onChange={(month) => short.set({ month })}
        />
        <ShDropdownRow
          presentation="menu"
          label={t("stats.short.games")}
          menuTitle={t("stats.short.games")}
          options={gameChoices(changing)}
          value={query.game}
          onChange={(game) => short.set({ game })}
        />
      </ShSection>
      <Found short={short} changing={changing} picture={picture} />
      {removal.question}
      <ShButton
        shape="wide"
        variant="danger"
        disabled={marked.length === 0 || removal.question !== null}
        onActivate={removal.ask}
      >
        {t("stats.short.delete", { count: marked.length })}
      </ShButton>
      <ShSection note={t("stats.short.note", { count: marked.length })} />
    </ShPageShell>
  );
}
