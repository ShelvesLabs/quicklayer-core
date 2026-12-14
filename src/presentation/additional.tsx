// What an edition may add to the panel: the update check with its notice at the top, and a tab of
// QuickLayer's own in the Quick Access menu. The edition checks, keeps what was dismissed and
// draws the tab; the panel only shows the rows of what the edition offers.
import {
  pickLocalizedText,
  ShBanner,
  type ShDeclaredField,
  ShDeclaredSetting,
  type ShSectionMemory,
  type ShSettingsSnapshot,
} from "@shelveslabs/ui";
import { createStore, type Store, type Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { useSettingsValues, useStore } from "./hooks";
import type { PanelSettings } from "./panel";
import { Section } from "./sections";
import { ADDITIONAL_SECTION } from "./settings";

type Translate = TranslateOf<PresentationKey>;

/** A version newer than the one running. */
export interface UpdateFound {
  readonly version: string;
  /** What is new in it, as the release says. */
  readonly notes?: string;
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

/** A newer version, at the top of the panel. */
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
    >
      {found.notes}
    </ShBanner>
  );
}

/** The rows shown now: the check and its channel with the updates, the own tab while offered. */
function shownFields(values: ShSettingsSnapshot, updates: boolean, ownTab: boolean): string[] {
  const check = updates ? [UPDATES_SWITCH] : [];
  const channel = updates && updatesOn(values) ? ["betaChannel"] : [];
  return [...check, ...channel, ...(ownTab ? ["ownTab"] : [])];
}

/** How many of these rows differ from their default. */
function changed(values: ShSettingsSnapshot, ids: readonly string[]): number {
  return ids.filter((id) => {
    const field = FIELDS.get(id);
    return field !== undefined && id in values && values[id] !== field.default;
  }).length;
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
  const rows = ids.map((id) => (
    <ShDeclaredSetting
      key={id}
      field={FIELDS.get(id) as ShDeclaredField}
      port={settings.port}
      locale={locale}
      disabled={!settings.writable}
      onRefused={settings.onRefused}
    />
  ));
  if (ids.length === 1) return <>{rows}</>;
  const count = changed(values, ids);
  return (
    <Section
      id={ADDITIONAL_SECTION.id}
      title={pickLocalizedText(ADDITIONAL_SECTION.label, locale)}
      sections={props.sections}
      summary={count > 0 ? String(count) : undefined}
    >
      {rows}
    </Section>
  );
}
