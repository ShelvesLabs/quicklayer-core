// What QuickLayer's sections show inside the client's own tabs: the running game in the
// performance tab and the capture's switch in Quick Settings, each drawn with the panel's own
// pieces and texts.
import {
  type HostUiPort,
  ShContextBridge,
  ShIconTile,
  ShProvider,
  ShRow,
  type ShSettingsPort,
  ShSkeleton,
  ShValueRow,
  useSh,
} from "@shelveslabs/ui";
import { type ComponentType, type ReactNode, useMemo } from "react";
import {
  type CurrentSession,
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
import { useNames, useStore, useTranslator } from "./hooks";
import { KeptStyles } from "./kept-styles";
import { type GameNames, gameName, nameReading } from "./names";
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
  /** A on the running game's row, the same `openStats` as the panel's card; without it, no stop. */
  readonly openStats?: () => void;
  readonly onError?: (where: string, error: unknown) => void;
}

interface RowsProps {
  readonly o: NativeTabSectionsOptions;
  readonly t: Translate;
  /** The port with its focus targets, for the one row that acts. */
  readonly whole: HostUiPort;
}

// The performance tab places the section that far inside the client's own rows, so its title and
// its rows reach out to line up with theirs. The client's group the section is drawn in sits inside
// that inset already, so a rule takes off the side inset it would add, and gives its title the room
// the client leaves between two groups.
/** The sections' fit in the client's tabs: the performance one's reach to the client's rows, its
 *  title's room and the running game's icon, the Quick Settings one's space before the next
 *  block. */
export const TAB_CSS = `${tokens(`
--ql-tab-reach:var(--sh-pad-x);
--ql-tab-title-space:var(--sh-group-gap);
--ql-tab-icon-fit:cover;
--ql-tab-end-space:8px;
`)}
${IN}.ql-tab-performance{margin-inline:calc(-1 * var(--ql-tab-reach))}
${IN} .sh-section:has(.ql-tab-performance) > .sh-section__header{margin-inline:calc(-1 * var(--ql-tab-reach))}
${IN} :has(> .sh-section-rows > .ql-tab-performance){padding-inline:0;margin-top:var(--ql-tab-title-space)}
${IN}.ql-tab-quick-settings{padding-bottom:var(--ql-tab-end-space)}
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
    <ShIconTile icon={<GameIcon key={chainKey(candidates)} {...props} candidates={candidates} />} />
  );
}

// The running game's row is the performance section's one stop: it alone gets the focus back.
function WithFocus(props: { readonly ui: HostUiPort; readonly children: ReactNode }) {
  const sh = useSh();
  const value = useMemo(() => ({ ...sh, ui: props.ui }), [sh, props.ui]);
  return <ShContextBridge value={value}>{props.children}</ShContextBridge>;
}

function GameRow({ o, t, whole, current }: RowsProps & { readonly current: CurrentSession }) {
  const names = useNames(o.names);
  const reading = nameReading(current, names);
  const row = (
    <ShRow
      icon={o.art ? <RunningIcon art={o.art} appId={current.appId} /> : undefined}
      label={reading ? <ShSkeleton lines={1} /> : gameName(current, t, names)}
      ariaLabel={reading ? t("overlay.card.reading-name") : undefined}
      description={runningText(current, t)}
      onActivate={o.openStats}
    />
  );
  return o.openStats ? <WithFocus ui={whole}>{row}</WithFocus> : row;
}

function RunningGame(props: RowsProps) {
  const { o, t } = props;
  useStore(o.engine.state);
  const current = o.engine.current();
  if (!current) return null;
  const today = o.engine.summary("today").games.find((game) => game.appId === current.appId);
  return (
    <>
      <GameRow {...props} current={current} />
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

const AREA_CLASS: Readonly<Partial<Record<NativeArea, string>>> = {
  performance: "ql-tab-performance",
  "quick-settings": "ql-tab-quick-settings",
};

// The performance section's read-only rows are plain text, as the client's battery block: without
// the host's focus targets, navigation goes past them.
function withoutFocus(ui: HostUiPort): HostUiPort {
  const { focus: _, ...rest } = ui;
  return rest;
}

function useTabPort(area: NativeArea, ui: HostUiPort | undefined) {
  const inherited = useSh().ui;
  const whole = ui ?? inherited;
  const shown = useMemo(
    () => (area === "performance" ? withoutFocus(whole) : ui),
    [area, ui, whole],
  );
  return { whole, shown };
}

function TabBody(props: { area: NativeArea; o: NativeTabSectionsOptions }) {
  const { o } = props;
  const t = useTranslator(o.i18n);
  const { whole, shown } = useTabPort(props.area, o.ui);
  const Rows = ROWS[props.area];
  return (
    <ShProvider
      pluginId={o.pluginId}
      ui={shown}
      surface="qam"
      css={o.css}
      className={AREA_CLASS[props.area]}
    >
      <KeptStyles library={o.css} own={TAB_CSS} id="quicklayer-tab" />
      <Rows o={o} t={t} whole={whole} />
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
