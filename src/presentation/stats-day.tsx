// One day from the inside: its sessions over its hours, in lanes where some ran at once, and the
// same sessions in a list. A day that keeps only its totals has no hours to draw.
import { ShBanner, ShFocusable, ShSection, ShValueRow } from "@shelveslabs/ui";
import { type CSSProperties, type ReactNode, useState } from "react";
import {
  type Calendar,
  type DailyAggregate,
  type DayPlay,
  type DaySession,
  HOUR,
  MINUTE,
  type Session,
} from "../index";
import { deviceOf, type OwnIds } from "../stats/plays";
import { isDoubtful, sessionFacts } from "./game-detail";
import { withNote } from "./note";
import { QuietTitle } from "./quiet-title";
import { addSessionControl } from "./session-add-control";
import { type SessionOptions, SessionRow } from "./session-menu";
import type { DeviceNames } from "./stats-filters";
import { joined, timePlayedText, timeText, type Writing } from "./stats-text";

interface DayProps {
  readonly play: DayPlay;
  readonly calendar: Calendar;
  readonly account: string | null;
  readonly own: OwnIds;
  readonly devices: DeviceNames;
  readonly named: (game: { readonly appId: number; readonly name?: string }) => string;
  readonly picture: (appId: number) => ReactNode;
  readonly writing: Writing;
  /** What the last change to the sessions did. */
  readonly notice?: ReactNode;
  /** Opens a finished session to correct it. */
  readonly onSession: (session: Session) => void;
  /** What else can be done to a finished session. */
  readonly options?: SessionOptions;
  /** Adds a session to the day by hand. */
  readonly onAdd?: () => void;
  /** What is written on a session. */
  readonly noteOf?: (session: Session) => string | undefined;
  readonly onGame: (appId: number) => void;
  /** Opens the setting that says how long sessions are kept whole. */
  readonly onRetention?: () => void;
}

const isOpen = ({ session }: DaySession) => session.endReason === "open";

const endText = (part: DaySession, { t, tag }: Writing) =>
  isOpen(part) && !part.goesOn ? t("stats.day.now") : timeText(part.to, tag);

const partText = (part: DaySession, writing: Writing) =>
  `${timeText(part.from, writing.tag)} – ${endText(part, writing)}`;

/** The part's hours as the list tells them, midnight said in words. */
function rowHours(part: DaySession, writing: Writing): string {
  const { t, tag } = writing;
  const from = part.fromEve ? t("stats.day.from-eve") : timeText(part.from, tag);
  return `${from} – ${part.goesOn ? t("stats.day.goes-on") : endText(part, writing)}`;
}

const sessionLine = (part: DaySession, { named, writing }: DayProps) =>
  joined(
    [named(part.session), partText(part, writing), timePlayedText(part.activeMs, writing.t)],
    writing.t,
  );

function press(part: DaySession, props: DayProps) {
  return () => (isOpen(part) ? props.onGame(part.session.appId) : props.onSession(part.session));
}

const HOURS_APART = 3;
const MARKS = 24 / HOURS_APART;

/** Every third hour of the clock, where it falls in a day that may have 23 or 25 of them. */
function hourMarks({ from, to }: DayPlay, { tzOffsetMin }: Calendar) {
  return Array.from({ length: MARKS + 1 }, (_, i) => {
    const hour = i * HOURS_APART;
    const at = from + hour * HOUR;
    const shifted = at + (tzOffsetMin(at) - tzOffsetMin(from)) * MINUTE;
    return { hour, place: Math.min(1, (shifted - from) / (to - from)) };
  });
}

const placed = (place: number) => ({ "--ql-lane-from": place }) as CSSProperties;

/** Room for the game's picture. */
const WIDE_MS = 40 * MINUTE;

const isWide = ({ from, to }: DaySession) => to - from >= WIDE_MS;

// An earlier session sits over a later one: one drawn at the narrowest width may reach past its
// end, and the next in the lane would cover it.
function laneStyle(part: DaySession, { from, to, sessions }: DayPlay) {
  const length = to - from;
  return {
    "--ql-lane-from": (part.from - from) / length,
    "--ql-lane-length": (part.to - part.from) / length,
    "--ql-lane-place": part.lane,
    zIndex: sessions.length - sessions.indexOf(part),
  } as CSSProperties;
}

function Lanes(props: DayProps & { readonly onFocused: (id: string) => void }) {
  const { play } = props;
  const marks = hourMarks(play, props.calendar);
  return (
    <div className="ql-lanes" style={{ "--ql-lanes": play.lanes } as CSSProperties}>
      <ShFocusable className="ql-lanes__plot" flow="horizontal">
        {marks.map(({ hour, place }) => (
          <span key={hour} className="ql-lanes__line" style={placed(place)} aria-hidden="true" />
        ))}
        {play.sessions.map((part) => (
          <ShFocusable
            key={part.session.id}
            className="ql-lanes__session"
            style={laneStyle(part, play)}
            data-doubt={isDoubtful(part.session) || undefined}
            data-eve={part.fromEve || undefined}
            data-on={part.goesOn || undefined}
            aria-label={sessionLine(part, props)}
            onActivate={press(part, props)}
            onFocusChange={(focused) => focused && props.onFocused(part.session.id)}
          >
            {isWide(part) ? props.picture(part.session.appId) : null}
          </ShFocusable>
        ))}
      </ShFocusable>
      <div className="ql-lanes__hours" aria-hidden="true">
        {marks.map(({ hour, place }) => (
          <span key={hour} className="ql-lanes__hour" style={placed(place)}>
            {hour}
          </span>
        ))}
      </div>
    </div>
  );
}

function HourByHour(props: DayProps) {
  const { play, writing } = props;
  const [focused, setFocused] = useState<string>();
  const part = play.sessions.find(({ session }) => session.id === focused);
  return (
    <ShSection
      variant="page"
      title={
        <QuietTitle title={writing.t("stats.day.hours")} quiet={part && sessionLine(part, props)} />
      }
    >
      <Lanes {...props} onFocused={setFocused} />
    </ShSection>
  );
}

/** Where the totals count the sessions that cross a midnight: whole, on the day they started. */
function midnightNote({ sessions }: DayPlay, t: Writing["t"]): string | undefined {
  const eve = sessions.filter(({ fromEve }) => fromEve).length;
  const on = sessions.filter(({ goesOn }) => goesOn).length;
  const notes = [
    eve > 0 ? t("stats.day.eve-note", { count: eve }) : undefined,
    on > 0 ? t("stats.day.on-note", { count: on }) : undefined,
  ];
  return joined(notes, t) || undefined;
}

function Sessions(props: DayProps) {
  const { play, writing, named } = props;
  const { t } = writing;
  return (
    <ShSection
      variant="page"
      title={t("stats.detail.sessions")}
      count={play.sessions.length}
      note={midnightNote(play, t)}
      headerControl={addSessionControl(props.onAdd, t)}
    >
      {props.notice}
      {play.sessions.map((part) => {
        const { session } = part;
        const facts = sessionFacts(session, props.account, props.own, t);
        const time = timePlayedText(part.activeMs, t);
        return (
          <SessionRow
            key={session.id}
            icon={props.picture(session.appId)}
            label={named(session)}
            description={withNote(
              joined([rowHours(part, writing), facts], t),
              props.noteOf?.(session),
            )}
            meta={isOpen(part) ? t("explanation.current.exact", { duration: time }) : time}
            onActivate={press(part, props)}
            actions={isOpen(part) ? undefined : props.options?.(session)}
            menuTitle={named(session)}
            t={t}
          />
        );
      })}
    </ShSection>
  );
}

const totalKey = ({ appId, account, device }: DailyAggregate) =>
  `${appId}/${account ?? ""}/${device}`;

/** The day's totals, whose sessions the history no longer keeps whole. */
function OnlyTotals(props: DayProps) {
  const { play, writing, devices, named } = props;
  const { t } = writing;
  return (
    <>
      <ShBanner
        focusable
        state="info"
        title={t("stats.day.only-totals")}
        action={
          props.onRetention && {
            label: t("stats.day.keep-longer"),
            onActivate: props.onRetention,
          }
        }
      >
        {t("stats.day.only-totals-body")}
      </ShBanner>
      <ShSection variant="page" title={t("stats.detail.daily")}>
        {play.totals.map((total) => (
          <ShValueRow
            key={totalKey(total)}
            focusable
            icon={props.picture(total.appId)}
            label={named(total)}
            description={joined(
              [
                t("stats.games.sessions", { count: total.sessions }),
                devices.get(deviceOf(total.device, props.own)),
              ],
              t,
            )}
            value={timePlayedText(total.activeMs, t)}
          />
        ))}
      </ShSection>
    </>
  );
}

/** The day's lanes and sessions, its totals where only those are left. */
export function DaySessions(props: DayProps) {
  const { sessions, totals } = props.play;
  return (
    <>
      {sessions.length > 0 ? (
        <>
          <HourByHour {...props} />
          <Sessions {...props} />
        </>
      ) : (
        props.notice
      )}
      {totals.length > 0 ? <OnlyTotals {...props} /> : null}
    </>
  );
}
