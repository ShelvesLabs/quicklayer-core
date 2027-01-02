// One game in the chosen period: its sessions with where each came from, its folded days, the
// client's own total kept apart, and the correction of one session's time.
import {
  ShButton,
  ShEmptyState,
  ShNavRow,
  ShSection,
  ShSliderRow,
  ShTag,
  ShValueRow,
} from "@shelveslabs/ui";
import { type ReactNode, useEffect, useState } from "react";
import {
  batteryUse,
  DAY,
  formatDuration,
  type GameDetail,
  longestTimeOf,
  MINUTE,
  type Session,
  type Translate as TranslateOf,
} from "../index";
import { deviceOf, type OwnIds } from "../stats/plays";
import { batteryTotalText, batteryUsedText } from "./battery";
import type { PresentationKey } from "./catalogs";
import { addSessionControl } from "./session-add-control";
import { withNote } from "./note";
import { type SessionOptions, SessionRow } from "./session-menu";

type Translate = TranslateOf<PresentationKey>;

/** The client's playtime for a game, in minutes, when the platform's library gives it. */
export type ClientPlaytime = (appId: number) => Promise<number | undefined>;

/** A duration to the minute: `42 min`, or hours and minutes from an hour on. */
export function exactDuration(ms: number, t: Translate): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return t("explanation.duration.minutes", { count: minutes });
  return t("stats.duration.exact", {
    hours: Math.floor(minutes / 60),
    minutes: String(minutes % 60).padStart(2, "0"),
  });
}

/** A local calendar day (`dayIndex`) as a short date in the active language. */
export function dayLabel(day: number, tag: string): string {
  return new Intl.DateTimeFormat(tag, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(day * DAY);
}

function startLabel(at: number, tag: string): string {
  return new Intl.DateTimeFormat(tag, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

/** What the session's battery says: used percent, charging, or none. */
export function batteryText(session: Session, t: Translate): string {
  const battery = session.battery;
  return battery ? batteryUsedText(battery, t) : t("stats.battery.none");
}

function accountText(account: string | undefined, current: string | null, t: Translate): string {
  if (!account) return t("stats.account.none");
  return t(account === current ? "stats.account.this" : "stats.account.other");
}

const deviceText = (device: string | undefined, own: OwnIds, t: Translate) =>
  t(deviceOf(device, own) === own.device ? "stats.device.this" : "stats.device.other");

/** Device, account, marks and battery, in that order. */
function placeFacts(session: Session, current: string | null, own: OwnIds, t: Translate) {
  return [
    deviceText(session.device, own, t),
    accountText(session.account, current, t),
    ...marksText(session, t),
    batteryText(session, t),
  ];
}

/** Source, device, account, marks and battery, in that order. */
export function sessionFacts(
  session: Session,
  current: string | null,
  own: OwnIds,
  t: Translate,
): string {
  const facts = [sourceText(session, t), ...placeFacts(session, current, own, t)];
  return facts.join(t("explanation.separator"));
}

/** A session nobody captured, which the user wrote. */
const isWritten = ({ corrected, revised }: Session) =>
  corrected?.observedMs === 0 && revised !== undefined;

function sourceText(session: Session, t: Translate): string {
  if (session.origin && !session.corrected) return t("stats.source.imported");
  if (!session.corrected) return t("stats.source.observed");
  if (isWritten(session)) return t("stats.session.added");
  return t("stats.source.corrected", { duration: exactDuration(session.corrected.observedMs, t) });
}

/** When a session started, with a tag on one the user wrote. */
function startedLabel(session: Session, tag: string, t: Translate): ReactNode {
  const when = startLabel(session.start, tag);
  if (!isWritten(session)) return when;
  return (
    <span className="ql-name">
      {when}
      <ShTag label={t("stats.session.added")} tone="info" />
    </span>
  );
}

/** The facts under a session whose label is `startedLabel`: the tag says the source once. */
function taggedFacts(session: Session, current: string | null, own: OwnIds, t: Translate) {
  if (!isWritten(session)) return sessionFacts(session, current, own, t);
  return placeFacts(session, current, own, t).join(t("explanation.separator"));
}

/** The parts of a session not seen cleanly: its start, its end, a sleep. */
function marksText(session: Session, t: Translate): string[] {
  const { flags } = session;
  return [
    ...(flags.startUncertain ? [t("stats.mark.start")] : []),
    ...(flags.endUncertain ? [t("stats.mark.end")] : []),
    ...(flags.suspendUncertain ? [t("stats.mark.sleep")] : []),
  ];
}

/** Whether some of the session's time is not sure; a time set by hand is. */
export function isDoubtful({ corrected, uncertainMs, flags }: Session): boolean {
  if (corrected) return false;
  const marked = flags.startUncertain || flags.endUncertain || flags.suspendUncertain;
  return uncertainMs > 0 || marked === true;
}

// What the game's sessions on this device's battery used in the period, when any did.
function GameBattery(props: { sessions: readonly Session[]; t: Translate }) {
  const battery = batteryUse(props.sessions);
  if (!battery) return null;
  return (
    <ShValueRow
      label={props.t("stats.totals.battery")}
      value={batteryTotalText(battery.percent, exactDuration(battery.playedMs, props.t), props.t)}
    />
  );
}

/** The client's own total for the game, in minutes, once read; undefined without one. */
export function useClientMinutes(appId: number, read?: ClientPlaytime): number | undefined {
  const [minutes, setMinutes] = useState<number | undefined>();
  useEffect(() => {
    let live = true;
    setMinutes(undefined);
    read?.(appId).then(
      (value) => live && setMinutes(value),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [appId, read]);
  return minutes !== undefined && minutes > 0 ? minutes : undefined;
}

/**
 * All the time of a game, whatever the period.
 * @since 0.3.0
 */
export interface GameTime {
  /** The sum of its sessions, in ms. */
  readonly keptMs: number;
  /** When the history's first one was, in ms since the epoch; none without a session. */
  readonly since?: number;
  /** The totals an import brought with no date, in ms; negative when they took time back. */
  readonly earlierMs?: number;
}

const signedDuration = (ms: number, t: Translate) =>
  `${ms < 0 ? "−" : ""}${exactDuration(Math.abs(ms), t)}`;

function KeptTime({ time, tag, t }: { time: GameTime; tag: string; t: Translate }) {
  const since = (at: number) => new Intl.DateTimeFormat(tag, { dateStyle: "long" }).format(at);
  return (
    <ShValueRow
      focusable
      label={t("stats.detail.sum")}
      description={
        time.since === undefined ? undefined : t("stats.detail.since", { date: since(time.since) })
      }
      value={exactDuration(time.keptMs, t)}
    />
  );
}

// Three totals that never add up to one: what the sessions say, what came with no date and what the
// client counted.
function AllTime(props: {
  appId: number;
  time?: GameTime | null;
  read?: ClientPlaytime;
  tag: string;
  t: Translate;
}) {
  const { time, t } = props;
  const minutes = useClientMinutes(props.appId, props.read);
  if (!time && minutes === undefined) return null;
  return (
    <ShSection variant="page" title={t("stats.detail.all-time")}>
      {time ? <KeptTime time={time} tag={props.tag} t={t} /> : null}
      {time?.earlierMs ? (
        <ShValueRow
          focusable
          label={t("stats.detail.earlier")}
          description={t("stats.detail.earlier-note")}
          value={signedDuration(time.earlierMs, t)}
        />
      ) : null}
      {minutes === undefined ? null : (
        <ShValueRow
          focusable
          label={t("stats.detail.library")}
          description={t("stats.detail.library-note")}
          value={formatDuration(minutes * MINUTE, t)}
        />
      )}
    </ShSection>
  );
}

/** What the game detail view draws from. */
export interface GameDetailViewProps {
  /** Drawn first: whose play the detail shows. */
  readonly accounts?: ReactNode;
  /**
   * Drawn under the choices: the game's note.
   * @since 0.3.0
   */
  readonly note?: ReactNode;
  /**
   * What is written on a session, shown in its row.
   * @since 0.3.0
   */
  readonly sessionNote?: (session: Session) => string | undefined;
  /** The game's sessions and days. */
  readonly detail: GameDetail;
  /** The signed-in account's id, to tell this account's sessions from others. */
  readonly account: string | null;
  /** The client's own total for the game, shown apart. */
  readonly clientPlaytime?: ClientPlaytime;
  /**
   * All the time the history has of the game, shown apart too.
   * @since 0.3.0
   */
  readonly time?: GameTime | null;
  /** The language dates are written in. */
  readonly tag: string;
  /** Translates the views' keys. */
  readonly t: Translate;
  /** Called with the session the user chose to correct. */
  readonly onCorrect: (session: Session) => void;
  /**
   * Drawn over the sessions: what the last change to them did.
   * @since 0.3.0
   */
  readonly notice?: ReactNode;
  /**
   * What else can be done to a closed session, behind Y and a button at its row's end.
   * @since 0.3.0
   */
  readonly options?: SessionOptions;
  /**
   * Opens the changes the user made to the game's sessions, with how many they are; no section
   * without it.
   * @since 0.3.0
   */
  readonly changes?: { readonly count: number; readonly onOpen: () => void };
  /**
   * Adds a session of the game by hand, from a button at the head of its sessions.
   * @since 0.3.0
   */
  readonly onAdd?: () => void;
  /**
   * Drawn under the totals: the choice to count only the game's time with input.
   * @since 0.3.0
   */
  readonly idleChoice?: ReactNode;
}

function MadeChanges({ changes, t }: Pick<GameDetailViewProps, "changes" | "t">) {
  if (!changes) return null;
  return (
    <ShSection variant="page" title={t("stats.changes.section")}>
      <ShNavRow
        label={t("stats.changes.title")}
        description={t("stats.changes.open")}
        meta={String(changes.count)}
        onActivate={changes.onOpen}
      />
    </ShSection>
  );
}

/** One game's totals, sessions and folded days. */
export function GameDetailView(props: GameDetailViewProps) {
  const { detail, t, tag } = props;
  const game = detail.game;
  return (
    <>
      {props.accounts}
      {props.note}
      <ShSection>
        <ShValueRow label={t("stats.totals.time")} value={exactDuration(game?.activeMs ?? 0, t)} />
        <ShValueRow label={t("stats.totals.sessions")} value={String(game?.sessions ?? 0)} />
        <GameBattery sessions={detail.sessions} t={t} />
        {props.idleChoice}
      </ShSection>
      <ShSection
        variant="page"
        title={t("stats.detail.sessions")}
        headerControl={addSessionControl(props.onAdd, t)}
      >
        {props.notice}
        {detail.sessions.length === 0 ? (
          <ShEmptyState title={t("stats.detail.empty")} />
        ) : (
          detail.sessions.map((session) =>
            session.endReason === "open" ? (
              <ShValueRow
                key={session.id}
                label={startLabel(session.start, tag)}
                description={sessionFacts(session, props.account, detail, t)}
                value={t("explanation.current.exact", {
                  duration: exactDuration(session.activeMs, t),
                })}
              />
            ) : (
              <SessionRow
                key={session.id}
                label={startedLabel(session, tag, t)}
                description={withNote(
                  taggedFacts(session, props.account, detail, t),
                  props.sessionNote?.(session),
                )}
                meta={exactDuration(session.activeMs, t)}
                onActivate={() => props.onCorrect(session)}
                actions={props.options?.(session)}
                menuTitle={startLabel(session.start, tag)}
                t={t}
              />
            ),
          )
        )}
      </ShSection>
      {detail.daily.length > 0 ? (
        <ShSection variant="page" title={t("stats.detail.daily")}>
          {detail.daily.map((day) => (
            <ShValueRow
              key={`${day.day}/${day.account ?? ""}/${day.device}`}
              label={dayLabel(day.day, tag)}
              description={[
                t("stats.detail.daily-row", { count: day.sessions }),
                deviceText(day.device, detail, t),
              ].join(t("explanation.separator"))}
              value={exactDuration(day.activeMs, t)}
            />
          ))}
        </ShSection>
      ) : null}
      <AllTime appId={detail.appId} time={props.time} read={props.clientPlaytime} tag={tag} t={t} />
      <MadeChanges changes={props.changes} t={t} />
    </>
  );
}

/** What the correction view draws from. */
export interface CorrectViewProps {
  /** The session being corrected. */
  readonly session: Session;
  /** The language dates are written in. */
  readonly tag: string;
  /** Translates the views' keys. */
  readonly t: Translate;
  /** Called with the active time chosen, in ms. */
  readonly onSave: (activeMs: number) => void;
  /** Called when the user leaves without saving. */
  readonly onCancel: () => void;
}

/** A slider to set a closed session's active time, from one minute up to the session's length. */
export function CorrectView(props: CorrectViewProps) {
  const { session, t } = props;
  const most = Math.max(1, Math.floor(longestTimeOf(session) / MINUTE));
  const [minutes, setMinutes] = useState(() =>
    Math.min(most, Math.max(1, Math.round(session.activeMs / MINUTE))),
  );
  return (
    <ShSection title={t("stats.correct.title")} note={startLabel(session.start, props.tag)}>
      <ShSliderRow
        label={t("stats.correct.minutes")}
        value={minutes}
        min={1}
        max={most}
        step={1}
        onChange={setMinutes}
        formatValue={(value) => exactDuration(value * MINUTE, t)}
        minLabel={exactDuration(MINUTE, t)}
        maxLabel={exactDuration(most * MINUTE, t)}
      />
      <ShButton variant="primary" onActivate={() => props.onSave(minutes * MINUTE)}>
        {t("stats.correct.save")}
      </ShButton>
      <ShButton onActivate={props.onCancel}>{t("stats.correct.cancel")}</ShButton>
    </ShSection>
  );
}
