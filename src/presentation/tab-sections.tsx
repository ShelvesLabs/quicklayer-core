// What QuickLayer's sections show inside the client's own tabs: the running game in the
// performance tab and the capture's pause in Quick Settings, each drawn with the panel's own
// pieces and texts.
import {
  type HostUiPort,
  ShIconTile,
  ShProvider,
  type ShSettingsPort,
  ShValueRow,
} from "@shelveslabs/ui";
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
import { chainKey, useArtChain } from "./art-chain";
import type { PresentationKey } from "./catalogs";
import { type PageArt, useGamesArt } from "./game-art";
import { useStore, useTranslator } from "./hooks";
import { type GameNames, gameName } from "./names";
import { PauseRow } from "./panel";
import { runningText } from "./playing-now";
import { IN, tokens } from "./theme";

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
  /** The games' art, the reader the panel uses; without it the running game's row has no icon. */
  readonly art?: PageArt;
  readonly onError?: (where: string, error: unknown) => void;
}

interface RowsProps {
  readonly o: NativeTabSectionsOptions;
  readonly t: Translate;
}

/** The fit of the running game's icon in its square. */
export const TAB_CSS = `${tokens(`
--ql-tab-icon-fit:cover;
`)}
${IN} .ql-tab-icon{width:100%;height:100%;border-radius:inherit;object-fit:var(--ql-tab-icon-fit)}
`;

interface IconProps {
  readonly art: PageArt;
  readonly appId: number;
}

function GameIcon(props: IconProps & { readonly candidates: readonly string[] }) {
  const chain = useArtChain(props.art, props.appId, "icon", props.candidates);
  if (chain.src === undefined) return null;
  return (
    <img
      className="ql-tab-icon"
      src={chain.src}
      alt=""
      draggable={false}
      onLoad={chain.onLoad}
      onError={chain.onError}
    />
  );
}

// The square stays empty while the icon is unknown or none loads, as the panel's pictures do.
function RunningIcon(props: IconProps) {
  const candidates = useGamesArt(props.art, [props.appId])[props.appId]?.icon ?? [];
  return (
    <>
      <style>{TAB_CSS}</style>
      <ShIconTile
        icon={<GameIcon key={chainKey(candidates)} {...props} candidates={candidates} />}
      />
    </>
  );
}

function RunningGame({ o, t }: RowsProps) {
  useStore(o.engine.state);
  const current = o.engine.current();
  if (!current) return null;
  const today = o.engine.summary("today").games.find((game) => game.appId === current.appId);
  return (
    <>
      <ShValueRow
        icon={o.art ? <RunningIcon art={o.art} appId={current.appId} /> : undefined}
        label={gameName(current, t, o.names)}
        value={runningText(current, t)}
      />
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
