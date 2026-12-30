// What an import did, with the way to take it back and what to look at next.
import { ShBanner, ShNavRow, ShSection } from "@shelveslabs/ui";
import type { StayedOut } from "../index";
import { mergedLines } from "./backup";
import { choosable } from "./import-check";
import { countOut, SaidBanner } from "./import-parts";
import type { CheckStep, DoneStep, Stored } from "./import-step";
import { timePlayedText, type Writing } from "./stats-text";

interface DoneProps {
  readonly step: DoneStep;
  readonly writing: Writing;
  readonly onUndo: () => void;
  readonly onYear: () => void;
  /** Checks the file again, for what stayed out of it. */
  readonly onAgain: (from: CheckStep) => void;
  readonly onAnother: () => void;
}

type Program = Extract<Stored, { readonly of: "program" }>;

const countOf = (stayedOut: readonly StayedOut[], ...reasons: readonly string[]) =>
  stayedOut
    .filter(({ reason }) => reasons.includes(reason))
    .reduce((sum, { count }) => sum + count, 0);

/** What stayed out, in one sentence; none when everything went in. */
function outText({ done, from }: Program, { t, tag }: Writing): string[] {
  const doubtful = countOf(done.stayedOut, "doubtful", "too-long");
  const left = countOut(done.stayedOut);
  const links = from.check.toLink.length;
  const what = [
    ...(doubtful > 0 ? [t("import.done.out-doubtful", { count: doubtful })] : []),
    ...(left > 0 ? [t("import.done.out-left", { count: left })] : []),
    ...(links > 0 ? [t("import.done.out-links", { count: links })] : []),
  ];
  if (what.length === 0) return [];
  return [t("import.done.out", { what: new Intl.ListFormat(tag).format(what) })];
}

function programText(stored: Program, writing: Writing) {
  const { t } = writing;
  const { done, from } = stored;
  const { check } = from;
  const { sessions } = done.report;
  const games = check.games.filter((game) => game.counts.added > 0).length;
  const time = timePlayedText(check.time.added, t);
  const existing = check.sessions.existing;
  return {
    title: sessions > 0 ? t("import.done.sessions", { count: sessions }) : t("import.done.other"),
    body: [
      ...(sessions > 0 ? [t("import.done.time", { count: games, time })] : []),
      ...(done.totals > 0 ? [t("import.done.earlier", { count: done.totals })] : []),
      ...(existing > 0 ? [t("import.done.existing", { count: existing })] : []),
      ...outText(stored, writing),
    ].join(" "),
  };
}

function storedText(stored: Stored, writing: Writing) {
  if (stored.of === "program") return programText(stored, writing);
  const { t } = writing;
  const { report } = stored;
  const malformed = report.malformed;
  const lines = [
    ...mergedLines(report, t),
    ...(malformed > 0 ? [t("panel.import.malformed", { count: malformed })] : []),
  ];
  return { title: t("import.done.other"), body: lines.join(t("explanation.separator")) };
}

/** What was stored, or that it was taken back. */
function Result({ step, writing, onUndo }: DoneProps) {
  const { t } = writing;
  if (step.undone)
    return (
      <ShBanner focusable state="ok" title={t("import.undone.title")}>
        {t("import.undone.body")}
      </ShBanner>
    );
  const { title, body } = storedText(step.stored, writing);
  // The button keeps its place while it undoes, so the focus stays on it.
  const undo = step.busy
    ? { label: t("import.done.undoing"), onActivate: () => {} }
    : { label: t("import.done.undo"), onActivate: onUndo };
  return (
    <ShBanner focusable state="ok" title={title} action={step.point ? undo : undefined}>
      {body}
    </ShBanner>
  );
}

/** The ways to what stayed out and can still be brought. */
function Leftovers({ step, writing, onAgain }: DoneProps) {
  const { t } = writing;
  if (step.undone || step.stored.of === "own") return null;
  const { from } = step.stored;
  const doubtful = choosable(from).filter(({ outcome }) => outcome === "doubtful").length;
  const count = from.check.toLink.length;
  return (
    <>
      {doubtful > 0 ? (
        <ShNavRow
          label={t("import.done.doubtful", { count: doubtful })}
          onActivate={() => onAgain(from)}
        />
      ) : null}
      {count > 0 ? (
        <ShNavRow label={t("import.done.links", { count })} onActivate={() => onAgain(from)} />
      ) : null}
    </>
  );
}

/** The last step: the result, its undo and where to go from here. */
export function DoneView(props: DoneProps) {
  const { step, writing } = props;
  const { t } = writing;
  const note = step.stored.of === "own" ? "import.done.note-own" : "import.done.note";
  return (
    <>
      <SaidBanner said={step.said} />
      <Result {...props} />
      <ShSection className="ql-import-next" note={step.undone ? undefined : t(note)}>
        {step.undone ? null : <ShNavRow label={t("import.done.year")} onActivate={props.onYear} />}
        <Leftovers {...props} />
        <ShNavRow label={t("import.done.another")} onActivate={props.onAnother} />
      </ShSection>
    </>
  );
}
