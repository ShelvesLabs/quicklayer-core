// What QuickLayer's sections show inside the client's own tabs: the running game in the
// performance tab, the last session and the notices' switches under the notifications, the
// capture's pause in Quick Settings. Each is drawn with the panel's own pieces and texts; the
// length and the battery level the notices wait for stay in the panel.
import {
  type HostUiPort,
  pickLocalizedText,
  type ShDeclaredField,
  ShProvider,
  ShRow,
  type ShSettingsPort,
  ShToggleRow,
  ShValueRow,
} from "@shelveslabs/ui";
import type { ComponentType, ReactNode } from "react";
import {
  type Engine,
  formatDuration,
  type I18nView,
  lastSummary,
  type LeaseState,
  type NativeArea,
  NOTICE_KINDS,
  NOTICE_SWITCH,
  NOTICES_SWITCH,
  type Store,
  type TabSections,
  type TabSectionsPort,
  tabSections,
  type Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { useSettingsValues, useStore, useTranslator } from "./hooks";
import { type GameNames, gameName } from "./names";
import { noticeText } from "./native";
import { PauseRow, StatsRow } from "./panel";
import { runningText } from "./playing-now";
import { NOTICES_SECTION } from "./settings";

type Translate = TranslateOf<PresentationKey>;

/** What the sections read and change. */
export type TabEngine = Pick<Engine, "state" | "current" | "summary" | "historyView" | "setPaused">;

/** What `nativeTabSections` needs. */
export interface NativeTabSectionsOptions {
  /** The client's tabs, as the edition binds them. */
  readonly port: TabSectionsPort;
  /** The declared settings the switches are read from. */
  readonly settings: ShSettingsPort;
  readonly engine: TabEngine;
  /** Who records play in this client; another copy that does shows the sections instead. */
  readonly lease?: Store<{ readonly state: LeaseState | null }>;
  readonly i18n: I18nView<PresentationKey>;
  /** The product's name: each section's title, and the title of a notice about no game. */
  readonly name: string;
  /** Scopes the stylesheet to the edition's plugin. */
  readonly pluginId: string;
  readonly ui?: HostUiPort;
  /** The UI library's stylesheet text, as the edition loads it. */
  readonly css?: string;
  /** The client's name for a game whose sessions have none. */
  readonly names?: GameNames;
  /** Opens the statistics page from the notifications section. */
  readonly openStats?: () => void;
  readonly onError?: (where: string, error: unknown) => void;
}

interface RowsProps {
  readonly o: NativeTabSectionsOptions;
  readonly t: Translate;
}

function RunningGame({ o, t }: RowsProps) {
  useStore(o.engine.state);
  const current = o.engine.current();
  if (!current) return null;
  const today = o.engine.summary("today").games.find((game) => game.appId === current.appId);
  return (
    <>
      <ShValueRow label={gameName(current, t, o.names)} value={runningText(current, t)} />
      <ShValueRow
        label={t("stats.period.today")}
        value={formatDuration(today?.activeMs ?? current.activeMs, t)}
      />
    </>
  );
}

const NOTICE_FIELDS: ReadonlyMap<string, ShDeclaredField> = new Map(
  NOTICES_SECTION.fields.map((field) => [field.id, field]),
);

function NoticeSwitch(props: { o: NativeTabSectionsOptions; id: string; children?: ReactNode }) {
  const { o, id } = props;
  const { tag } = useStore(o.i18n.state);
  const values = useSettingsValues(o.settings);
  const field = NOTICE_FIELDS.get(id) as ShDeclaredField;
  return (
    <ShToggleRow
      label={pickLocalizedText(field.label, tag)}
      checked={values[id] === true}
      onChange={(on) => o.settings.set(id, on)}
    >
      {props.children}
    </ShToggleRow>
  );
}

/** The notices' switch, and each kind's own while it is on. */
function NoticeSwitches({ o }: { o: NativeTabSectionsOptions }) {
  return (
    <NoticeSwitch o={o} id={NOTICES_SWITCH}>
      {NOTICE_KINDS.map((kind) => (
        <NoticeSwitch key={kind} o={o} id={NOTICE_SWITCH[kind]} />
      ))}
    </NoticeSwitch>
  );
}

function LastSession({ o, t }: RowsProps) {
  useStore(o.engine.state);
  const last = lastSummary(o.engine);
  const text = last ? noticeText(last, t, o.name, o.names) : null;
  return (
    <>
      {text ? (
        <ShRow label={text.title} description={text.body} />
      ) : (
        <ShRow label={t("tab.last.none")} />
      )}
      {o.openStats ? <StatsRow t={t} onOpen={o.openStats} /> : null}
      <NoticeSwitches o={o} />
    </>
  );
}

function Pause({ o, t }: RowsProps) {
  return <PauseRow engine={o.engine} t={t} />;
}

const ROWS: Readonly<Record<NativeArea, ComponentType<RowsProps>>> = {
  performance: RunningGame,
  notifications: LastSession,
  "quick-settings": Pause,
};

function TabBody(props: { area: NativeArea; o: NativeTabSectionsOptions }) {
  const { o } = props;
  const t = useTranslator(o.i18n);
  const Rows = ROWS[props.area];
  return (
    <ShProvider pluginId={o.pluginId} ui={o.ui} surface="qam" css={o.css}>
      <Rows o={o} t={t} />
    </ShProvider>
  );
}

/**
 * QuickLayer's sections in the client's tabs, following the switches, the lease and the running
 * game. Stop it when the edition unloads.
 *
 * @example
 * const tabs = nativeTabSections({ port, settings, engine, lease, i18n, name, pluginId });
 * <PanelContent tabs={tabs} … />
 * // on unload
 * tabs.stop();
 */
export function nativeTabSections(o: NativeTabSectionsOptions): TabSections {
  return tabSections({
    port: o.port,
    settings: o.settings,
    engine: o.engine,
    lease: o.lease,
    label: () => o.name,
    content: (area) => () => <TabBody area={area} o={o} />,
    onError: o.onError,
  });
}
