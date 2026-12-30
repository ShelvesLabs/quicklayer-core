// The preview of a file QuickLayer exported: what of it goes in, and the sessions kept here that
// it would delete, told first and asked about again before anything is stored.
import { ShBanner, type ShConfirmProps } from "@shelveslabs/ui";
import type { EarlierTime, ImportPreview, PlannedTotal } from "../index";
import {
  Actions,
  countOut,
  Counts,
  GoodToKnow,
  Head,
  type Known,
  LeftOut,
  NothingNew,
  SaidBanner,
} from "./import-parts";
import type { OwnStep } from "./import-step";
import type { ShownHistory } from "./stats-reader";
import type { Writing } from "./stats-text";

interface OwnProps {
  readonly step: OwnStep;
  readonly history: ShownHistory;
  readonly writing: Writing;
  readonly onAdd: () => void;
  readonly onCancel: () => void;
}

const isHeld = (total: PlannedTotal, earlier: readonly EarlierTime[]) =>
  earlier.some((held) => held.appId === total.appId && held.activeMs === total.activeMs);

/** The totals of the file the history does not have: the preview tells them all. */
const newTotals = ({ totals }: ImportPreview, { earlier = [] }: ShownHistory) =>
  totals.filter((total) => !isHeld(total, earlier)).length;

/** What the file brings beside sessions and daily totals, each with its sentence. */
function alsoIn(preview: ImportPreview, history: ShownHistory) {
  return [
    ["import.know.revised", preview.revised ?? 0],
    ["import.know.states", preview.states ?? 0],
    ["import.know.earlier", newTotals(preview, history)],
  ] as const;
}

function knownOf({ step, history, writing: { t } }: OwnProps): Known[] {
  const told = [
    ...alsoIn(step.preview, history),
    ["import.know.folding", step.preview.folding ?? 0] as const,
  ];
  return told
    .filter(([, count]) => count > 0)
    .map(([key, count]) => ({ id: key, title: t(key, { count }) }));
}

/** How many things the file would add, change or delete. */
function changesOf({ step: { preview }, history }: OwnProps): number {
  const also = alsoIn(preview, history).reduce((sum, [, count]) => sum + count, 0);
  return preview.sessions.added + preview.days.added + (preview.removed ?? 0) + also;
}

/** The question before a file that deletes sessions kept here. */
export function removalQuestion(
  count: number,
  { t }: Writing,
  onConfirm: () => void,
): ShConfirmProps {
  return {
    title: t("import.removes.title", { count }),
    description: t("import.removes.body"),
    confirmLabel: t("import.removes.go"),
    cancelLabel: t("import.cancel"),
    destructive: true,
    cancelFirst: true,
    onConfirm,
  };
}

function OwnCounts({ step: { preview }, writing }: OwnProps) {
  const { sessions, days } = preview;
  return (
    <Counts
      added={sessions.added}
      addedDetail={
        days.added > 0 ? writing.t("import.count.days", { count: days.added }) : undefined
      }
      existing={sessions.existing + days.existing}
      doubtful={sessions.doubtful + days.doubtful}
      out={countOut(preview.leftOut)}
      writing={writing}
    />
  );
}

/** The second step for QuickLayer's own file. */
export function OwnView(props: OwnProps) {
  const { step, writing } = props;
  const { t } = writing;
  const { preview, busy } = step;
  const changes = changesOf(props);
  const { added } = preview.sessions;
  return (
    <>
      <Head from={preview.from} to={preview.to} writing={writing} />
      <SaidBanner said={step.said} />
      {preview.removed ? (
        <ShBanner
          focusable
          state="danger"
          title={t("panel.import.removes", { count: preview.removed })}
        >
          {t("import.removes.body")}
        </ShBanner>
      ) : null}
      {changes === 0 ? <NothingNew why={t("import.why.all-here")} /> : null}
      <OwnCounts {...props} />
      <GoodToKnow known={knownOf(props)} writing={writing} />
      <LeftOut stayedOut={preview.leftOut} writing={writing} />
      <Actions
        label={added > 0 ? t("import.add", { count: added }) : t("import.add.rest")}
        busy={busy ? t("import.adding") : undefined}
        off={changes === 0}
        canUndo={step.canUndo}
        onAdd={props.onAdd}
        onCancel={props.onCancel}
        writing={writing}
      />
    </>
  );
}
