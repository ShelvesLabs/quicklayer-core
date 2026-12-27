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
  ShSection,
  ShSegmented,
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
  MAX_PLAN_ITEMS,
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
  notSaved,
} from "./backup";
import type { PresentationKey } from "./catalogs";
import { CARD_MODES, type CardMode, type Display } from "./display";
import { useFileDialog } from "./file-dialog";
import type { HistoryFiles } from "./files";
import { HiddenGames } from "./hidden-games";
import { type Turn, useTalk } from "./history-talk";
import { useSettingsValues, useStore } from "./hooks";
import type { GameNames } from "./names";
import type { CardsReload } from "./overlay-root";
import { OpenFileIcon, SaveFileIcon } from "./panel-icons";
import { changedSwitches, Section } from "./sections";
import { IN } from "./theme";

type Translate = TranslateOf<PresentationKey>;

export type { HostUiPort };

/** What the panel needs from the engine: the read model, the privacy actions, the files and the
 *  restore points. */
export type PanelEngine = Pick<
  Engine,
  "state" | "setPaused" | "purge" | "exportFile" | "importText"
> &
  BackupEngine;

/** What the panel needs from the display state: the options read from the declared settings. */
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

const MODE: Record<CardMode, PresentationKey> = {
  stack: "panel.display.stack",
  list: "panel.display.list",
  grid: "panel.display.grid",
};

/** The declared field the mode choice draws, at the end of its section's title line. */
const MODE_FIELD = "cardMode";

/** The attribute that marks the element drawing one declared field. */
const SETTING_MARKER = "data-sh-setting";

// The choice shares the Cards header's line with the title and the chevron: its options take a
// narrower padding than other section headers give them, so all three fit beside the title in a
// Quick Access panel in every language, and the title is cut short rather than the line broken.
const HEADER = `${IN} .sh-collapsible__header:has([${SETTING_MARKER}="${MODE_FIELD}"])`;
const MODE_CSS = `${HEADER}{flex-wrap:nowrap}
${HEADER}>.sh-collapsible__main{min-width:0}
${HEADER} .sh-collapsible__title>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${HEADER}>.sh-collapsible__after{margin-inline-start:auto}
${HEADER} .sh-segmented__opt{padding:0 8px}`;

/** The cards' mode as a choice of three, as wide as its texts. */
function ModeChoice(props: { settings: PanelSettings; display: PanelDisplay; t: Translate }) {
  const { settings, t } = props;
  const { mode } = useStore(props.display.state).options;
  const choose = (next: CardMode) => {
    const result = settings.port.set(MODE_FIELD, next);
    if (result.status === "refused") settings.onRefused?.(MODE_FIELD, result.reason ?? "");
  };
  return (
    <span {...{ [SETTING_MARKER]: MODE_FIELD }}>
      <style>{MODE_CSS}</style>
      <ShSegmented
        ariaLabel={t("panel.display.label")}
        value={mode}
        options={CARD_MODES.map((value) => ({ value, label: t(MODE[value]) }))}
        disabled={!settings.writable}
        onChange={choose}
      />
    </span>
  );
}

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

/** A declared section's fields shown now, the mode choice left to the header. */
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
      {props.section.fields
        .filter((field) => field.id !== MODE_FIELD)
        .map((field) => (
          <Fragment key={field.id}>
            <ShDeclaredSetting
              field={field}
              port={settings.port}
              locale={locale}
              disabled={!settings.writable}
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
 *  away from their default. The one holding the mode puts the choice at the end of its header,
 *  where it is reached while closed too. A section down to one row draws it alone, without
 *  folding. */
export function DeclaredSection(props: {
  section: ShDeclaredSection;
  settings: PanelSettings;
  display: PanelDisplay;
  sections: ShSectionMemory;
  locale: string;
  t: Translate;
  /** The client's names for the hidden games. */
  names?: GameNames;
}) {
  const { settings, section } = props;
  const values = useSettingsValues(settings.port);
  const hasMode = section.fields.some((field) => field.id === MODE_FIELD);
  const fields = (
    <DeclaredFields section={section} settings={settings} locale={props.locale} t={props.t} />
  );
  if (section.fields.filter((field) => field.id !== MODE_FIELD).length === 1) return fields;
  return (
    <Section
      id={section.id}
      title={pickLocalizedText(section.label, props.locale)}
      sections={props.sections}
      initialOpen={section.id === CARDS}
      summary={changedSwitches(section.fields, values)}
      after={
        hasMode ? <ModeChoice settings={settings} display={props.display} t={props.t} /> : undefined
      }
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

const CSV_LIMIT_MB = 16;

function importText(outcome: Exclude<ImportOutcome, "no-restore-point">, t: Translate): string {
  if (typeof outcome === "string")
    return t(`panel.import.${outcome}`, { size: CSV_LIMIT_MB, count: MAX_PLAN_ITEMS });
  const { malformed } = outcome;
  const lines = [
    ...mergedLines(outcome, t),
    ...(malformed > 0 ? [t("panel.import.malformed", { count: malformed })] : []),
  ];
  return lines.join(t("explanation.separator"));
}

/** Saves the history to a file and reads one back, each through the picker, from one row. */
function HistoryFile(props: {
  engine: PanelEngine;
  files: HistoryFiles;
  ready: boolean;
  t: Translate;
}) {
  const { engine, files, t } = props;
  const picker = useFileDialog(files, t);
  const talk = useTalk(engine);
  const { question } = talk;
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
  const open = async () => {
    const turn = talk.begin();
    const answer = await picker.open(".json");
    if (!answer) return;
    if (answer.ok) await merge(answer.text);
    else turn.tell({ ok: false, text: answer.message, row: "file" });
  };
  const outcome = talk.toldIn("file");
  return (
    <>
      <ShRow
        label={t("panel.file.label")}
        description={t("panel.file.description")}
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
                label: t("panel.import.button"),
                disabled: !props.ready,
                onActivate: () => void open(),
              },
            ]}
          />
        }
      />
      {picker.inline}
      {question?.kind === "import-anyway" ? (
        <NoRestorePoint t={t} onContinue={() => void merge(question.text, true)} />
      ) : null}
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
}

/** The history's rules first, then the capture's switch, where it is kept, its file, the full
 *  backup, the restore points and, last and apart, the deletion. Closed, the header says how long
 *  it is kept. */
export function HistorySection(props: HistorySectionProps) {
  const { t, locale, rules } = props;
  const engine = useStore(props.engine.state);
  return (
    <Section
      id="history"
      title={rules ? pickLocalizedText(rules.section.label, locale) : t("panel.history.title")}
      sections={props.sections}
      summary={retentionText(engine.retentionDays, t)}
    >
      <ShSection note={t("panel.privacy.note")}>
        {rules ? <DeclaredFields {...rules} locale={locale} t={t} history={props.engine} /> : null}
        <PauseRow engine={props.engine} t={t} />
        <ShValueRow label={t("panel.storage.label")} value={storageText(engine, t)} />
        {props.files ? (
          <>
            <HistoryFile engine={props.engine} files={props.files} ready={engine.ready} t={t} />
            <BackupActions engine={props.engine} files={props.files} locale={locale} t={t} />
          </>
        ) : null}
        <RestorePoints engine={props.engine} locale={locale} t={t} />
        <PurgeControl engine={props.engine} name={props.name} t={t} />
      </ShSection>
    </Section>
  );
}
