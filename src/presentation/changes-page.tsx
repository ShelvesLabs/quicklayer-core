// Every change the user made to sessions, the newest first, each with the button that takes it
// back.
import {
  ShButton,
  ShEmptyState,
  ShFocusable,
  ShPageShell,
  ShRow,
  ShSection,
  ShTag,
} from "@shelveslabs/ui";
import type { ReactNode } from "react";
import { type Calendar, localDay, type Revision } from "../index";
import type { PresentationKey } from "./catalogs";
import type { Change, Game, Listed } from "./changes";
import { type PageArt, useGamePictures } from "./game-art";
import { dayText, joined, momentText, timePlayedText, timeText, type Writing } from "./stats-text";

type Of<K extends Revision["kind"]> = Extract<Revision, { readonly kind: K }>;

/** What the texts of a change are written with; `game` is the one whose list it is. */
interface Telling {
  readonly writing: Writing;
  readonly calendar: Calendar;
  readonly named: (game: Game) => string;
  readonly game?: number;
}

const DAY_AND_MONTH = { day: "numeric", month: "short" } as const;

const yearOf = (day: number, tag: string) => dayText(day, tag, { year: "numeric" });

/** A day as a list dates it, with the year when it is not this one. */
function shortDay(day: number, { tag, today }: Writing): string {
  const year = yearOf(day, tag) === yearOf(today, tag) ? {} : { year: "numeric" as const };
  return dayText(day, tag, { ...DAY_AND_MONTH, ...year });
}

/** The days from the first start to the last; one day when they are the same. */
function daysText(sessions: readonly Listed[], { writing, calendar }: Telling): string {
  const days = sessions.map((s) => localDay(s.start, calendar));
  const [from, to] = [Math.min(...days), Math.max(...days)].map((day) => shortDay(day, writing));
  return from === to ? from : writing.t("stats.changes.days", { from, to });
}

/** When the sessions were played and for how long. */
function playText(sessions: readonly Listed[], telling: Telling): string {
  const { t, tag } = telling.writing;
  const [first] = sessions;
  const when = sessions.length === 1 ? momentText(first.start, tag) : daysText(sessions, telling);
  const played = sessions.reduce((sum, s) => sum + s.activeMs, 0);
  return joined([when, timePlayedText(played, t)], t);
}

function correctedText(revision: Of<"times">, change: Change, { writing }: Telling): string {
  const { t, tag } = writing;
  const now = timePlayedText(revision.activeMs, t);
  const before = change.before ?? revision.activeMs;
  const time =
    before === revision.activeMs
      ? now
      : t("stats.changes.became", { before: timePlayedText(before, t), now });
  return joined([momentText(revision.start ?? change.sessions[0].start, tag), time], t);
}

function splitText(revision: Of<"split">, change: Change, { writing }: Telling): string {
  const { t, tag } = writing;
  const cut = t("stats.changes.cut", { time: timeText(revision.cut, tag) });
  return joined([momentText(change.sessions[0].start, tag), cut], t);
}

/** What a change was made on: the session's start and time, and what it was before. */
function detailText(change: Change, telling: Telling): string {
  const { revision } = change;
  if (revision.kind === "times") return correctedText(revision, change, telling);
  if (revision.kind === "split") return splitText(revision, change, telling);
  return playText(change.sessions, telling);
}

function movedText(revision: Of<"move">, { from }: Change, telling: Telling): string {
  const { t } = telling.writing;
  if (revision.appId === undefined) return t("stats.changes.moved-account");
  const to = telling.named({ appId: revision.appId, name: revision.name });
  if (!from || from.appId === telling.game) return t("stats.changes.moved-to", { game: to });
  return t("stats.changes.moved-from", { game: telling.named(from) });
}

const WHAT: Record<Exclude<Change["revision"]["kind"], "move">, PresentationKey> = {
  times: "stats.changes.corrected",
  add: "stats.changes.added",
  exclude: "stats.changes.deleted",
  include: "stats.changes.included",
  split: "stats.changes.split",
  join: "stats.changes.joined",
};

/** What was done, in a word or two. */
function whatText(change: Change, telling: Telling): string {
  const { revision, sessions } = change;
  if (revision.kind === "move") return movedText(revision, change, telling);
  const count = revision.kind === "join" ? revision.sessions.length : sessions.length;
  return telling.writing.t(WHAT[revision.kind], { count });
}

/** The game a row is drawn as: where a move took the sessions, and where they came from in that
 *  game's own list. */
function gameOf({ revision, sessions, from }: Change, game: number | undefined): Game {
  if (revision.kind !== "move" || revision.appId === undefined) return sessions[0];
  return from && from.appId === game ? from : { appId: revision.appId, name: revision.name };
}

function nameText(change: Change, telling: Telling): string {
  const games = new Set(change.sessions.map((s) => s.appId)).size;
  if (games > 1) return telling.writing.t("stats.changes.games", { count: games });
  return telling.named(gameOf(change, telling.game));
}

/** When a change was made: the time today and yesterday, the day before that. */
function whenText(at: number, { writing, calendar }: Telling): string {
  const { t, tag, today } = writing;
  const day = localDay(at, calendar);
  const time = timeText(at, tag);
  if (day === today) return t("stats.changes.today", { time });
  if (day === today - 1) return t("stats.changes.yesterday", { time });
  return shortDay(day, writing);
}

interface RowProps {
  readonly change: Change;
  readonly telling: Telling;
  readonly picture: (appId: number) => ReactNode;
  readonly onUndo: (revision: string, body: string) => void;
}

function ChangeRow({ change, telling, picture, onUndo }: RowProps) {
  const { t } = telling.writing;
  const detail = detailText(change, telling);
  const undo = (
    <ShButton onActivate={() => onUndo(change.revision.id, detail)}>
      {t("stats.changed.undo")}
    </ShButton>
  );
  return (
    <ShRow
      icon={picture(gameOf(change, telling.game).appId)}
      label={
        <span className="ql-name">
          {nameText(change, telling)}
          <ShTag label={whatText(change, telling)} />
        </span>
      }
      description={joined([detail, whenText(change.revision.at, telling)], t)}
      focusable
      control={
        change.standing ? undefined : <span className="ql-dim">{t("stats.changes.undone")}</span>
      }
      after={change.standing ? undo : undefined}
    />
  );
}

/** What the page of changes draws from. */
export interface ChangesPageProps extends Omit<Telling, "game"> {
  readonly changes: readonly Change[];
  /** The game whose changes these are; every game's without it. */
  readonly game?: Game;
  readonly art?: PageArt;
  /** What the last undo did. */
  readonly notice: ReactNode;
  /** Takes a revision back; `body` says what it was made on. */
  readonly onUndo: (revision: string, body: string) => void;
  readonly onBack: () => void;
}

/** The changes of one game or of all, with "Undo" on each one that still stands. */
export function ChangesPage(props: ChangesPageProps) {
  const { changes, game, writing } = props;
  const { t } = writing;
  const telling = { writing, calendar: props.calendar, named: props.named, game: game?.appId };
  const picture = useGamePictures(
    props.art,
    changes.map((change) => gameOf(change, telling.game).appId),
  );
  return (
    <ShPageShell
      title={t("stats.changes.title")}
      onBack={props.onBack}
      backLabel={t("stats.back")}
      headerExtra={game ? props.named(game) : t("stats.filter.all-games")}
      centered
    >
      {props.notice}
      {changes.length === 0 ? (
        <ShFocusable className="sh-focusable" focusable>
          <ShEmptyState title={t("stats.changes.empty")} body={t("stats.changes.note")} />
        </ShFocusable>
      ) : (
        <ShSection note={t("stats.changes.note")}>
          {changes.map((change) => (
            <ChangeRow
              key={change.revision.id}
              change={change}
              telling={telling}
              picture={picture}
              onUndo={props.onUndo}
            />
          ))}
        </ShSection>
      )}
    </ShPageShell>
  );
}
