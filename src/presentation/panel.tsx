// The panel's pieces: the capture line, the statistics row, the declared settings in sections that
// fold (written through the edition's settings) and the history with its rules and the way to its
// data. `PanelContent` puts them together; the cards never live there.
import {
  type HostUiPort,
  pickLocalizedText,
  ShButton,
  type ShDeclaredField,
  type ShDeclaredSection,
  ShDeclaredSetting,
  ShIcon,
  ShNavRow,
  type ShSectionMemory,
  type ShSettingsDeclaration,
  type ShSettingsPort,
  type ShState,
  ShStatusLine,
  ShToggleRow,
} from "@shelveslabs/ui";
import type { ReactNode } from "react";
import {
  type CaptureState,
  createStore,
  type Engine,
  type EngineState,
  isInUse,
  KEEP_ALL_DAYS,
  type LeaseState,
  type Store,
  type Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";
import type { Display } from "./display";
import type { HistoryFiles } from "./files";
import { HiddenGames } from "./hidden-games";
import { HistoryData, type HistoryDataEngine, sizeText } from "./history-data";
import { useSettingsValues, useStore } from "./hooks";
import { LandOnReturn, type PanelReturn } from "./land";
import type { GameNames } from "./names";
import type { CardsReload } from "./overlay-root";
import { changedSwitches, Section } from "./sections";

type Translate = TranslateOf<PresentationKey>;

export type { HostUiPort };

/** What the panel needs from the engine: the read model, the privacy actions, the files and the
 *  restore points. */
export type PanelEngine = Pick<Engine, "state" | "setPaused"> & HistoryDataEngine;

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

const SHOWN_AT_ONCE = ["cardMode", "appearance"];

/** Declared fields, each written through the edition's settings. */
export function DeclaredFields(props: {
  fields: readonly ShDeclaredField[];
  settings: PanelSettings;
  locale: string;
}) {
  const { settings, locale } = props;
  return (
    <>
      {props.fields.map((field) => (
        <ShDeclaredSetting
          key={field.id}
          field={field}
          port={settings.port}
          locale={locale}
          disabled={!settings.writable}
          presentation={SHOWN_AT_ONCE.includes(field.id) ? "inline" : undefined}
          onRefused={settings.onRefused}
        />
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
  /**
   * Drawn after the fields while the section folds.
   * @since 0.3.0
   */
  children?: ReactNode;
}) {
  const { settings, section } = props;
  const values = useSettingsValues(settings.port);
  const fields = (
    <DeclaredFields fields={section.fields} settings={settings} locale={props.locale} />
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
      {props.children}
    </Section>
  );
}

function captureDetail(state: EngineState, t: Translate): string {
  if (state.capture === "unavailable") return t("panel.capture.unavailable-detail");
  return t("panel.capture.sessions", { count: state.sessions30 });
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

/** Says another edition records play here, or is the one in use; nothing otherwise. */
export function LeaseStatus(props: {
  lease: Store<{ readonly state: LeaseState | null }>;
  t: Translate;
}) {
  const { t } = props;
  const lease = useStore(props.lease).state;
  const inUse = isInUse(lease);
  if (!lease || (lease.held && inUse)) return null;
  return (
    <ShStatusLine
      state="off"
      label={t("panel.lease.other")}
      detail={t(inUse ? "panel.lease.until-detail" : "panel.lease.other-detail")}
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
   * Opens the page that keeps the history's data in order; without it the section does here what
   * that page does.
   * @since 0.3.0
   */
  readonly openData?: () => void;
  /**
   * Takes the focus back to the row that opened that page.
   * @since 0.3.0
   */
  readonly back?: PanelReturn;
}

const STAYS: PanelReturn = /* @__PURE__ */ createStore({ row: null });

type DataProps = Pick<HistorySectionProps, "engine" | "name" | "files" | "locale" | "t">;

/** The row that opens the page of the history's data, with the history's size. */
function DataRow(props: DataProps & { openData: () => void; back?: PanelReturn }) {
  const { files, t, openData, back = STAYS } = props;
  const { historyBytes } = useStore(props.engine.state);
  const { row } = useStore(back);
  const what = t(files ? "panel.data.description" : "panel.data.description-no-files");
  const size = historyBytes > 0 ? [sizeText(historyBytes, props.locale)] : [];
  const open = () => {
    back.set({ row: null });
    openData();
  };
  return (
    <>
      <ShNavRow
        label={t("panel.data.title")}
        description={[what, ...size].join(t("explanation.separator"))}
        onActivate={open}
      />
      {row === "data" ? <LandOnReturn back={back} /> : null}
    </>
  );
}

/** What the page of the history's data does, where the edition has no page to open. */
function DataFold(props: DataProps & { sections: ShSectionMemory }) {
  const { historyBytes } = useStore(props.engine.state);
  return (
    <Section
      id="history-data"
      title={props.t("panel.data.title")}
      sections={props.sections}
      summary={historyBytes > 0 ? sizeText(historyBytes, props.locale) : undefined}
    >
      <HistoryData {...props} />
    </Section>
  );
}

function badlyKept(state: EngineState): PresentationKey | undefined {
  if (state.storeStatus === "read-only") return "panel.history.read-only";
  return state.ready && state.storage !== "persistent" ? "panel.history.memory" : undefined;
}

/**
 * What is wrong with the history, over every section: that it lasts only until a restart, that a
 * newer version saved it, and the changes to sessions that stopped applying.
 * @since 0.3.0
 */
export function HistoryWarnings(props: {
  engine: Pick<Engine, "state">;
  name: string;
  t: Translate;
}) {
  const { name, t } = props;
  const state = useStore(props.engine.state);
  const kept = badlyKept(state);
  const count = state.orphanedRevisions;
  return (
    <>
      {kept ? <ShStatusLine state="warning" label={t(kept)} /> : null}
      {count ? (
        <ShStatusLine state="warning" label={t("panel.history.orphaned", { count, name })} />
      ) : null}
    </>
  );
}

/** The capture's switch, how long the history is kept and the way to its data. Closed, the header
 *  says how long it is kept. */
export function HistorySection(props: HistorySectionProps) {
  const { engine, name, files, t, locale, rules, sections, openData } = props;
  const { retentionDays } = useStore(engine.state);
  const data = { engine, name, files, locale, t };
  return (
    <Section
      id="history"
      title={rules ? pickLocalizedText(rules.section.label, locale) : t("panel.history.title")}
      sections={sections}
      summary={retentionText(retentionDays, t)}
      note={t("panel.privacy.note")}
    >
      <PauseRow engine={engine} t={t} />
      {rules ? (
        <DeclaredFields fields={rules.section.fields} settings={rules.settings} locale={locale} />
      ) : null}
      {openData ? (
        <DataRow {...data} openData={openData} back={props.back} />
      ) : (
        <DataFold {...data} sections={sections} />
      )}
    </Section>
  );
}
