// Reentry on the running game's card: its line, the options that shrink it and open it again, the
// achievements under it and, in the panel, the last session and the whole of the play before this
// one, with the rest in the column the card opens.
import { type ShMenuAction, ShSection, ShValueRow } from "@shelveslabs/ui";
import { ShAchievementBar } from "@shelveslabs/ui/game";
import { DAY, formatDuration, type Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { exactDuration } from "./game-detail";
import { type ColumnAction, ColumnActions, type PlayFact } from "./game-play";
import type {
  PastPlay,
  ReentryAchievements,
  ReentryMark,
  ReentryPort,
  ReentryView,
} from "./reentry";

type Translate = TranslateOf<PresentationKey>;

const wholeDays = (ms: number) => Math.floor(ms / DAY);

// A return within a day is one that passed midnight.
function awayText(awayMs: number, t: Translate): string {
  if (awayMs < DAY) return t("overlay.card.reentry-next-day");
  return t("overlay.card.reentry-away", { count: wholeDays(awayMs) });
}

function savedText(sinceMs: number, t: Translate): string {
  if (sinceMs >= DAY) return t("overlay.card.reentry-saved-days", { count: wholeDays(sinceMs) });
  return t("overlay.card.reentry-saved", { duration: formatDuration(sinceMs, t) });
}

/** How long the user was away and when the game last saved, both as the session started. */
export function reentryLine({ start, past, savedAt }: ReentryView, t: Translate): string {
  const away = awayText(start - past.end, t);
  return savedAt === undefined ? away : `${away} · ${savedText(start - savedAt, t)}`;
}

/** What the running game's options and its column offer of Reentry. */
export function reentryAction(
  reentry: ReentryView,
  port: Pick<ReentryPort, "shrink" | "reopen">,
  t: Translate,
): ShMenuAction & ColumnAction {
  return reentry.open
    ? { id: "reentry", label: t("overlay.menu.reentry-shrink"), onSelect: () => port.shrink() }
    : { id: "reentry", label: t("overlay.menu.reentry-open"), onSelect: () => port.reopen() };
}

const isSecret = (mark: ReentryMark) => mark.hidden && !mark.unlocked;

const markName = (mark: ReentryMark, t: Translate) =>
  isSecret(mark) ? t("overlay.card.hidden-achievement") : (mark.name ?? mark.id);

// The bar takes no focus: the card is the stop.
function AchievementStrip(props: { achievements: ReentryAchievements; t: Translate }) {
  const { achievements, t } = props;
  return (
    <ShAchievementBar
      layout="strip"
      label={t("overlay.card.achievements")}
      unlocked={achievements.unlocked}
      total={achievements.total}
      marks={achievements.marks.map((mark) => ({
        id: mark.id,
        name: markName(mark, t),
        image: mark.image,
        achieved: mark.unlocked,
        hidden: isSecret(mark),
        progress: mark.progress,
      }))}
    />
  );
}

const DATE = { day: "numeric", month: "short" } as const;
const DATE_AND_TIME = { ...DATE, hour: "numeric", minute: "2-digit" } as const;

type DateParts = Intl.DateTimeFormatOptions;

const whenText = (at: number, tag: string, parts: DateParts) =>
  new Intl.DateTimeFormat(tag, parts).format(at);

const journeyText = ({ activeMs, sessions }: PastPlay, t: Translate) =>
  t("overlay.reentry.journey-time", { duration: exactDuration(activeMs, t), count: sessions });

/** The play before this session, a label and its text to a line. */
function pastLines({ past }: ReentryView, tag: string, t: Translate, parts: DateParts) {
  const { last } = past;
  const lines: [string, string][] = [[t("overlay.reentry.journey"), journeyText(past, t)]];
  if (last) {
    const text = `${whenText(last.start, tag, parts)} · ${exactDuration(last.activeMs, t)}`;
    lines.unshift([t("overlay.reentry.last-session"), text]);
  }
  return lines;
}

interface TextProps {
  readonly reentry: ReentryView;
  /** The language dates are written in. */
  readonly tag: string;
  readonly t: Translate;
}

function PastLines({ reentry, tag, t }: TextProps) {
  return (
    <span className="ql-reentry-lines">
      {pastLines(reentry, tag, t, DATE).map(([label, text]) => (
        <span key={label} className="ql-reentry-line">
          <b>{label}:</b> {text}
        </span>
      ))}
    </span>
  );
}

/** What Reentry puts under the card: the bar and, in the panel, the lines over it. */
export function underCard(props: TextProps & { panel: boolean }) {
  const { reentry, panel, t } = props;
  const lines = panel && reentry.open;
  if (!lines && !reentry.achievements) return undefined;
  return (
    <>
      {lines && <PastLines {...props} />}
      {reentry.achievements && <AchievementStrip achievements={reentry.achievements} t={t} />}
    </>
  );
}

function markState(mark: ReentryMark, tag: string, t: Translate): string {
  if (mark.unlocked) return t("overlay.reentry.unlocked");
  if (mark.progress === undefined || mark.hidden) return t("overlay.reentry.locked");
  return new Intl.NumberFormat(tag, { style: "percent" }).format(mark.progress);
}

function AchievementRows({ reentry, tag, t }: TextProps) {
  const { achievements } = reentry;
  if (!achievements) return null;
  const { unlocked, total, marks } = achievements;
  return (
    <ShSection own title={t("overlay.card.achievements")} count={`${unlocked}/${total}`}>
      {marks.map((mark) => (
        <ShValueRow
          own
          key={mark.id}
          label={markName(mark, t)}
          value={markState(mark, tag, t)}
          focusable
        />
      ))}
    </ShSection>
  );
}

interface ReentryPlayProps extends TextProps {
  readonly name: string;
  readonly onOpenStats: () => void;
  readonly actions?: readonly ColumnAction[];
}

function columnLines({ reentry, tag, t }: TextProps) {
  const lines = pastLines(reentry, tag, t, DATE_AND_TIME);
  if (reentry.savedAt !== undefined)
    lines.push([t("overlay.reentry.last-save"), whenText(reentry.savedAt, tag, DATE_AND_TIME)]);
  return lines;
}

export function reentryFacts(text: TextProps): PlayFact[] {
  const { reentry, tag, t } = text;
  const lines = columnLines(text).map(([name, detail]) => ({ id: name, name, detail }));
  const marks = reentry.achievements?.marks.map((mark) => ({
    id: mark.id,
    name: markName(mark, t),
    detail: markState(mark, tag, t),
  }));
  return [...lines, ...(marks ?? [])];
}

export function ReentryPlay(props: ReentryPlayProps) {
  const { reentry, tag, t } = props;
  return (
    <>
      <ShSection own className="ql-play-head" title={props.name} note={reentryLine(reentry, t)} />
      <ShSection own className="ql-play-totals">
        {columnLines(props).map(([label, text]) => (
          <ShValueRow own key={label} label={label} value={text} focusable />
        ))}
      </ShSection>
      <AchievementRows reentry={reentry} tag={tag} t={t} />
      <ColumnActions actions={props.actions} onOpenStats={props.onOpenStats} t={t} />
    </>
  );
}
