// The panel's pieces: the capture line, the statistics row, the declared settings in sections that
// fold (written through the edition's settings) and the history with its rules, its files, its
// restore points and its deletion. `PanelContent` puts them together; the cards never live there.
import {
  type HostUiPort,
  pickLocalizedText,
  ShActionGroup,
  ShButton,
  ShConfirm,
  type ShDeclaredSection,
  ShDeclaredSetting,
  ShIcon,
  ShNavRow,
  ShRow,
  type ShSectionMemory,
  type ShSettingsDeclaration,
  type ShSettingsPort,
  type ShState,
  ShStatusLine,
  ShToggleRow,
  ShValueRow,
  useShConfirm,
} from "@shelveslabs/ui";
import { Fragment, useState } from "react";
import {
  type CaptureState,
  type Engine,
  type EngineState,
  type ImportOutcome,
  KEEP_ALL_DAYS,
  type LeaseState,
  type Store,
  type Translate as TranslateOf,
} from "../index";
import {
  BackupActions,
  type BackupEngine,
  failed,
  NoRestorePoint,
  RestorePoints,
  mergedLines,
  ownRefusal,
  notSaved,
} from "./backup";
import type { PresentationKey } from "./catalogs";
import type { Display } from "./display";
import { useFileDialog } from "./file-dialog";
import type { HistoryFiles } from "./files";
import { HiddenGames } from "./hidden-games";
import { type Turn, useTalk } from "./history-talk";
import { useSettingsValues, useStore } from "./hooks";
import type { GameNames } from "./names";
import type { CardsReload } from "./overlay-root";
import { OpenFileIcon, SaveFileIcon } from "./panel-icons";
import { changedSwitches, Section } from "./sections";

type Translate = TranslateOf<PresentationKey>;

export type { HostUiPort };

/** What the panel needs from the engine: the read model, the privacy actions, the files and the
 *  restore points. */
export type PanelEngine = Pick<
  Engine,
  "state" | "setPaused" | "purge" | "exportFile" | "importText" | "previewText"
> &
  BackupEngine;

/** The display options an edition may hand the panel. */
export type PanelDisplay = Pick<Display, "state">;

/** The declared settings the panel draws: the declaration and the edition's settings. */
export interface PanelSettings {
  /** What the settings are. */
  readonly declaration: ShSettingsDeclaration;
  /** Read, observe and write; the edition checks and stores. */
  readonly port: ShSettingsPort;
  /** False where the settings cannot be written: every field is drawn disabled. */
  readonly writable: boolean;
  /** Called with the setting's id and why when a change was refused. */
  readonly onRefused?: (id: string, reason: string) => void;
}

const CAPTURE: Record<CaptureState, { state: ShState; key: PresentationKey }> = {
  starting: { state: "off", key: "panel.capture.starting" },
  running: { state: "ok", key: "panel.capture.running" },
  paused: { state: "off", key: "panel.capture.paused" },
  unavailable: { state: "warning", key: "panel.capture.unavailable" },
};

/** The declared field after which the history's size is shown. */
const SIZE_AFTER = "retentionDays";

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

function HistorySize(props: { history: Pick<Engine, "state">; locale: string; t: Translate }) {
  const { historyBytes } = useStore(props.history.state);
  if (historyBytes <= 0) return null;
  return (
    <ShValueRow label={props.t("panel.size.label")} value={sizeText(historyBytes, props.locale)} />
  );
}

/** The declared field whose two options sit on its row; the others keep their menu. */
const LOOK_FIELD = "appearance";

/** A declared section's fields shown now. */
function DeclaredFields(props: {
  section: ShDeclaredSection;
  settings: PanelSettings;
  locale: string;
  t: Translate;
  /** The history whose size is shown beside how long it is kept. */
  history?: Pick<Engine, "state">;
}) {
  const { settings, locale } = props;
  return (
    <>
      {props.section.fields.map((field) => (
        <Fragment key={field.id}>
          <ShDeclaredSetting
            field={field}
            port={settings.port}
            locale={locale}
            disabled={!settings.writable}
            presentation={field.id === LOOK_FIELD ? "auto" : undefined}
            onRefused={settings.onRefused}
          />
          {field.id === SIZE_AFTER && props.history ? (
            <HistorySize history={props.history} locale={locale} t={props.t} />
          ) : null}
        </Fragment>
      ))}
    </>
  );
}

/** The cards' section, which starts open and lists the hidden games. */
const CARDS = "cards";

/** One manifest section that folds, with only the fields shown now; closed, it counts its switches
 *  away from their default. A section down to one row draws it alone, without folding. */
export function DeclaredSection(props: {
  section: ShDeclaredSection;
  settings: PanelSettings;
  sections: ShSectionMemory;
  locale: string;
  t: Translate;
  /** The client's names for the hidden games. */
  names?: GameNames;
}) {
  const { settings, section } = props;
  const values = useSettingsValues(settings.port);
  const fields = (
    <DeclaredFields section={section} settings={settings} locale={props.locale} t={props.t} />
  );
  if (section.fields.length === 1) return fields;
  return (
    <Section
      id={section.id}
      title={pickLocalizedText(section.label, props.locale)}
      sections={props.sections}
      initialOpen={section.id === CARDS}
      summary={changedSwitches(section.fields, values)}
    >
      {fields}
      {section.id === CARDS ? (
        <HiddenGames settings={settings} names={props.names} t={props.t} />
      ) : null}
    </Section>
  );
}

function storageText(state: EngineState, t: Translate): string {
  if (state.storeStatus === "read-only") return t("panel.storage.read-only");
  return t(state.storage === "persistent" ? "panel.storage.persistent" : "panel.storage.memory");
}

function captureDetail(state: EngineState, t: Translate): string {
  if (state.capture === "unavailable") return t("panel.capture.unavailable-detail");
  return t("panel.capture.sessions", { count: state.sessions30 });
}

function PurgeControl(props: { engine: PanelEngine; name: string; t: Translate }) {
  const { t } = props;
  const openConfirm = useShConfirm();
  const [inline, setInline] = useState(false);
  const talk = useTalk(props.engine);
  const purge = (withoutRestorePoint: boolean) => {
    const turn = talk.begin();
    const deleting = props.engine.purge({ withoutRestorePoint });
    return turn.answer(deleting, { ...failed(t), row: "file" }, (deleted) => {
      if (deleted || turn.ask({ kind: "delete-anyway" })) return;
      turn.tell({ ...notSaved(t), row: "file" });
    });
  };
  const ask = () => {
    talk.begin();
    if (!openConfirm(confirm)) setInline(true);
  };
  const confirm = {
    title: t("panel.delete.title", { name: props.name }),
    description: t("panel.delete.description"),
    confirmLabel: t("panel.delete.confirm"),
    cancelLabel: t("panel.delete.cancel"),
    destructive: true,
    onConfirm: () => {
      setInline(false);
      void purge(false);
    },
    onCancel: () => setInline(false),
  };
  if (inline) return <ShConfirm {...confirm} />;
  return (
    <>
      <ShButton variant="danger" shape="wide" onActivate={ask}>
        {t("panel.delete.button")}
      </ShButton>
      {talk.question?.kind === "delete-anyway" ? (
        <NoRestorePoint t={t} onContinue={() => void purge(true)} />
      ) : null}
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

/** The file row's texts: where the edition opens the import's page, that page also reads other
 *  programs' play history, and the row says so. */
function fileKeys(openImport?: () => void): Record<"description" | "open", PresentationKey> {
  return openImport
    ? { description: "panel.file.description-programs", open: "panel.import.button-programs" }
    : { description: "panel.file.description", open: "panel.import.button" };
}

/** Saves the history to a file and reads one back, each through the picker, from one row. A file
 *  that deletes sessions kept here is imported only after the user says so. Where the edition
 *  opens the import's page, reading one is that page's. */
function HistoryFile(props: {
  engine: PanelEngine;
  files: HistoryFiles;
  ready: boolean;
  openImport?: () => void;
  t: Translate;
}) {
  const { engine, files, openImport, t } = props;
  const picker = useFileDialog(files, t);
  const talk = useTalk(engine);
  const asking = talk.question?.kind === "import-removing";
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
  const outcome = talk.toldIn("file");
  const keys = fileKeys(openImport);
  return (
    <>
      <ShRow
        label={t("panel.file.label")}
        description={t(keys.description)}
        after={
          <ShActionGroup
            compact
            actions={[
              {
                id: "save",
                icon: <SaveFileIcon />,
                label: t("panel.export.button"),
                disabled: !props.ready,
                onActivate: () => void save(),
              },
              {
                id: "open",
                icon: <OpenFileIcon />,
                label: t(keys.open),
                disabled: !props.ready || asking,
                onActivate: openImport ?? (() => void open()),
              },
            ]}
          />
        }
      />
      {picker.inline}
      <ImportQuestion talk={talk} merge={merge} t={t} />
      {outcome ? <ShStatusLine state={outcome.ok ? "ok" : "warning"} label={outcome.text} /> : null}
    </>
  );
}

/** The capture's state, with the sessions of the last 30 days. */
export function CaptureStatus(props: { engine: Pick<Engine, "state">; t: Translate }) {
  const { t } = props;
  const engine = useStore(props.engine.state);
  const capture = CAPTURE[engine.capture];
  return (
    <ShStatusLine state={capture.state} label={t(capture.key)} detail={captureDetail(engine, t)} />
  );
}

/** Says another edition records play here, while this one draws its history; nothing otherwise. */
export function LeaseStatus(props: {
  lease: Store<{ readonly state: LeaseState | null }>;
  t: Translate;
}) {
  const { t } = props;
  const lease = useStore(props.lease).state;
  if (!lease || lease.held) return null;
  return (
    <ShStatusLine
      state="off"
      label={t("panel.lease.other")}
      detail={t("panel.lease.other-detail")}
    />
  );
}

/** The row that opens the statistics page. */
export function StatsRow(props: { t: Translate; onOpen: () => void }) {
  const { t } = props;
  return (
    <ShNavRow
      label={t("panel.stats.title")}
      description={t("panel.stats.subtitle")}
      onActivate={props.onOpen}
    />
  );
}

/** Draws the cards anew whenever the user asks, a failed drawing included. */
export function ReloadCards(props: { reload: CardsReload; t: Translate }) {
  return (
    <ShButton
      shape="wide"
      icon={<ShIcon name="refresh" />}
      onActivate={() => props.reload.reload()}
    >
      {props.t("panel.cards.reload")}
    </ShButton>
  );
}

/** The retention as the closed History header says it: days, whole years, or everything. */
export function retentionText(days: number, t: Translate): string {
  if (days >= KEEP_ALL_DAYS) return t("panel.history.all");
  if (days % 365 === 0) return t("panel.history.years", { count: days / 365 });
  return t("panel.history.days", { count: days });
}

/** The capture's switch: on while it records new sessions, off while capture is paused. */
export function PauseRow(props: { engine: Pick<Engine, "state" | "setPaused">; t: Translate }) {
  const { t } = props;
  const { paused } = useStore(props.engine.state);
  return (
    <ShToggleRow
      label={t("panel.capture.label")}
      description={t("panel.capture.description")}
      checked={!paused}
      onChange={(on) => void props.engine.setPaused(!on)}
    />
  );
}

/** What the History section draws from. */
export interface HistorySectionProps {
  /** The history and its actions. */
  readonly engine: PanelEngine;
  /** The product's name, in the delete confirmation. */
  readonly name: string;
  /** Which sections are open. */
  readonly sections: ShSectionMemory;
  /** The declared history rules and the settings they are written through; without them the
   *  section starts at the capture's switch. */
  readonly rules?: { readonly section: ShDeclaredSection; readonly settings: PanelSettings };
  /** Absent where files cannot be saved or opened: no export, import or backup action is drawn. */
  readonly files?: HistoryFiles;
  /** The language dates are written in. */
  readonly locale: string;
  /** Translates the views' keys. */
  readonly t: Translate;
  /**
   * Opens the list of the changes the user made to sessions; no row without it.
   * @since 0.3.0
   */
  readonly openChanges?: () => void;
  /**
   * Opens the page that finds short sessions and deletes them together; no row without it.
   * @since 0.3.0
   */
  readonly openShortSessions?: () => void;
  /**
   * Opens the page that imports a history, shown before anything is stored; without it "Import
   * history" reads QuickLayer's own file at once.
   * @since 0.3.0
   */
  readonly openImport?: () => void;
}

type Opens = Pick<HistorySectionProps, "openChanges" | "openShortSessions" | "openImport" | "t">;

/** The rows that open what changes sessions, each only where the edition opens it. */
function ChangeRows({ openChanges, openShortSessions, openImport, t }: Opens) {
  return (
    <>
      {openImport ? (
        <ShNavRow
          label={t("import.title")}
          description={t("import.entry")}
          onActivate={openImport}
        />
      ) : null}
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
    </>
  );
}

/** The changes to sessions that stopped applying since the engine started, when there are any. */
function LostChanges(props: { count?: number; name: string; t: Translate }) {
  const { count, name, t } = props;
  if (!count) return null;
  return <ShStatusLine state="warning" label={t("panel.history.orphaned", { count, name })} />;
}

/** The history's rules first, then the capture's switch, where it is kept, its file, the full
 *  backup, the pages that change sessions, the restore points and, last and apart, the deletion.
 *  Closed, the header says how long it is kept. */
export function HistorySection(props: HistorySectionProps) {
  const { t, locale, rules } = props;
  const engine = useStore(props.engine.state);
  return (
    <Section
      id="history"
      title={rules ? pickLocalizedText(rules.section.label, locale) : t("panel.history.title")}
      sections={props.sections}
      summary={retentionText(engine.retentionDays, t)}
      note={t("panel.privacy.note")}
    >
      {rules ? <DeclaredFields {...rules} locale={locale} t={t} history={props.engine} /> : null}
      <PauseRow engine={props.engine} t={t} />
      <ShValueRow label={t("panel.storage.label")} value={storageText(engine, t)} />
      {props.files ? (
        <>
          <HistoryFile
            engine={props.engine}
            files={props.files}
            ready={engine.ready}
            openImport={props.openImport}
            t={t}
          />
          <BackupActions engine={props.engine} files={props.files} locale={locale} t={t} />
        </>
      ) : null}
      <ChangeRows
        openImport={props.files ? undefined : props.openImport}
        openChanges={props.openChanges}
        openShortSessions={props.openShortSessions}
        t={t}
      />
      <LostChanges count={engine.orphanedRevisions} name={props.name} t={t} />
      <RestorePoints engine={props.engine} locale={locale} t={t} />
      <PurgeControl engine={props.engine} name={props.name} t={t} />
    </Section>
  );
}
