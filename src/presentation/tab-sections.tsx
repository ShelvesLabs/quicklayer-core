// What QuickLayer's sections show inside the client's own tabs: the running game in the
// performance tab and the capture's pause in Quick Settings, each drawn with the panel's own
// pieces and texts.
import { type HostUiPort, ShProvider, type ShSettingsPort, ShValueRow } from "@shelveslabs/ui";
import type { ComponentType } from "react";
import {
  type Engine,
  formatDuration,
  type I18nView,
  type LeaseState,
  type NativeArea,
  type Store,
  type TabSections,
  type TabSectionsPort,
  tabSections,
  type Translate as TranslateOf,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { useStore, useTranslator } from "./hooks";
import { type GameNames, gameName } from "./names";
import { PauseRow } from "./panel";
import { runningText } from "./playing-now";

type Translate = TranslateOf<PresentationKey>;

/** What the sections read and change. */
export type TabEngine = Pick<Engine, "state" | "current" | "summary" | "setPaused">;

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
  /** The product's name, each section's title. */
  readonly name: string;
  /** Scopes the stylesheet to the edition's plugin. */
  readonly pluginId: string;
  readonly ui?: HostUiPort;
  /** The UI library's stylesheet text, as the edition loads it. */
  readonly css?: string;
  /** The client's name for a game whose sessions have none. */
  readonly names?: GameNames;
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

function Pause({ o, t }: RowsProps) {
  return <PauseRow engine={o.engine} t={t} />;
}

const ROWS: Readonly<Record<NativeArea, ComponentType<RowsProps>>> = {
  performance: RunningGame,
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
