// The native integrations in the panel: the master, each tab area the edition offers and, under
// it, why its section is not in the tab. An area turns on only after the user accepts what it
// shows on the client's surfaces. The notices' text lives here too, for the editions that show
// them.
import {
  pickLocalizedText,
  ShConfirm,
  type ShDeclaredField,
  type ShSectionMemory,
  type ShSettingValue,
  ShStatusLine,
  ShToggleRow,
  useShConfirm,
} from "@shelveslabs/ui";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import {
  AREA_SWITCH,
  consentedAreas,
  formatDuration,
  NATIVE_CONSENT,
  NATIVE_MASTER,
  type NativeArea,
  type Notice,
  type TabSectionState,
  type TabSections,
  type Translate as TranslateOf,
  withConsent,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { useSettingsValues } from "./hooks";
import { type GameNames, gameName } from "./names";
import type { PanelSettings } from "./panel";
import { changedSwitches, Section } from "./sections";
import { NATIVE_SECTION } from "./settings";

type Translate = TranslateOf<PresentationKey>;

/** A notice as the host shows it. */
export interface NoticeText {
  /** The notice's heading. */
  readonly title: string;
  /** The notice's text. */
  readonly body: string;
}

/** A notice in the user's language; the product's name titles the ones about no game. */
export function noticeText(
  notice: Notice,
  t: Translate,
  product: string,
  names?: GameNames,
): NoticeText {
  if (notice.kind === "save-failed") return { title: product, body: t("notice.save-failed") };
  return { title: gameName(notice, t, names), body: noticeBody(notice, t) };
}

function noticeBody(notice: Exclude<Notice, { kind: "save-failed" }>, t: Translate): string {
  if (notice.kind === "battery") return t("notice.battery", { level: notice.level });
  const duration = formatDuration(notice.activeMs, t);
  if (notice.kind === "duration") return t("notice.duration", { duration });
  return t("notice.summary", { duration, week: formatDuration(notice.weekMs, t) });
}

const FIELDS: ReadonlyMap<string, ShDeclaredField> = new Map(
  NATIVE_SECTION.fields.map((field) => [field.id, field]),
);

const field = (id: string) => FIELDS.get(id) as ShDeclaredField;

const AREA_TEXT: Readonly<Record<NativeArea, PresentationKey>> = {
  performance: "panel.native.area.performance",
  "quick-settings": "panel.native.area.quick-settings",
};

/** What the panel says of a tab's section that is not in its tab; nothing while it is, while no
 *  game is open, or while its switch is off. */
const STATE_TEXT: Readonly<Partial<Record<TabSectionState, PresentationKey>>> = {
  deciding: "panel.native.state.deciding",
  "standing-by": "panel.native.state.standing-by",
  waiting: "panel.native.state.waiting",
  unsupported: "panel.native.state.unsupported",
  unavailable: "panel.native.state.unavailable",
  failed: "panel.native.state.failed",
};

/** What the native integrations section draws from. */
export interface NativeSectionProps {
  /** The declared settings. */
  readonly settings: PanelSettings;
  /** The areas this edition can show; none draws nothing. */
  readonly areas: readonly NativeArea[];
  /** The sections in the client's tabs, whose state shows under each tab's switch. */
  readonly tabs?: TabSections;
  /** Which of the panel's sections are open. */
  readonly sections: ShSectionMemory;
  /** The language dates are written in. */
  readonly locale: string;
  /** Translates the views' keys. */
  readonly t: Translate;
}

function consentText(areas: readonly NativeArea[], t: Translate): string {
  return [
    t("panel.native.consent-body"),
    ...areas.map((area) => t(AREA_TEXT[area])),
    t("panel.native.consent-keep"),
    t("panel.native.consent-restore"),
    t("panel.native.consent-network"),
  ].join(" ");
}

/** Writes through the edition's settings; asks first for the areas not yet accepted. */
function useNativeWrites(settings: PanelSettings, t: Translate) {
  const openConfirm = useShConfirm();
  const [asking, setAsking] = useState<readonly NativeArea[] | null>(null);
  const write = (id: string, value: ShSettingValue) => {
    const result = settings.port.set(id, value);
    if (result.status === "refused") settings.onRefused?.(id, result.reason ?? "");
  };
  const accept = (areas: readonly NativeArea[]) => {
    setAsking(null);
    write(NATIVE_CONSENT, withConsent(settings.port.get(), areas));
    for (const area of areas) write(AREA_SWITCH[area], true);
    write(NATIVE_MASTER, true);
  };
  const confirmFor = (areas: readonly NativeArea[]) => ({
    title: t("panel.native.consent-title"),
    description: consentText(areas, t),
    confirmLabel: t("panel.native.consent-accept"),
    cancelLabel: t("panel.native.consent-cancel"),
    onConfirm: () => accept(areas),
    onCancel: () => setAsking(null),
  });
  /** Runs `then` when every one of these areas is accepted, and asks for the others first. */
  const ask = (areas: readonly NativeArea[], then: () => void) => {
    const accepted = consentedAreas(settings.port.get());
    const asked = areas.filter((area) => !accepted.includes(area));
    if (asked.length === 0) return then();
    if (!openConfirm(confirmFor(asked))) setAsking(asked);
  };
  const dialog = asking ? <ShConfirm {...confirmFor(asking)} /> : null;
  return { write, ask, dialog };
}

function TabState(props: { tabs: TabSections; area: NativeArea; t: Translate }) {
  const { tabs, area } = props;
  const state = useSyncExternalStore(tabs.subscribe, () => tabs.state(area));
  const key = STATE_TEXT[state];
  if (!key) return null;
  return <ShStatusLine state={state === "failed" ? "warning" : "off"} label={props.t(key)} />;
}

function SwitchRow(props: {
  id: string;
  locale: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  children?: ReactNode;
}) {
  const f = field(props.id);
  return (
    <ShToggleRow
      label={pickLocalizedText(f.label, props.locale)}
      description={f.description && pickLocalizedText(f.description, props.locale)}
      checked={props.checked}
      disabled={props.disabled}
      onChange={props.onChange}
    >
      {props.children}
    </ShToggleRow>
  );
}

/** The master and every offered area, with each tab section's state under its area, in a
 *  section that starts closed and counts, while closed, the switches on; the master alone while
 *  it is off. */
export function NativeSection(props: NativeSectionProps) {
  const { settings, areas, locale, t, tabs } = props;
  const values = useSettingsValues(settings.port);
  const { write, ask, dialog } = useNativeWrites(settings, t);
  if (areas.length === 0) return null;
  const disabled = !settings.writable;
  const on = values[NATIVE_MASTER] === true;
  const switchMaster = (next: boolean) =>
    next ? ask(areas, () => write(NATIVE_MASTER, true)) : write(NATIVE_MASTER, false);
  const switchArea = (area: NativeArea) => (next: boolean) =>
    next ? ask([area], () => write(AREA_SWITCH[area], true)) : write(AREA_SWITCH[area], false);
  const master = (
    <SwitchRow
      id={NATIVE_MASTER}
      locale={locale}
      checked={on}
      disabled={disabled}
      onChange={switchMaster}
    >
      {areas.map((area) => (
        <SwitchRow
          key={area}
          id={AREA_SWITCH[area]}
          locale={locale}
          checked={values[AREA_SWITCH[area]] === true}
          disabled={disabled}
          onChange={switchArea(area)}
        >
          {tabs ? <TabState tabs={tabs} area={area} t={t} /> : null}
        </SwitchRow>
      ))}
    </SwitchRow>
  );
  if (!on)
    return (
      <>
        {master}
        {dialog}
      </>
    );
  return (
    <Section
      id={NATIVE_SECTION.id}
      title={pickLocalizedText(NATIVE_SECTION.label, locale)}
      sections={props.sections}
      summary={changedSwitches(
        [field(NATIVE_MASTER), ...areas.map((area) => field(AREA_SWITCH[area]))],
        values,
      )}
    >
      {master}
      {dialog}
    </Section>
  );
}
