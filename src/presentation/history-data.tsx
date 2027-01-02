// What keeps the history's data in order, in the page of the statistics or in the panel's History:
// the full backup, the history's own file, the restore points, the pages that put sessions right
// and, last and apart, the deletion.
import {
  ShButton,
  ShColumns,
  ShConfirm,
  ShNavRow,
  ShRow,
  ShStatusLine,
  useShConfirm,
} from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import type { Engine, EngineState, ImportOutcome, Translate as TranslateOf } from "../index";
import {
  BackupActions,
  type BackupEngine,
  failed,
  mergedLines,
  NoRestorePoint,
  notSaved,
  ownRefusal,
  RestorePoints,
  usePoints,
} from "./backup";
import type { PresentationKey } from "./catalogs";
import { DataCard } from "./data-card";
import { useFileDialog } from "./file-dialog";
import type { HistoryFiles } from "./files";
import { type Turn, useTalk } from "./history-talk";
import { useStore } from "./hooks";
import { OpenFileIcon, SaveFileIcon } from "./panel-icons";

type Translate = TranslateOf<PresentationKey>;

/** What the history's data needs from the engine. */
export type HistoryDataEngine = Pick<
  Engine,
  "state" | "purge" | "exportFile" | "importText" | "previewText"
> &
  BackupEngine;

/** What the history's data draws from. */
export interface HistoryDataProps {
  readonly engine: HistoryDataEngine;
  /** The product's name, in the question of the deletion. */
  readonly name: string;
  /** Absent where files cannot be saved or opened: no backup and no export is drawn. */
  readonly files?: HistoryFiles;
  /** Opens the import that also reads other programs; without it importing reads QuickLayer's own
   *  file at once. */
  readonly openImport?: () => void;
  /** Opens the changes the user made; no row without it. */
  readonly openChanges?: () => void;
  /** Opens the short sessions to delete together; no row without it. */
  readonly openShortSessions?: () => void;
  readonly locale: string;
  readonly t: Translate;
}

/** A size as people read it: whole kilobytes below a megabyte, megabytes with one decimal from
 *  there. */
export function sizeText(bytes: number, locale: string): string {
  const mega = bytes >= 1_000_000;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: mega ? "megabyte" : "kilobyte",
    maximumFractionDigits: mega ? 1 : 0,
  }).format(mega ? bytes / 1_000_000 : Math.max(1, Math.round(bytes / 1_000)));
}

/** Where the history is saved. */
export function storageText(state: EngineState, t: Translate): string {
  if (state.storeStatus === "read-only") return t("panel.storage.read-only");
  return t(state.storage === "persistent" ? "panel.storage.persistent" : "panel.storage.memory");
}

/** The deletion of the whole history, after a question. */
function PurgeControl(props: { engine: HistoryDataEngine; name: string; t: Translate }) {
  const { t } = props;
  const openConfirm = useShConfirm();
  const [inline, setInline] = useState(false);
  const talk = useTalk(props.engine);
  const hasPoints = usePoints(props.engine).points !== null;
  const purge = (withoutRestorePoint: boolean) => {
    const turn = talk.begin();
    const deleting = props.engine.purge({ withoutRestorePoint });
    return turn.answer(deleting, { ...failed(t), row: "delete" }, (deleted) => {
      if (deleted || turn.ask({ kind: "delete-anyway" })) return;
      turn.tell({ ...notSaved(t), row: "delete" });
    });
  };
  const ask = () => {
    talk.begin();
    if (!openConfirm(confirm)) setInline(true);
  };
  const confirm = {
    title: t("panel.delete.title", { name: props.name }),
    description: t(hasPoints ? "panel.delete.description-points" : "panel.delete.description"),
    confirmLabel: t("panel.delete.confirm"),
    cancelLabel: t("panel.delete.cancel"),
    destructive: true,
    onConfirm: () => {
      setInline(false);
      void purge(false);
    },
    onCancel: () => setInline(false),
  };
  const line = talk.toldIn("delete");
  if (inline) return <ShConfirm {...confirm} />;
  return (
    <>
      <ShRow
        label={t("panel.delete.button")}
        description={t(hasPoints ? "panel.delete.row-points" : "panel.delete.row")}
        after={
          <ShButton variant="danger" ariaLabel={t("panel.delete.button")} onActivate={ask}>
            {t("panel.delete.confirm")}
          </ShButton>
        }
      />
      {talk.question?.kind === "delete-anyway" ? (
        <NoRestorePoint t={t} onContinue={() => void purge(true)} />
      ) : null}
      {line ? <ShStatusLine state="warning" label={line.text} /> : null}
    </>
  );
}

function importText(outcome: Exclude<ImportOutcome, "no-restore-point">, t: Translate): string {
  if (typeof outcome === "string") return ownRefusal(outcome, t);
  const { malformed } = outcome;
  const lines = [
    ...mergedLines(outcome, t),
    ...(malformed > 0 ? [t("panel.import.malformed", { count: malformed })] : []),
  ];
  return lines.join(t("explanation.separator"));
}

/** The sessions kept here that importing the file would delete for good. */
function removedBy(engine: Pick<Engine, "previewText">, text: string): number {
  const preview = engine.previewText(text);
  return typeof preview === "string" ? 0 : (preview.removed ?? 0);
}

/** The import's open question: whether to bring a file that deletes sessions kept here, or to go
 *  on without a restore point. */
function ImportQuestion(props: {
  talk: ReturnType<typeof useTalk>;
  merge: (text: string, withoutRestorePoint?: boolean) => Promise<void>;
  t: Translate;
}) {
  const { talk, merge, t } = props;
  const { question } = talk;
  if (question?.kind === "import-anyway")
    return <NoRestorePoint t={t} onContinue={() => void merge(question.text, true)} />;
  if (question?.kind !== "import-removing") return null;
  return (
    <>
      <ShStatusLine
        state="warning"
        label={t("panel.import.removes", { count: question.removed })}
      />
      <ShButton shape="wide" variant="primary" onActivate={() => void merge(question.text)}>
        {t("panel.import.confirm")}
      </ShButton>
      <ShButton shape="wide" onActivate={() => void talk.begin()}>
        {t("panel.import.cancel")}
      </ShButton>
    </>
  );
}

interface HistoryFileProps {
  engine: HistoryDataEngine;
  files: HistoryFiles;
  openImport?: () => void;
  t: Translate;
}

/** The history saved to a file and one read back, each through the picker. A file that deletes
 *  sessions kept here is imported only after the user says so. */
function useHistoryFile({ engine, files, t }: HistoryFileProps) {
  const picker = useFileDialog(files, t);
  const talk = useTalk(engine);
  const save = async () => {
    const turn = talk.begin();
    const file = engine.exportFile();
    const line = file ? await picker.save(file, ".json") : null;
    if (line) turn.tell({ ...line, row: "file" });
  };
  const merged = (turn: Turn, text: string, result: ImportOutcome) => {
    if (result !== "no-restore-point")
      return turn.tell({
        ok: typeof result !== "string",
        text: importText(result, t),
        row: "file",
      });
    if (!turn.ask({ kind: "import-anyway", text })) turn.tell({ ...notSaved(t), row: "file" });
  };
  const merge = (text: string, withoutRestorePoint = false) => {
    const turn = talk.begin();
    const importing = engine.importText(text, { withoutRestorePoint });
    return turn.answer(importing, { ...failed(t), row: "file" }, (result) =>
      merged(turn, text, result),
    );
  };
  const read = (turn: Turn, text: string) => {
    const removed = removedBy(engine, text);
    if (removed === 0) return merge(text);
    turn.ask({ kind: "import-removing", text, removed });
  };
  const open = async () => {
    const turn = talk.begin();
    const answer = await picker.open(".json");
    if (!answer) return;
    if (answer.ok) await read(turn, answer.text);
    else turn.tell({ ok: false, text: answer.message, row: "file" });
  };
  return { inline: picker.inline, talk, save, open, merge };
}

function FileOutcome({ talk }: { talk: ReturnType<typeof useTalk> }) {
  const outcome = talk.toldIn("file");
  return outcome && <ShStatusLine state={outcome.ok ? "ok" : "warning"} label={outcome.text} />;
}

/** With the import's page, reading a file is that page's. */
function HistoryFile(props: HistoryFileProps) {
  const { engine, openImport, t } = props;
  const { inline, talk, save, open, merge } = useHistoryFile(props);
  const { ready } = useStore(engine.state);
  const asking = talk.question?.kind === "import-removing";
  return (
    <DataCard
      title={t("panel.file.title")}
      text={t(openImport ? "panel.file.description-programs" : "panel.file.description")}
    >
      <ShButton
        shape="wide"
        icon={<SaveFileIcon />}
        disabled={!ready}
        onActivate={() => void save()}
      >
        {t("panel.export.button")}
      </ShButton>
      <ShButton
        shape="wide"
        icon={<OpenFileIcon />}
        disabled={!ready || asking}
        onActivate={openImport ?? (() => void open())}
      >
        {t("panel.import.button")}
      </ShButton>
      {inline}
      <ImportQuestion talk={talk} merge={merge} t={t} />
      <FileOutcome talk={talk} />
    </DataCard>
  );
}

/** The import alone, where there is no file to save. */
function ImportCard({ onOpen, t }: { onOpen: () => void; t: Translate }) {
  return (
    <DataCard title={t("import.title")} text={t("import.entry")}>
      <ShButton shape="wide" icon={<OpenFileIcon />} onActivate={onOpen}>
        {t("panel.import.button")}
      </ShButton>
    </DataCard>
  );
}

/** The ways into the pages that put sessions right. */
function FixCard({ openChanges, openShortSessions, t }: HistoryDataProps) {
  if (!openChanges && !openShortSessions) return null;
  return (
    <DataCard title={t("panel.fix.title")} text={t("panel.fix.description")}>
      {openChanges ? (
        <ShNavRow
          label={t("stats.changes.title")}
          description={t("stats.changes.open")}
          onActivate={openChanges}
        />
      ) : null}
      {openShortSessions ? (
        <ShNavRow
          label={t("stats.short.title")}
          description={t("panel.history.short")}
          onActivate={openShortSessions}
        />
      ) : null}
    </DataCard>
  );
}

/** What goes in and out of the history; nothing where the edition offers neither. */
function inAndOut(props: HistoryDataProps): ReactNode {
  const { engine, files, openImport, locale, t } = props;
  if (!files) return openImport ? <ImportCard onOpen={openImport} t={t} /> : null;
  return (
    <>
      <BackupActions engine={engine} files={files} locale={locale} t={t} />
      <HistoryFile engine={engine} files={files} openImport={openImport} t={t} />
    </>
  );
}

/** Everything that keeps the history's data in order, as far as the edition offers it. */
export function HistoryData(props: HistoryDataProps) {
  const { engine, locale, t } = props;
  const files = inAndOut(props);
  const kept = (
    <>
      <RestorePoints engine={engine} locale={locale} t={t} />
      <FixCard {...props} />
    </>
  );
  return (
    <>
      <ShColumns left={files ?? kept} right={files ? kept : undefined} />
      <PurgeControl engine={engine} name={props.name} t={t} />
    </>
  );
}
