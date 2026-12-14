// The panel's pieces every edition draws: the capture line, the statistics row, every declared
// setting (written through the edition's settings), the privacy actions and the history's file.
// Each edition assembles its panel from them; the cards never live there.
import {
  type HostUiPort,
  pickLocalizedText,
  ShButton,
  ShConfirm,
  type ShDeclaredSection,
  ShDeclaredSetting,
  ShNavRow,
  ShSection,
  ShSegmented,
  type ShSettingsDeclaration,
  type ShSettingsPort,
  type ShState,
  ShStatusLine,
  ShToggleRow,
  ShValueRow,
  useShConfirm,
  useShShownSections,
} from "@shelveslabs/ui";
import { Fragment, useEffect, useState } from "react";
import type {
  CaptureState,
  Engine,
  EngineState,
  ImportOutcome,
  LeaseState,
  Store,
  Translate as TranslateOf,
} from "../index";
import {
  BackupActions,
  type BackupEngine,
  NoRestorePoint,
  RecoveryOffer,
  RestorePoints,
} from "./backup";
import type { PresentationKey } from "./catalogs";
import { CARD_MODES, type CardMode, type Display } from "./display";
import { useFileDialog } from "./file-dialog";
import type { HistoryFiles } from "./files";
import { useStore } from "./hooks";
import type { CardsReload } from "./overlay-root";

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

interface SettingsProps {
  readonly settings: PanelSettings;
  readonly display: PanelDisplay;
  readonly locale: string;
  readonly t: Translate;
  /** The history whose size is shown beside how long it is kept; left out, no size. */
  readonly history?: Pick<Engine, "state">;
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

/** One manifest section, with only the fields shown now; the one holding the mode puts the
 *  choice at the end of its title line. */
function DeclaredSection(props: SettingsProps & { section: ShDeclaredSection }) {
  const { settings, section, locale } = props;
  const hasMode = section.fields.some((field) => field.id === MODE_FIELD);
  return (
    <ShSection
      title={pickLocalizedText(section.label, locale)}
      headerControl={
        hasMode ? <ModeChoice settings={settings} display={props.display} t={props.t} /> : undefined
      }
    >
      {section.fields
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
    </ShSection>
  );
}

/** Every declared setting, in the manifest's sections and order. A field that means nothing with
 *  the values chosen now is left out, and a section left with none goes too. */
export function DeclaredSettings(props: SettingsProps) {
  const { declaration, port } = props.settings;
  const sections = useShShownSections(declaration, port);
  return (
    <>
      {sections.map((section) => (
        <DeclaredSection key={section.id} {...props} section={section} />
      ))}
    </>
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
  const [kept, setKept] = useState(true);
  const purge = (withoutRestorePoint: boolean) =>
    void props.engine.purge({ withoutRestorePoint }).then(setKept);
  const confirm = {
    title: t("panel.delete.title", { name: props.name }),
    description: t("panel.delete.description"),
    confirmLabel: t("panel.delete.confirm"),
    cancelLabel: t("panel.delete.cancel"),
    destructive: true,
    onConfirm: () => {
      setInline(false);
      purge(false);
    },
    onCancel: () => setInline(false),
  };
  if (inline) return <ShConfirm {...confirm} />;
  return (
    <>
      <ShButton
        variant="danger"
        shape="wide"
        onActivate={() => openConfirm(confirm) || setInline(true)}
      >
        {t("panel.delete.button")}
      </ShButton>
      {kept ? null : <NoRestorePoint t={t} onContinue={() => purge(true)} />}
    </>
  );
}

function importText(outcome: Exclude<ImportOutcome, "no-restore-point">, t: Translate): string {
  if (outcome === "unreadable") return t("panel.import.unreadable");
  if (outcome === "read-only") return t("panel.import.read-only");
  const { sessions, daily, malformed } = outcome;
  const lines = [
    sessions + daily > 0 ? t("panel.import.added", { sessions, daily }) : t("panel.import.nothing"),
    ...(malformed > 0 ? [t("panel.import.malformed", { count: malformed })] : []),
  ];
  return lines.join(t("explanation.separator"));
}

/** Saves the history to a file and reads one back, each through the picker. */
function HistoryFile(props: {
  engine: PanelEngine;
  files: HistoryFiles;
  ready: boolean;
  t: Translate;
}) {
  const { engine, files, t } = props;
  const picker = useFileDialog(files, t);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
  // The file of an import that stopped for want of a restore point, kept for the user's answer.
  const [stopped, setStopped] = useState<string | null>(null);
  const save = async () => {
    const file = engine.exportFile();
    const line = file ? await picker.save(file, ".json") : null;
    if (line) setOutcome(line);
  };
  const merge = async (text: string, withoutRestorePoint = false) => {
    const result = await engine.importText(text, { withoutRestorePoint });
    if (result === "no-restore-point") {
      setOutcome(null);
      return setStopped(text);
    }
    setStopped(null);
    setOutcome({ ok: typeof result !== "string", text: importText(result, t) });
  };
  const open = async () => {
    const answer = await picker.open(".json");
    if (!answer) return;
    setStopped(null);
    return answer.ok ? merge(answer.text) : setOutcome({ ok: false, text: answer.message });
  };
  return (
    <>
      <ShButton shape="wide" disabled={!props.ready} onActivate={() => void save()}>
        {t("panel.export.button")}
      </ShButton>
      <ShButton shape="wide" disabled={!props.ready} onActivate={() => void open()}>
        {t("panel.import.button")}
      </ShButton>
      {picker.inline}
      {stopped === null ? null : (
        <NoRestorePoint t={t} onContinue={() => void merge(stopped, true)} />
      )}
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

/** How long the panel says the cards were drawn again. */
const RELOADED_FOR = 4000;

/** Draws the cards anew whenever the user asks, a failed drawing included. */
export function ReloadCards(props: { reload: CardsReload; t: Translate }) {
  const { t } = props;
  // Counts the presses, so each one keeps the line for its own while; 0 hides it.
  const [said, setSaid] = useState(0);
  useEffect(() => {
    if (said === 0) return;
    const timer = setTimeout(() => setSaid(0), RELOADED_FOR);
    return () => clearTimeout(timer);
  }, [said]);
  const reload = () => {
    props.reload.reload();
    setSaid((count) => count + 1);
  };
  return (
    <>
      <ShButton shape="wide" onActivate={reload}>
        {t("panel.cards.reload")}
      </ShButton>
      {said > 0 ? <ShStatusLine state="ok" label={t("panel.cards.reloaded")} /> : null}
    </>
  );
}

/** What the privacy section draws from. */
export interface PrivacySectionProps {
  /** The history and its actions. */
  readonly engine: PanelEngine;
  /** The product's name, in the delete confirmation. */
  readonly name: string;
  /** Absent where files cannot be saved or opened: no export, import or backup action is drawn. */
  readonly files?: HistoryFiles;
  /** The language dates are written in; the runtime's when left out. */
  readonly locale?: string;
  /** Translates the views' keys. */
  readonly t: Translate;
}

/** Pause, where the history is kept, the history's file, the full backup, the restore points and
 *  the deletion. */
export function PrivacySection(props: PrivacySectionProps) {
  const { t, locale } = props;
  const engine = useStore(props.engine.state);
  return (
    <ShSection title={t("panel.privacy.title")} note={t("panel.privacy.note")}>
      <RecoveryOffer engine={props.engine} locale={locale} t={t} />
      <ShToggleRow
        label={t("panel.pause.label")}
        description={t("panel.pause.description")}
        checked={engine.paused}
        onChange={(paused) => void props.engine.setPaused(paused)}
      />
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
  );
}
