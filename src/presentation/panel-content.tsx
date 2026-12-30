// The panel as every edition draws it. The top never folds: the running game's card, the capture
// and the edition's own lines, the recovery offer and a newer version, the statistics with whose
// play they show, and the cards' reload. Under it the sections fold: the cards (open at first, the
// look last), the notifications, the history with its data, and the additional features and the
// native integrations where the edition offers them. The version the edition gives closes it.
import { type ShSectionMemory, useShShownSections } from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import type {
  LeaseState,
  NativeArea,
  Store,
  TabSections,
  Translate as TranslateOf,
} from "../index";
import { type AccountChoiceEngine, AccountRow } from "./account-choice";
import { AdditionalSection, type OwnTabPort, UpdateNotice, type UpdatesPort } from "./additional";
import { RecoveryOffer } from "./backup";
import type { PresentationKey } from "./catalogs";
import type { HistoryFiles } from "./files";
import type { PageArt } from "./game-art";
import type { ClientPlaytime } from "./game-detail";
import type { GameNames } from "./names";
import { NativeSection } from "./native";
import type { CardsReload } from "./overlay-root";
import {
  CaptureStatus,
  DeclaredSection,
  HistorySection,
  LeaseStatus,
  type PanelDisplay,
  type PanelEngine,
  type PanelSettings,
  ReloadCards,
  StatsRow,
} from "./panel";
import { type PlayingEngine, PlayingNow } from "./playing-now";
import { panelSections } from "./sections";
import { PanelFooter } from "./panel-footer";

type Translate = TranslateOf<PresentationKey>;

/** The declared section the history's data joins. */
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
  readonly openStats?: () => void;
  /**
   * Opens the statistics page on the changes the user made to sessions; no row without it.
   * @since 0.3.0
   */
  readonly openChanges?: () => void;
  /**
   * Opens the statistics page on the short sessions to delete together; no row without it.
   * @since 0.3.0
   */
  readonly openShortSessions?: () => void;
  /**
   * Opens the statistics page on the import of a history; without it "Import history" reads
   * QuickLayer's own file at once.
   * @since 0.3.0
   */
  readonly openImport?: () => void;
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
        {props.lease ? <LeaseStatus lease={props.lease} t={t} /> : null}
        {props.status}
      </div>
      <RecoveryOffer engine={engine} locale={props.locale} t={t} />
      {props.updates ? <UpdateNotice updates={props.updates} t={t} /> : null}
      {props.openStats ? <StatsRow t={t} onOpen={props.openStats} /> : null}
      <AccountRow engine={engine} t={t} />
      {props.reload ? <ReloadCards reload={props.reload} t={t} /> : null}
    </>
  );
}

function SettingsSections(
  props: PanelContentProps & { settings: PanelSettings; sections: ShSectionMemory },
) {
  const { settings } = props;
  const shown = useShShownSections(settings.declaration, settings.port);
  const history = shown.find((section) => section.id === HISTORY);
  return (
    <>
      {shown
        .filter((section) => section.id !== HISTORY)
        .map((section) => (
          <DeclaredSection
            key={section.id}
            section={section}
            settings={settings}
            sections={props.sections}
            locale={props.locale}
            t={props.t}
            names={props.names}
          />
        ))}
      <HistorySection {...props} rules={history ? { section: history, settings } : undefined} />
    </>
  );
}

/** The whole panel: the top block, then the sections that fold, then `children` and the version. */
export function PanelContent(props: PanelContentProps) {
  const [own] = useState(() => panelSections());
  const sections = props.sections ?? own;
  const { settings } = props;
  return (
    <>
      <PanelTop {...props} />
      {settings ? (
        <SettingsSections {...props} settings={settings} sections={sections} />
      ) : (
        <HistorySection {...props} sections={sections} />
      )}
      {settings ? (
        <AdditionalSection
          settings={settings}
          updates={props.updates}
          ownTab={props.ownTab}
          sections={sections}
          locale={props.locale}
        />
      ) : null}
      {settings && props.nativeAreas ? (
        <NativeSection
          settings={settings}
          areas={props.nativeAreas}
          tabs={props.tabs}
          sections={sections}
          locale={props.locale}
          t={props.t}
        />
      ) : null}
      {props.children}
      <PanelFooter name={props.name} version={props.version} t={props.t} />
    </>
  );
}
