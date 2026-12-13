// One game in the chosen period: its sessions with where each came from, its folded days, the
// client's own total kept apart, and the correction of one session's time.
import {
  ShButton,
  ShEmptyState,
  ShNavRow,
  ShSection,
  ShSliderRow,
  ShValueRow,
} from "@shelveslabs/ui";
import { useEffect, useState } from "react";
import {
  batteryUse,
  DAY,
  formatDuration,
  type GameDetail,
  MAX_CORRECTION_MS,
  MINUTE,
  type Session,
  type Translate as TranslateOf,
} from "../index";
import { batteryPercent } from "./battery";
import type { PresentationKey } from "./catalogs";

type Translate = TranslateOf<PresentationKey>;

/** The client's playtime for a game, in minutes, when the platform's library gives it. */
export type ClientPlaytime = (appId: number) => Promise<number | undefined>;

const MAX_CORRECTION_MINUTES = MAX_CORRECTION_MS / MINUTE;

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

export function batteryText(session: Session, t: Translate): string {
  const battery = session.battery;
  if (!battery) return t("stats.battery.none");
  if (battery.state === "charge") return t("stats.battery.charging");
  return t("stats.battery.used", { percent: batteryPercent(battery.from - battery.to) });
}

function accountText(account: string | undefined, current: string | null, t: Translate): string {
  if (!account) return t("stats.account.none");
  return t(account === current ? "stats.account.this" : "stats.account.other");
}

/** Source, device, account, marks and battery, in that order. */
export function sessionFacts(
  session: Session,
  current: string | null,
  device: string,
  t: Translate,
): string {
  const facts = [
    sourceText(session, t),
    t((session.device ?? device) === device ? "stats.device.this" : "stats.device.other"),
    accountText(session.account, current, t),
    ...marksText(session, t),
    batteryText(session, t),
  ];
  return facts.join(t("explanation.separator"));
}

function sourceText(session: Session, t: Translate): string {
  if (!session.corrected) return t("stats.source.observed");
  return t("stats.source.corrected", { duration: exactDuration(session.corrected.observedMs, t) });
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

// What the game's sessions on this device's battery used in the period, when any did.
function GameBattery(props: { sessions: readonly Session[]; t: Translate }) {
  const battery = batteryUse(props.sessions);
  if (!battery) return null;
  return (
    <ShValueRow
      label={props.t("stats.totals.battery")}
      value={props.t("stats.totals.battery-used", {
        percent: batteryPercent(battery.percent),
        duration: formatDuration(battery.playedMs, props.t),
      })}
    />
  );
}

function ClientTotal(props: { appId: number; read?: ClientPlaytime; t: Translate }) {
  const { appId, read, t } = props;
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
  if (!minutes || minutes <= 0) return null;
  return (
    <ShValueRow
      label={t("stats.detail.client", { duration: formatDuration(minutes * MINUTE, t) })}
      value=""
    />
  );
}

export interface GameDetailViewProps {
  readonly detail: GameDetail;
  readonly account: string | null;
  readonly clientPlaytime?: ClientPlaytime;
  readonly tag: string;
  readonly t: Translate;
  readonly onCorrect: (session: Session) => void;
}

export function GameDetailView(props: GameDetailViewProps) {
  const { detail, t, tag } = props;
  const game = detail.game;
  return (
    <>
      <ShSection>
        <ShValueRow
          label={t("stats.totals.time")}
          value={
            game
              ? formatDuration(game.activeMs, t)
              : t("explanation.duration.minutes", { count: 0 })
          }
        />
        <ShValueRow label={t("stats.totals.sessions")} value={String(game?.sessions ?? 0)} />
        <GameBattery sessions={detail.sessions} t={t} />
        <ClientTotal appId={detail.appId} read={props.clientPlaytime} t={t} />
      </ShSection>
      <ShSection title={t("stats.detail.sessions")}>
        {detail.sessions.length === 0 ? (
          <ShEmptyState title={t("stats.detail.empty")} />
        ) : (
          detail.sessions.map((session) =>
            session.endReason === "open" ? (
              <ShValueRow
                key={session.id}
                label={startLabel(session.start, tag)}
                description={sessionFacts(session, props.account, detail.device, t)}
                value={t("explanation.current.exact", {
                  duration: exactDuration(session.activeMs, t),
                })}
              />
            ) : (
              <ShNavRow
                key={session.id}
                label={startLabel(session.start, tag)}
                description={sessionFacts(session, props.account, detail.device, t)}
                meta={exactDuration(session.activeMs, t)}
                onActivate={() => props.onCorrect(session)}
              />
            ),
          )
        )}
      </ShSection>
      {detail.daily.length > 0 ? (
        <ShSection title={t("stats.detail.daily")}>
          {detail.daily.map((day) => (
            <ShValueRow
              key={`${day.day}/${day.account ?? ""}/${day.device}`}
              label={dayLabel(day.day, tag)}
              description={[
                t("stats.detail.daily-row", { count: day.sessions }),
                t(day.device === detail.device ? "stats.device.this" : "stats.device.other"),
              ].join(t("explanation.separator"))}
              value={exactDuration(day.activeMs, t)}
            />
          ))}
        </ShSection>
      ) : null}
    </>
  );
}

export interface CorrectViewProps {
  readonly session: Session;
  readonly tag: string;
  readonly t: Translate;
  readonly onSave: (activeMs: number) => void;
  readonly onCancel: () => void;
}

export function CorrectView(props: CorrectViewProps) {
  const { session, t } = props;
  const [minutes, setMinutes] = useState(() =>
    Math.min(MAX_CORRECTION_MINUTES, Math.max(1, Math.round(session.activeMs / MINUTE))),
  );
  return (
    <ShSection title={t("stats.correct.title")} note={startLabel(session.start, props.tag)}>
      <ShSliderRow
        label={t("stats.correct.minutes")}
        value={minutes}
        min={1}
        max={MAX_CORRECTION_MINUTES}
        step={1}
        onChange={setMinutes}
        formatValue={(value) => exactDuration(value * MINUTE, t)}
        minLabel={exactDuration(MINUTE, t)}
        maxLabel={exactDuration(MAX_CORRECTION_MINUTES * MINUTE, t)}
      />
      <ShButton variant="primary" onActivate={() => props.onSave(minutes * MINUTE)}>
        {t("stats.correct.save")}
      </ShButton>
      <ShButton onActivate={props.onCancel}>{t("stats.correct.cancel")}</ShButton>
    </ShSection>
  );
}
