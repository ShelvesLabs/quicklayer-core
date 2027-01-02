// The panel as every edition draws it. The top never folds: the running game's card, the capture,
// what is wrong with the history and the edition's own lines, the recovery offer and a newer
// version, and the statistics with whose play they show. Under it the sections fold: the cards
// (open at first, their reload last), the notifications, the history with the way to its data, the
// save reading where the edition offers it, and the advanced settings. The version the edition
// gives closes it.
import { type ShDeclaredSection, type ShSectionMemory, useShShownSections } from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import type {
  LeaseState,
  NativeArea,
  Store,
  TabSections,
  Translate as TranslateOf,
} from "../index";
import { type AccountChoiceEngine, AccountRow } from "./account-choice";
import { type OwnTabPort, UpdateNotice, type UpdatesPort } from "./additional";
import { AdvancedSection, isCounting } from "./advanced";
import { RecoveryOffer } from "./backup";
import type { PresentationKey } from "./catalogs";
import type { HistoryFiles } from "./files";
import type { PageArt } from "./game-art";
import type { ClientPlaytime } from "./game-detail";
import { useNamesRetry, useStore } from "./hooks";
import type { GameNames } from "./names";
import type { PanelReturn } from "./land";
import type { CardsReload } from "./overlay-root";
import {
  CaptureStatus,
  DeclaredSection,
  HistorySection,
  HistoryWarnings,
  LeaseStatus,
  type PanelDisplay,
  type PanelEngine,
  type PanelSettings,
  ReloadCards,
  StatsRow,
} from "./panel";
import { type PlayingEngine, PlayingNow } from "./playing-now";
import { type SavesPort, SavesSection } from "./saves";
import { panelSections } from "./sections";
import { PanelFooter } from "./panel-footer";

type Translate = TranslateOf<PresentationKey>;

const CARDS = "cards";
/** The declared section whose rules the History and the advanced settings share. */
const HISTORY = "history";

// Status lines have no inset of their own; these line up with the rows below them.
const LINES = {
  display: "flex",
  flexDirection: "column",
  gap: "10px",
  padding: "10px var(--sh-pad-x) 6px",
} as const;

/** What the whole panel reads and changes. */
export type PanelContentEngine = PanelEngine & PlayingEngine & AccountChoiceEngine;

/** What the panel draws from; each edition binds what it has. */
export interface PanelContentProps {
  readonly engine: PanelContentEngine;
  /** Who records play in this client. */
  readonly lease?: Store<{ readonly state: LeaseState | null }>;
  /** @deprecated The panel reads the settings alone; nothing reads this. */
  readonly display?: PanelDisplay;
  /** Absent on a host without settings: the history's section starts at the capture's switch. */
  readonly settings?: PanelSettings;
  /** Absent where files cannot be saved or opened. */
  readonly files?: HistoryFiles;
  /** Draws the cards anew; without it there is no reload row. */
  readonly reload?: CardsReload;
  /** Which sections are open, kept on the device; without it, until a restart. */
  readonly sections?: ShSectionMemory;
  /** The running game's art. */
  readonly art?: PageArt;
  readonly names?: GameNames;
  readonly clientPlaytime?: ClientPlaytime;
  /** Where this edition can show things on the client's surfaces; none leaves the section out. */
  readonly nativeAreas?: readonly NativeArea[];
  /** The sections in the client's tabs, whose state the native section shows. */
  readonly tabs?: TabSections;
  /** The update check the edition runs; none leaves its rows and notice out. */
  readonly updates?: UpdatesPort;
  /** Whether the edition can give QuickLayer a tab of its own; none leaves its row out. */
  readonly ownTab?: OwnTabPort;
  /**
   * The save reading the edition runs; none leaves its section out, and Reentry's rows with it.
   * @since 0.3.0
   */
  readonly saves?: SavesPort;
  readonly openStats?: () => void;
  /**
   * Opens the statistics page on the history's data; without it the history's section does what
   * that page does, as far as it needs no page.
   * @since 0.3.0
   */
  readonly openData?: () => void;
  /**
   * Takes the focus back to the row that opened that page, as the page is left.
   * @since 0.3.0
   */
  readonly back?: PanelReturn;
  /** The edition's own lines, after the capture's. */
  readonly status?: ReactNode;
  /** The product's name. */
  readonly name: string;
  /**
   * The installed version, on a line after everything else; none leaves the line out.
   * @since 0.2.0
   */
  readonly version?: string;
  /** The language texts and dates are written in. */
  readonly locale: string;
  readonly t: Translate;
  /** Drawn after the sections. */
  readonly children?: ReactNode;
}

function PanelTop(props: PanelContentProps) {
  const { engine, t } = props;
  // Paused, no edition records play.
  const { paused } = useStore(engine.state);
  return (
    <>
      <PlayingNow
        engine={engine}
        t={t}
        names={props.names}
        art={props.art}
        clientPlaytime={props.clientPlaytime}
        onOpen={props.openStats}
      />
      <div style={LINES}>
        <CaptureStatus engine={engine} t={t} />
        <HistoryWarnings engine={engine} name={props.name} t={t} />
        {props.lease && !paused ? <LeaseStatus lease={props.lease} t={t} /> : null}
        {props.status}
      </div>
      <RecoveryOffer engine={engine} locale={props.locale} t={t} />
      {props.updates ? <UpdateNotice updates={props.updates} t={t} /> : null}
      {props.openStats ? <StatsRow t={t} onOpen={props.openStats} /> : null}
      <AccountRow engine={engine} t={t} />
    </>
  );
}

/** The declared sections but the history's; the cards' ends with their reload. */
function DeclaredSections(props: SectionsProps & { shown: readonly ShDeclaredSection[] }) {
  const { settings, sections, locale, t, names, reload } = props;
  return props.shown
    .filter((section) => section.id !== HISTORY)
    .map((section) => (
      <DeclaredSection
        key={section.id}
        section={section}
        settings={settings}
        sections={sections}
        locale={locale}
        t={t}
        names={names}
      >
        {section.id === CARDS && reload ? <ReloadCards reload={reload} t={t} /> : null}
      </DeclaredSection>
    ));
}

type SectionsProps = PanelContentProps & { settings: PanelSettings; sections: ShSectionMemory };

function SettingsSections(props: SectionsProps) {
  const { settings, saves } = props;
  const shown = useShShownSections(settings.declaration, settings.port);
  const history = shown.find((section) => section.id === HISTORY);
  const fields = history?.fields ?? [];
  const kept = history && { ...history, fields: fields.filter((field) => !isCounting(field)) };
  return (
    <>
      <DeclaredSections {...props} shown={shown} />
      <HistorySection {...props} rules={kept && { section: kept, settings }} />
      {saves ? <SavesSection {...props} saves={saves} /> : null}
      <AdvancedSection {...props} counting={fields.filter(isCounting)} />
    </>
  );
}

/** What the panel draws without settings: nothing that is one. */
function PlainSections(props: PanelContentProps & { sections: ShSectionMemory }) {
  return (
    <>
      {props.reload ? <ReloadCards reload={props.reload} t={props.t} /> : null}
      <HistorySection {...props} />
    </>
  );
}

/** The whole panel: the top block, then the sections that fold, then `children` and the version. */
export function PanelContent(props: PanelContentProps) {
  const [own] = useState(() => panelSections());
  const sections = props.sections ?? own;
  const { settings } = props;
  useNamesRetry(props.names, props.engine);
  return (
    <>
      <PanelTop {...props} />
      {settings ? (
        <SettingsSections {...props} settings={settings} sections={sections} />
      ) : (
        <PlainSections {...props} sections={sections} />
      )}
      {props.children}
      <PanelFooter name={props.name} version={props.version} t={props.t} />
    </>
  );
}
