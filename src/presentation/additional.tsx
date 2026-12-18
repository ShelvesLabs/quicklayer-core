// What an edition may add to the panel: the update check with its notice at the top and its mark
// on the panel's icon, and a tab of QuickLayer's own in the Quick Access menu. The edition checks,
// keeps what was dismissed and draws the tab; the panel only shows the rows of what the edition
// offers.
import {
  type HostUiPort,
  pickLocalizedText,
  ShBanner,
  type ShDeclaredField,
  ShDeclaredSetting,
  ShMarkedIcon,
  ShProvider,
  type ShSectionMemory,
  type ShSettingsSnapshot,
} from "@shelveslabs/ui";
import type { ReactNode } from "react";
import { createStore, type I18nView, type Store, type Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { useSettingsValues, useStore, useTranslator } from "./hooks";
import type { PanelSettings } from "./panel";
import { changedSwitches, Section } from "./sections";
import { ADDITIONAL_SECTION } from "./settings";
import { QUICKLAYER_ID } from "./theme";

type Translate = TranslateOf<PresentationKey>;

/** A version newer than the one running. */
export interface UpdateFound {
  readonly version: string;
}

/** The update check the edition runs, as the switches ask. */
export interface UpdatesPort {
  /** The newest version found and not dismissed; null while there is none or the check is off. */
  readonly state: Store<{ readonly found: UpdateFound | null }>;
  /** Opens where the version is taken; left out where the edition cannot. */
  open?(): void;
  /** Leaves this version's notice out until a newer one. */
  dismiss(version: string): void;
}

/** Whether the edition can give QuickLayer a tab of its own now. */
export interface OwnTabPort {
  readonly state: Store<{ readonly offered: boolean }>;
}

/** The switch that turns the update check on; on until the user turns it off. */
export const UPDATES_SWITCH = "checkUpdates";

const FIELDS: ReadonlyMap<string, ShDeclaredField> = new Map(
  ADDITIONAL_SECTION.fields.map((field) => [field.id, field]),
);

const updatesOn = (values: ShSettingsSnapshot) => values[UPDATES_SWITCH] !== false;

/** A newer version at the top of the panel, with the way to it. */
export function UpdateNotice(props: { updates: UpdatesPort; t: Translate }) {
  const { updates, t } = props;
  const { found } = useStore(updates.state);
  if (!found) return null;
  const dismiss = {
    label: t("panel.update.dismiss"),
    onActivate: () => updates.dismiss(found.version),
  };
  const open = updates.open;
  return (
    <ShBanner
      state="update"
      title={t("panel.update.title", { version: found.version })}
      action={open ? { label: t("panel.update.open"), onActivate: () => open() } : dismiss}
      more={open ? [dismiss] : undefined}
    />
  );
}

const NOTHING_FOUND: UpdatesPort["state"] = /* @__PURE__ */ createStore({ found: null });

/** What the panel's icon draws from. */
export interface PanelIconProps {
  /** The plugin's icon. */
  readonly icon: ReactNode;
  readonly updates?: UpdatesPort;
  /** The active catalog's text, for the mark's words. */
  readonly i18n: I18nView<PresentationKey>;
  /** The root's plugin id; `QUICKLAYER_ID` by default. */
  readonly pluginId?: string;
  readonly ui?: HostUiPort;
  /** The UI library's stylesheet text, as the edition loads it. */
  readonly css?: string;
}

/**
 * The plugin's icon in a list of plugins and in the Quick Access strip, with the update mark in its
 * corner while a newer version is out. It draws its own root: no other part of the plugin may hold
 * the rules in the document it goes to.
 */
export function PanelIcon(props: PanelIconProps) {
  const t = useTranslator(props.i18n);
  const { found } = useStore(props.updates?.state ?? NOTHING_FOUND);
  const mark = found
    ? { state: "update" as const, label: t("panel.update.title", { version: found.version }) }
    : undefined;
  return (
    <ShProvider
      pluginId={props.pluginId ?? QUICKLAYER_ID}
      ui={props.ui}
      surface="strip"
      css={props.css}
    >
      <ShMarkedIcon icon={props.icon} size="strip" mark={mark} labelInName />
    </ShProvider>
  );
}

/** The rows shown now: the check and its channel with the updates, the own tab while offered. */
function shownFields(values: ShSettingsSnapshot, updates: boolean, ownTab: boolean): string[] {
  const check = updates ? [UPDATES_SWITCH] : [];
  const channel = updates && updatesOn(values) ? ["betaChannel"] : [];
  return [...check, ...channel, ...(ownTab ? ["ownTab"] : [])];
}

const NOT_OFFERED: OwnTabPort["state"] = /* @__PURE__ */ createStore({ offered: false });

/** What the additional features section draws from. */
export interface AdditionalSectionProps {
  readonly settings: PanelSettings;
  readonly updates?: UpdatesPort;
  readonly ownTab?: OwnTabPort;
  readonly sections: ShSectionMemory;
  readonly locale: string;
}

/** The rows of what the edition offers, in a section that starts closed and counts, while closed,
 *  the ones changed from their default; one row alone is drawn without folding. */
export function AdditionalSection(props: AdditionalSectionProps) {
  const { settings, locale } = props;
  const values = useSettingsValues(settings.port);
  const { offered } = useStore(props.ownTab?.state ?? NOT_OFFERED);
  const ids = shownFields(values, props.updates !== undefined, offered);
  if (ids.length === 0) return null;
  const fields = ids.map((id) => FIELDS.get(id) as ShDeclaredField);
  const rows = fields.map((field) => (
    <ShDeclaredSetting
      key={field.id}
      field={field}
      port={settings.port}
      locale={locale}
      disabled={!settings.writable}
      onRefused={settings.onRefused}
    />
  ));
  if (ids.length === 1) return <>{rows}</>;
  return (
    <Section
      id={ADDITIONAL_SECTION.id}
      title={pickLocalizedText(ADDITIONAL_SECTION.label, locale)}
      sections={props.sections}
      summary={changedSwitches(fields, values)}
    >
      {rows}
    </Section>
  );
}
