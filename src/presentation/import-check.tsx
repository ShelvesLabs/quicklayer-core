// The preview of another program's file: what goes in, what is here, what is in doubt or stays out
// and why, and the choices that change it. Nothing is stored before the button at its end.
import {
  ShButton,
  ShDropdownRow,
  ShNavRow,
  ShRow,
  ShSection,
  ShToggleRow,
  ShValueRow,
} from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import type { Engine, GameCheck, ImportChoices, StayedOutReason, TotalCheck } from "../index";
import { otherOptions } from "./account-choice";
import type { ImportNames } from "./import-names";
import { firstOf, knownOf } from "./import-notes";
import {
  Actions,
  countOut,
  Counts,
  GoodToKnow,
  Head,
  LeftOut,
  NothingNew,
  SaidBanner,
} from "./import-parts";
import type { CheckStep } from "./import-step";
import { joined, timePlayedText, type Writing } from "./stats-text";

interface CheckProps {
  readonly step: CheckStep;
  readonly engine: Pick<Engine, "state" | "accounts">;
  readonly writing: Writing;
  readonly names: ImportNames;
  readonly picture: (appId: number) => ReactNode;
  readonly onChoose: (made: Partial<ImportChoices>) => void;
  readonly onEdited: () => void;
  readonly onLinks: () => void;
  readonly onAdd: () => void;
  readonly onCancel: () => void;
}

const stayedOut = ({ check }: CheckStep, reason: StayedOutReason) =>
  check.stayedOut.find((out) => out.reason === reason);

/** The sessions the user can bring beside the ones here, whatever was chosen of them so far. */
export const choosable = ({ check }: CheckStep) =>
  check.edited.flatMap(({ there }) => there.filter(({ outcome }) => outcome !== "crossing"));

const inDoubt = (step: CheckStep) =>
  choosable(step).filter(({ outcome }) => outcome === "doubtful").length;

/** The sessions the source may have changed, for the user to choose among. */
function EditedRow({ step, writing, onEdited }: CheckProps) {
  const { t } = writing;
  const count = choosable(step).length;
  if (count === 0) return null;
  return (
    <ShNavRow
      label={t("import.edited.label", { count, name: step.play.importer.name })}
      description={t("import.edited.detail")}
      meta={t("import.edited.choose")}
      onActivate={onEdited}
    />
  );
}

/** The other sessions in doubt, which stay out whatever the user says. */
function DoubtRows({ step, writing }: CheckProps) {
  const { t } = writing;
  const doubtful = step.check.sessions.doubtful - inDoubt(step);
  const long = stayedOut(step, "too-long");
  return (
    <>
      {doubtful > 0 ? (
        <ShRow
          focusable
          label={t("import.doubtful.label", { count: doubtful })}
          description={t("import.doubtful.detail")}
        />
      ) : null}
      {long ? (
        <ShRow
          focusable
          label={t("import.too-long.label", { count: long.count })}
          description={t("import.too-long.detail", { time: timePlayedText(long.activeMs ?? 0, t) })}
        />
      ) : null}
    </>
  );
}

/** The games nobody linked, or that all of them are linked now. */
function LinksRow({ step, writing, onLinks }: CheckProps) {
  const { t } = writing;
  const left = step.check.toLink;
  if (step.unlinked.length === 0) return null;
  const entries = left.reduce(
    (sum, game) => sum + game.sessions + Number(game.totalMs !== undefined),
    0,
  );
  return left.length > 0 ? (
    <ShNavRow
      label={t("import.links.label", { count: left.length })}
      description={t("import.links.detail", { count: entries })}
      meta={t("import.links.link")}
      onActivate={onLinks}
    />
  ) : (
    <ShNavRow
      label={t("import.links.linked", { count: step.unlinked.length })}
      description={t("import.links.linked-detail")}
      meta={t("import.links.change")}
      onActivate={onLinks}
    />
  );
}

/** The value of the choice that leaves the play with no account. */
const NO_ACCOUNT = "";

/** Whose play it is, asked only of a file that does not say. */
function AccountRow({ step, engine, writing, onChoose }: CheckProps) {
  const { t } = writing;
  if (step.play.reading.account) return null;
  const { account, accountNames } = engine.state.get();
  const others = engine.accounts().filter((id) => id !== account);
  const label = t("import.account.label");
  return (
    <ShDropdownRow
      label={label}
      description={t("import.account.detail")}
      menuTitle={label}
      options={[
        ...(account === null ? [] : [{ value: account, label: t("stats.account.this") }]),
        ...otherOptions(others, accountNames, t),
        { value: NO_ACCOUNT, label: t("stats.account.none") },
      ]}
      value={step.choices.account ?? NO_ACCOUNT}
      onChange={(chosen) => onChoose({ account: chosen || undefined })}
    />
  );
}

const asksAny = (step: CheckStep) =>
  step.check.notes.some(({ code }) => code === "gone-there") ||
  step.check.sessions.doubtful > 0 ||
  choosable(step).length > 0 ||
  stayedOut(step, "too-long") !== undefined ||
  step.unlinked.length > 0 ||
  !step.play.reading.account;

/** What asks for a look, or for a choice. */
function ToLookAt(props: CheckProps) {
  if (!asksAny(props.step)) return null;
  return (
    <ShSection variant="page" title={props.writing.t("import.look.title")}>
      {firstOf(props.step, props.writing, props.names.noted).map(({ id, title, body }) => (
        <ShRow key={id} focusable state="warning" label={title} description={body} />
      ))}
      <EditedRow {...props} />
      <DoubtRows {...props} />
      <LinksRow {...props} />
      <AccountRow {...props} />
    </ShSection>
  );
}

/** A total's time, with its sign when the source took time back. */
const totalText = (ms: number, { t }: Writing) =>
  `${ms < 0 ? "−" : ""}${timePlayedText(Math.abs(ms), t)}`;

function totalNote(total: TotalCheck, name: string, writing: Writing): string | undefined {
  const { t } = writing;
  if (total.outcome === "kept") return t("import.earlier.kept");
  if (total.doubt)
    return t(`import.earlier.${total.doubt}`, { name, time: totalText(total.lineBefore, writing) });
  if (total.held !== null)
    return t("import.earlier.newer", { time: totalText(total.held, writing) });
  return total.activeMs < 0 ? t("import.earlier.taken") : undefined;
}

const without = (games: readonly number[] = [], appId: number) =>
  games.filter((game) => game !== appId);

/** The choices once a total is brought or left out. One in doubt is out until brought. */
function totalChoice(choices: ImportChoices, appId: number, on: boolean): Partial<ImportChoices> {
  const withoutTotals = without(choices.withoutTotals, appId);
  const withTotals = without(choices.withTotals, appId);
  return on
    ? { withoutTotals, withTotals: [...withTotals, appId] }
    : { withoutTotals: [...withoutTotals, appId], withTotals };
}

function isBrought({ choices }: CheckStep, { appId, outcome }: TotalCheck): boolean {
  if (choices.withoutTotals?.includes(appId)) return false;
  return outcome !== "doubtful" || choices.withTotals?.includes(appId) === true;
}

/** The totals with no date, each with the switch that brings it. */
function EarlierTotals(props: CheckProps) {
  const { step, writing, names, picture, onChoose } = props;
  const { t } = writing;
  if (step.totals.length === 0) return null;
  const row = (total: TotalCheck) => ({
    icon: picture(total.appId),
    label: names.named(total),
    description: joined(
      [totalText(total.activeMs, writing), totalNote(total, step.play.importer.name, writing)],
      t,
    ),
  });
  return (
    <ShSection variant="page" title={t("import.earlier.title")} note={t("import.earlier.note")}>
      {[...step.totals]
        .sort((a, b) => Math.abs(b.activeMs) - Math.abs(a.activeMs) || a.appId - b.appId)
        .map((total) =>
          total.outcome === "kept" ? (
            <ShRow key={total.appId} focusable {...row(total)} />
          ) : (
            <ShToggleRow
              key={total.appId}
              {...row(total)}
              checked={isBrought(step, total)}
              onChange={(on) => onChoose(totalChoice(step.choices, total.appId, on))}
            />
          ),
        )}
    </ShSection>
  );
}

/** The games a preview shows before the rest is asked for. */
const FIRST_GAMES = 12;

function GameRow({ game, props }: { readonly game: GameCheck; readonly props: CheckProps }) {
  const { t, tag } = props.writing;
  const { added, existing, doubtful } = game.counts;
  return (
    <ShValueRow
      focusable
      icon={props.picture(game.appId)}
      label={props.names.named(game)}
      description={joined(
        [
          game.time.added > 0 ? timePlayedText(game.time.added, t) : undefined,
          existing > 0 ? t("import.games.existing", { count: existing }) : undefined,
          doubtful > 0 ? t("import.games.doubtful", { count: doubtful }) : undefined,
        ],
        t,
      )}
      value={`+${new Intl.NumberFormat(tag).format(added)}`}
    />
  );
}

/** What each game gets, the ones that get the most first. */
function ByGame(props: CheckProps) {
  const { t } = props.writing;
  const [all, setAll] = useState(false);
  const games = [...props.step.check.games].sort((a, b) => b.counts.added - a.counts.added);
  if (games.length === 0) return null;
  const shown = all ? games : games.slice(0, FIRST_GAMES);
  return (
    <ShSection variant="page" title={t("import.games.title")} count={games.length}>
      {shown.map((game) => (
        <GameRow key={game.appId} game={game} props={props} />
      ))}
      {shown.length < games.length ? (
        <ShButton shape="wide" onActivate={() => setAll(true)}>
          {t("import.games.all", { count: games.length - shown.length })}
        </ShButton>
      ) : null}
    </ShSection>
  );
}

function CheckCounts({ step, writing }: CheckProps) {
  const { t } = writing;
  const { sessions, time, games } = step.check;
  const count = games.filter((game) => game.counts.added > 0).length;
  const args = { count, time: timePlayedText(time.added, t) };
  return (
    <Counts
      added={sessions.added}
      addedDetail={count > 0 ? t("import.count.added-in", args) : undefined}
      existing={sessions.existing}
      doubtful={sessions.doubtful + (stayedOut(step, "too-long")?.count ?? 0)}
      canChoose={inDoubt(step) > 0}
      out={countOut(step.check.stayedOut)}
      writing={writing}
    />
  );
}

const addLabel = (count: number, { t }: Writing) =>
  count > 0 ? t("import.add", { count }) : t("import.add.rest");

/** The second step for another program's file. */
export function CheckView(props: CheckProps) {
  const { step, writing } = props;
  const { t } = writing;
  const { check, play, busy } = step;
  return (
    <>
      <Head
        name={play.file ?? t("import.head.kept")}
        from={check.whole.from}
        to={check.whole.to}
        writing={writing}
      />
      <SaidBanner said={step.said} />
      {check.whyNot ? <NothingNew why={t(`import.why.${check.whyNot}`)} /> : null}
      <CheckCounts {...props} />
      <ToLookAt {...props} />
      <EarlierTotals {...props} />
      <ByGame {...props} />
      <GoodToKnow known={knownOf(step, writing, props.names.noted)} writing={writing} />
      <LeftOut stayedOut={check.stayedOut} writing={writing} />
      <Actions
        label={addLabel(check.sessions.added, writing)}
        busy={busy === "storing" ? t("import.adding") : undefined}
        off={!check.adds || busy !== undefined}
        canUndo={check.canUndo}
        onAdd={props.onAdd}
        onCancel={props.onCancel}
        writing={writing}
      />
    </>
  );
}
