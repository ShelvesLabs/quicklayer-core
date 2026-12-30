// The full backup and the restore points in the History section. The backup is made before the
// press, so its button says at once whether there is one to save.
import { ShActionGroup, ShButton, ShIcon, ShRow, ShStatusLine, ShToggleRow } from "@shelveslabs/ui";
import { useEffect, useState } from "react";
import {
  type BackupFile,
  type Engine,
  type ImportOutcome,
  MAX_PLAN_ITEMS,
  type MergeReport,
  type PointOutcome,
  type RestoreOutcome,
  type RestorePoint,
  type Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { useFileDialog } from "./file-dialog";
import type { HistoryFiles } from "./files";
import { type Question, type Turn, useTalk } from "./history-talk";
import { useStore } from "./hooks";
import { OpenFileIcon, SaveFileIcon } from "./panel-icons";

type Translate = TranslateOf<PresentationKey>;

/** What the backup and the restore points need from the engine. */
export type BackupEngine = Pick<
  Engine,
  | "state"
  | "backupFile"
  | "previewImport"
  | "restoreBackup"
  | "restorePoints"
  | "makeRestorePoint"
  | "removeRestorePoint"
  | "useRestorePoint"
  | "recovery"
  | "answerRecovery"
>;

interface Line {
  readonly ok: boolean;
  readonly text: string;
}

const kilobytes = (bytes: number) => Math.max(1, Math.ceil(bytes / 1024));

/** An instant as a short date and time in the language given, or the runtime's. */
export function whenLabel(at: number, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

function backupRefusal(file: BackupFile | null, t: Translate): string | null {
  if (!file || file.ok) return null;
  if ("bytes" in file) return t("panel.backup.too-large", { size: kilobytes(file.bytes) });
  return t("panel.backup.failed");
}

/** The backup, prepared again whenever the history changes. */
function useBackup(engine: BackupEngine): BackupFile | null {
  const { revision, ready } = useStore(engine.state);
  const [file, setFile] = useState<BackupFile | null>(null);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void engine.backupFile().then((next) => live && setFile(next));
    return () => {
      live = false;
    };
  }, [engine, ready, revision]);
  return file;
}

/** The warning when no restore point could be saved, with the way to go on without one. */
export function NoRestorePoint(props: { t: Translate; onContinue: () => void }) {
  const { t } = props;
  return (
    <>
      <ShStatusLine state="warning" label={t("panel.points.failed")} />
      <ShButton shape="wide" variant="danger" onActivate={props.onContinue}>
        {t("panel.points.continue")}
      </ShButton>
    </>
  );
}

/** What a merge brings beside sessions and daily totals, each with the sentence that counts it. */
const ALSO = [
  ["revised", "panel.import.revised"],
  ["earlier", "panel.import.earlier"],
  ["states", "panel.import.states"],
  ["notes", "panel.import.notes"],
] as const;

function broughtLines(report: MergeReport, t: Translate): string[] {
  const { sessions, daily } = report;
  const also = ALSO.flatMap(([field, key]) => {
    const count = report[field];
    return count ? [t(key, { count })] : [];
  });
  return sessions + daily > 0 ? [t("panel.import.added", { sessions, daily }), ...also] : also;
}

/** What a merge added and brought, what it left in doubt and what it took out for good. */
export function mergedLines(report: MergeReport, t: Translate): string[] {
  const { doubtful, removed } = report;
  const brought = broughtLines(report, t);
  const nothing = brought.length === 0 && !removed;
  return [
    ...(nothing ? [t("panel.import.nothing")] : brought),
    ...(doubtful ? [t("panel.import.doubtful", { count: doubtful })] : []),
    ...(removed ? [t("panel.import.removed", { count: removed })] : []),
  ];
}

const CSV_LIMIT_MB = 16;

/** Why a file of the history's own was not imported. */
export const ownRefusal = (
  reason: Exclude<Extract<ImportOutcome, string>, "no-restore-point">,
  t: Translate,
) => t(`panel.import.${reason}`, { size: CSV_LIMIT_MB, count: MAX_PLAN_ITEMS });

function restoreText(outcome: Exclude<RestoreOutcome, "no-restore-point">, t: Translate): Line {
  if (typeof outcome === "string") return { ok: false, text: t(`panel.restore.${outcome}`) };
  const lines = [
    ...mergedLines(outcome, t),
    ...(outcome.settings ? [t("panel.restore.settings-done")] : []),
  ];
  return { ok: true, text: lines.join(t("explanation.separator")) };
}

type Restoring = Extract<Question, { kind: "restore" }>;

function RestoreChoice(props: {
  asked: Restoring;
  days: number;
  locale?: string;
  t: Translate;
  onChoose: (settings: boolean) => void;
  onRestore: () => void;
  onCancel: () => void;
}) {
  const { t } = props;
  const { preview, settings } = props.asked;
  return (
    <>
      <ShStatusLine
        state="ok"
        label={t("panel.restore.preview", {
          date: whenLabel(preview.createdAt, props.locale),
          sessions: preview.sessions,
          daily: preview.daily,
        })}
      />
      {preview.doubtful ? (
        <ShStatusLine
          state="warning"
          label={t("panel.import.doubtful", { count: preview.doubtful })}
        />
      ) : null}
      {preview.removed ? (
        <ShStatusLine
          state="warning"
          label={t("panel.import.removes", { count: preview.removed })}
        />
      ) : null}
      {preview.settings ? (
        <ShToggleRow
          label={t("panel.restore.settings")}
          checked={settings}
          onChange={props.onChoose}
        />
      ) : null}
      {preview.folding && !settings ? (
        <ShStatusLine
          state="warning"
          label={t("panel.restore.folding", { count: preview.folding, days: props.days })}
        />
      ) : null}
      <ShButton shape="wide" variant="primary" onActivate={props.onRestore}>
        {t("panel.restore.confirm")}
      </ShButton>
      <ShButton shape="wide" onActivate={props.onCancel}>
        {t("panel.restore.cancel")}
      </ShButton>
    </>
  );
}

/** The restore of a backup: its preview first, then the restore, and the user's answer when no
 *  restore point could be saved. */
function useRestore(engine: BackupEngine, t: Translate, talk: ReturnType<typeof useTalk>) {
  const tell = (turn: Turn, line: Line) => turn.tell({ ...line, row: "backup" });
  const preview = async (turn: Turn, text: string) => {
    const found = await engine.previewImport(text);
    if (typeof found === "string")
      return tell(turn, { ok: false, text: t(`panel.restore.${found}`) });
    turn.ask({ kind: "restore", text, preview: found, settings: false });
  };
  const answered = (turn: Turn, text: string, settings: boolean, outcome: RestoreOutcome) => {
    if (outcome !== "no-restore-point") return tell(turn, restoreText(outcome, t));
    if (!turn.ask({ kind: "restore-anyway", text, settings })) tell(turn, notSaved(t));
  };
  const run = (text: string, settings: boolean, withoutRestorePoint = false) => {
    const turn = talk.begin();
    const restoring = engine.restoreBackup(text, { settings, withoutRestorePoint });
    return turn.answer(restoring, { ...failed(t), row: "backup" }, (outcome) =>
      answered(turn, text, settings, outcome),
    );
  };
  return { preview, run, tell };
}

/** That the engine could not write the history: it is as it was, or already as asked. */
export const failed = (t: Translate): Line => ({ ok: false, text: t("panel.history.failed") });

/** That an action changed nothing for want of a restore point. */
export const notSaved = (t: Translate): Line => ({ ok: false, text: t("panel.points.failed") });

/** The restore's open question: what the backup brings back, or whether to go on without a
 *  restore point. */
function RestoreQuestion(props: {
  talk: ReturnType<typeof useTalk>;
  run: ReturnType<typeof useRestore>["run"];
  days: number;
  locale?: string;
  t: Translate;
}) {
  const { talk, run, t } = props;
  const { question } = talk;
  if (question?.kind === "restore-anyway") {
    const { text, settings } = question;
    return <NoRestorePoint t={t} onContinue={() => void run(text, settings, true)} />;
  }
  if (question?.kind !== "restore") return null;
  return (
    <RestoreChoice
      asked={question}
      days={props.days}
      locale={props.locale}
      t={t}
      onChoose={talk.choose}
      onRestore={() => void run(question.text, question.settings)}
      onCancel={() => void talk.begin()}
    />
  );
}

/** "Back up everything" and "Restore a backup" on one row, with what a restore brings back before
 *  it runs. */
export function BackupActions(props: {
  engine: BackupEngine;
  files: HistoryFiles;
  locale?: string;
  t: Translate;
}) {
  const { engine, files, t } = props;
  const { retentionDays } = useStore(engine.state);
  const file = useBackup(engine);
  const talk = useTalk(engine);
  const { preview, run, tell } = useRestore(engine, t, talk);
  const picker = useFileDialog(files, t);
  const save = async () => {
    const turn = talk.begin();
    const line = file?.ok ? await picker.save(file, ".slvault") : null;
    if (line) tell(turn, line);
  };
  const open = async () => {
    const turn = talk.begin();
    const answer = await picker.open(".slvault");
    if (!answer) return;
    return answer.ok ? preview(turn, answer.text) : tell(turn, { ok: false, text: answer.message });
  };
  const line = talk.toldIn("backup");
  const refusal = backupRefusal(file, t);
  return (
    <>
      <ShRow
        label={t("panel.backup.label")}
        description={t("panel.backup.description")}
        after={
          <ShActionGroup
            compact
            actions={[
              {
                id: "save",
                icon: <SaveFileIcon />,
                label: t("panel.backup.button"),
                disabled: !file?.ok,
                onActivate: () => void save(),
              },
              {
                id: "open",
                icon: <OpenFileIcon />,
                label: t("panel.restore.button"),
                disabled: talk.question?.kind === "restore",
                onActivate: () => void open(),
              },
            ]}
          />
        }
      />
      {refusal ? <ShStatusLine state="warning" label={refusal} /> : null}
      {picker.inline}
      <RestoreQuestion talk={talk} run={run} days={retentionDays} locale={props.locale} t={t} />
      {line ? <ShStatusLine state={line.ok ? "ok" : "warning"} label={line.text} /> : null}
    </>
  );
}

function pointDetail(point: RestorePoint, t: Translate): string {
  const size = kilobytes(point.bytes);
  return t(point.made === "user" ? "panel.points.user" : "panel.points.automatic", { size });
}

/** The restore points, read again whenever the history changes and after each action. */
function usePoints(engine: BackupEngine) {
  const { revision } = useStore(engine.state);
  const [points, setPoints] = useState<readonly RestorePoint[] | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    void engine.restorePoints().then((next) => live && setPoints(next));
    return () => {
      live = false;
    };
  }, [engine, revision, asked]);
  return { points, again: () => setAsked((n) => n + 1) };
}

function usedText(outcome: "restored" | "unreadable", date: string, t: Translate): Line {
  if (outcome === "unreadable") return { ok: false, text: t("panel.points.unreadable") };
  return { ok: true, text: t("panel.points.restored", { date }) };
}

/** Bringing a point back, and the user's answer when no point of the history as it is now can be
 *  saved first. */
function usePointRestore(
  engine: BackupEngine,
  locale: string | undefined,
  t: Translate,
  again: () => void,
) {
  const talk = useTalk(engine);
  const tell = (turn: Turn, line: Line) => turn.tell({ ...line, row: "points" });
  const answered = (turn: Turn, point: RestorePoint, outcome: PointOutcome) => {
    if (outcome !== "no-restore-point")
      return tell(turn, usedText(outcome, whenLabel(point.createdAt, locale), t));
    if (!turn.ask({ kind: "use-anyway", point })) tell(turn, notSaved(t));
  };
  const use = async (point: RestorePoint, withoutRestorePoint = false) => {
    const turn = talk.begin();
    const using = engine.useRestorePoint(point.id, { withoutRestorePoint });
    await turn.answer(using, { ...failed(t), row: "points" }, (outcome) =>
      answered(turn, point, outcome),
    );
    again();
  };
  const make = async () => {
    const turn = talk.begin();
    if (!(await engine.makeRestorePoint())) tell(turn, notSaved(t));
    again();
  };
  const stopped = talk.question?.kind === "use-anyway" ? talk.question.point : null;
  return { line: talk.toldIn("points"), stopped, use, make };
}

/** The restore points the edition keeps, newest first, under their title with the button that
 *  makes one: each can bring the history back, and the ones the user made can be removed. Nothing
 *  is drawn where the edition keeps none. */
export function RestorePoints(props: { engine: BackupEngine; locale?: string; t: Translate }) {
  const { engine, t } = props;
  const { points, again } = usePoints(engine);
  const { line, stopped, use, make } = usePointRestore(engine, props.locale, t, again);
  if (points === null) return null;
  const remove = (point: RestorePoint) => void engine.removeRestorePoint(point.id).then(again);
  return (
    <>
      <ShRow
        label={t("panel.points.title")}
        description={points.length ? undefined : t("panel.points.empty")}
        after={
          <ShActionGroup
            compact
            actions={[
              {
                id: "make",
                icon: <ShIcon name="plus" />,
                label: t("panel.points.make"),
                onActivate: () => void make(),
              },
            ]}
          />
        }
      />
      {points.map((point) => (
        <ShRow
          key={point.id}
          label={whenLabel(point.createdAt, props.locale)}
          description={pointDetail(point, t)}
          action={{ label: t("panel.points.restore"), onActivate: () => void use(point) }}
          {...(point.made === "user" && {
            onSecondary: () => remove(point),
            secondaryLabel: t("panel.points.remove"),
          })}
        />
      ))}
      <PointAnswer
        line={line}
        stopped={stopped}
        t={t}
        onContinue={(point) => void use(point, true)}
      />
    </>
  );
}

/** What the last action on the points did, or the question it stopped on. */
function PointAnswer(props: {
  line: Line | null;
  stopped: RestorePoint | null;
  t: Translate;
  onContinue: (point: RestorePoint) => void;
}) {
  const { line, stopped } = props;
  if (stopped) return <NoRestorePoint t={props.t} onContinue={() => props.onContinue(stopped)} />;
  if (!line) return null;
  return <ShStatusLine state={line.ok ? "ok" : "warning"} label={line.text} />;
}

/** The restore point offered when the history could not be read, before it starts over. */
export function RecoveryOffer(props: { engine: BackupEngine; locale?: string; t: Translate }) {
  const { engine, t } = props;
  const { offer, noRestorePoint } = useStore(engine.recovery);
  if (!offer) return null;
  const answer = (restore: boolean, withoutRestorePoint = false) =>
    void engine.answerRecovery(restore, { withoutRestorePoint });
  return (
    <>
      <ShStatusLine
        state="warning"
        label={t("panel.recovery.title")}
        detail={t("panel.recovery.description", { date: whenLabel(offer.createdAt, props.locale) })}
      />
      {noRestorePoint ? (
        <NoRestorePoint t={t} onContinue={() => answer(true, true)} />
      ) : (
        <ShButton shape="wide" variant="primary" onActivate={() => answer(true)}>
          {t("panel.recovery.restore")}
        </ShButton>
      )}
      <ShButton shape="wide" onActivate={() => answer(false)}>
        {t("panel.recovery.start-over")}
      </ShButton>
    </>
  );
}
