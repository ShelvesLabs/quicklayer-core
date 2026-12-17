// The full backup and the restore points in the History section. The backup is made before the
// press, so its button says at once whether there is one to save.
import { ShActionGroup, ShButton, ShIcon, ShRow, ShStatusLine, ShToggleRow } from "@shelveslabs/ui";
import { useEffect, useState } from "react";
import type {
  BackupFile,
  BackupPreview,
  Engine,
  PointOutcome,
  RestoreOutcome,
  RestorePoint,
  Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { useFileDialog } from "./file-dialog";
import type { HistoryFiles } from "./files";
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

function restoreText(outcome: Exclude<RestoreOutcome, "no-restore-point">, t: Translate): Line {
  if (typeof outcome === "string") return { ok: false, text: t(`panel.restore.${outcome}`) };
  const { sessions, daily } = outcome;
  const added = sessions + daily > 0;
  const lines = [
    added ? t("panel.import.added", { sessions, daily }) : t("panel.import.nothing"),
    ...(outcome.settings ? [t("panel.restore.settings-done")] : []),
  ];
  return { ok: true, text: lines.join(t("explanation.separator")) };
}

interface Pending {
  readonly text: string;
  readonly preview: BackupPreview;
}

/** A restore that stopped for want of a restore point, kept for the user's answer. */
interface Stopped {
  readonly text: string;
  readonly settings: boolean;
}

function RestoreChoice(props: {
  pending: Pending;
  locale?: string;
  t: Translate;
  onRestore: (settings: boolean) => void;
  onCancel: () => void;
}) {
  const { pending, t } = props;
  const [settings, setSettings] = useState(false);
  const { preview } = pending;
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
      {preview.settings ? (
        <ShToggleRow
          label={t("panel.restore.settings")}
          checked={settings}
          onChange={setSettings}
        />
      ) : null}
      <ShButton shape="wide" variant="primary" onActivate={() => props.onRestore(settings)}>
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
function useRestore(engine: BackupEngine, t: Translate, setLine: (line: Line | null) => void) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const preview = async (text: string) => {
    setStopped(null);
    const found = await engine.previewImport(text);
    if (typeof found === "string") return setLine({ ok: false, text: t(`panel.restore.${found}`) });
    setLine(null);
    setPending({ text, preview: found });
  };
  const run = (asked: Stopped, withoutRestorePoint = false) =>
    void engine.restoreBackup(asked.text, { ...asked, withoutRestorePoint }).then((outcome) => {
      if (outcome === "no-restore-point") return setStopped(asked);
      setStopped(null);
      setLine(restoreText(outcome, t));
    });
  const restore = (settings: boolean) => {
    setPending(null);
    run({ text: pending?.text ?? "", settings });
  };
  return { pending, stopped, preview, restore, run, cancel: () => setPending(null) };
}

/** The restore's open question: what the backup brings back, or whether to go on without a
 *  restore point. */
function RestoreQuestion(props: {
  restore: ReturnType<typeof useRestore>;
  locale?: string;
  t: Translate;
}) {
  const { pending, stopped, restore, run, cancel } = props.restore;
  if (stopped) return <NoRestorePoint t={props.t} onContinue={() => run(stopped, true)} />;
  if (!pending) return null;
  return (
    <RestoreChoice
      pending={pending}
      locale={props.locale}
      t={props.t}
      onRestore={restore}
      onCancel={cancel}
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
  const file = useBackup(engine);
  const [line, setLine] = useState<Line | null>(null);
  const restore = useRestore(engine, t, setLine);
  const picker = useFileDialog(files, t);
  const save = async () => {
    const line = file?.ok ? await picker.save(file, ".slvault") : null;
    if (line) setLine(line);
  };
  const open = async () => {
    const answer = await picker.open(".slvault");
    if (!answer) return;
    return answer.ok ? restore.preview(answer.text) : setLine({ ok: false, text: answer.message });
  };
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
                disabled: restore.pending !== null,
                onActivate: () => void open(),
              },
            ]}
          />
        }
      />
      {refusal ? <ShStatusLine state="warning" label={refusal} /> : null}
      {picker.inline}
      <RestoreQuestion restore={restore} locale={props.locale} t={t} />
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
  const [line, setLine] = useState<Line | null>(null);
  const [stopped, setStopped] = useState<RestorePoint | null>(null);
  const answered = (point: RestorePoint, outcome: PointOutcome) => {
    const date = whenLabel(point.createdAt, locale);
    setStopped(outcome === "no-restore-point" ? point : null);
    setLine(outcome === "no-restore-point" ? null : usedText(outcome, date, t));
    again();
  };
  const use = (point: RestorePoint, withoutRestorePoint = false) =>
    void engine
      .useRestorePoint(point.id, { withoutRestorePoint })
      .then((outcome) => answered(point, outcome));
  return { line, setLine, stopped, use };
}

/** The restore points the edition keeps, newest first, under their title with the button that
 *  makes one: each can bring the history back, and the ones the user made can be removed. Nothing
 *  is drawn where the edition keeps none. */
export function RestorePoints(props: { engine: BackupEngine; locale?: string; t: Translate }) {
  const { engine, t } = props;
  const { points, again } = usePoints(engine);
  const { line, setLine, stopped, use } = usePointRestore(engine, props.locale, t, again);
  if (points === null) return null;
  const make = () =>
    void engine.makeRestorePoint().then((made) => {
      setLine(made ? null : { ok: false, text: t("panel.points.failed") });
      again();
    });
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
                onActivate: make,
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
          action={{ label: t("panel.points.restore"), onActivate: () => use(point) }}
          {...(point.made === "user" && {
            onSecondary: () => remove(point),
            secondaryLabel: t("panel.points.remove"),
          })}
        />
      ))}
      <PointAnswer line={line} stopped={stopped} t={t} onContinue={(point) => use(point, true)} />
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
