// What an edition may add to the panel: the update check with its notice at the top and its mark
// on the panel's icon, and a tab of QuickLayer's own in the Quick Access menu. The edition checks,
// keeps what was dismissed and draws the tab; the panel shows the switches of what it offers.
import {
  type HostUiPort,
  ShBanner,
  type ShDeclaredField,
  ShMarkedIcon,
  ShProvider,
  type ShSettingsSnapshot,
} from "@shelveslabs/ui";
import type { ReactNode } from "react";
import { createStore, type I18nView, type Store, type Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { useStore, useTranslator } from "./hooks";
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

const field = (id: string) => FIELDS.get(id) as ShDeclaredField;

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

/** The update switches drawn now: the check and, while it is on, its channel. */
export function updateFields(values: ShSettingsSnapshot): readonly ShDeclaredField[] {
  return (updatesOn(values) ? [UPDATES_SWITCH, "betaChannel"] : [UPDATES_SWITCH]).map(field);
}

const NOT_OFFERED: OwnTabPort["state"] = /* @__PURE__ */ createStore({ offered: false });

/** The own tab's switch while the edition can give the tab. */
export function useOwnTabFields(port?: OwnTabPort): readonly ShDeclaredField[] {
  const { offered } = useStore(port?.state ?? NOT_OFFERED);
  return offered ? [field("ownTab")] : [];
}
