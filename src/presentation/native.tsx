// The native integrations in the panel: the master, each area the edition offers and the notices'
// own rows. An area turns on only after the user accepts what it shows on the client's surfaces.
import {
  pickLocalizedText,
  ShConfirm,
  type ShDeclaredField,
  ShDeclaredSetting,
  ShSection,
  type ShSettingsSnapshot,
  type ShSettingValue,
  ShToggleRow,
  useShConfirm,
} from "@shelveslabs/ui";
import { type ReactNode, useEffect, useState } from "react";
import {
  AREA_SWITCH,
  consentedAreas,
  formatDuration,
  NATIVE_CONSENT,
  NATIVE_MASTER,
  type NativeArea,
  type Notice,
  type Translate as TranslateOf,
  withConsent,
} from "../index";
import type { PresentationKey } from "./catalogs";
import { type GameNames, gameName } from "./names";
import type { PanelSettings } from "./panel";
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

/** Each notice's switch, with the value it asks for while on. */
const NOTICE_ROWS: readonly (readonly [string, string | null])[] = [
  ["noticeDuration", "noticeDurationMinutes"],
  ["noticeBattery", "noticeBatteryLevel"],
  ["noticeSummary", null],
  ["noticeSaveFailed", null],
];

const AREA_TEXT: Readonly<Record<NativeArea, PresentationKey>> = {
  notices: "panel.native.area.notices",
};

/** What the native integrations section draws from. */
export interface NativeSectionProps {
  /** The declared settings. */
  readonly settings: PanelSettings;
  /** The areas this edition can show; none draws nothing. */
  readonly areas: readonly NativeArea[];
  /** The language dates are written in. */
  readonly locale: string;
  /** Translates the views' keys. */
  readonly t: Translate;
}

function useValues(settings: PanelSettings): ShSettingsSnapshot {
  const { port } = settings;
  const [values, setValues] = useState(port.get());
  useEffect(() => {
    setValues(port.get());
    return port.subscribe(setValues);
  }, [port]);
  return values;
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

function NoticeRows(props: NativeSectionProps & { values: ShSettingsSnapshot }) {
  const { settings, locale, values } = props;
  const row = (id: string) => (
    <ShDeclaredSetting
      key={id}
      field={field(id)}
      port={settings.port}
      locale={locale}
      disabled={!settings.writable}
      onRefused={settings.onRefused}
    />
  );
  return (
    <>
      {NOTICE_ROWS.flatMap(([toggle, value]) =>
        value && values[toggle] === true ? [row(toggle), row(value)] : [row(toggle)],
      )}
    </>
  );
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

/** The master and every offered area, with the notices' rows under their area. */
export function NativeSection(props: NativeSectionProps) {
  const { settings, areas, locale, t } = props;
  const values = useValues(settings);
  const { write, ask, dialog } = useNativeWrites(settings, t);
  if (areas.length === 0) return null;
  const disabled = !settings.writable;
  const switchMaster = (on: boolean) =>
    on ? ask(areas, () => write(NATIVE_MASTER, true)) : write(NATIVE_MASTER, false);
  const switchArea = (area: NativeArea) => (on: boolean) =>
    on ? ask([area], () => write(AREA_SWITCH[area], true)) : write(AREA_SWITCH[area], false);
  return (
    <ShSection title={pickLocalizedText(NATIVE_SECTION.label, locale)}>
      <SwitchRow
        id={NATIVE_MASTER}
        locale={locale}
        checked={values[NATIVE_MASTER] === true}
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
            {area === "notices" ? <NoticeRows {...props} values={values} /> : null}
          </SwitchRow>
        ))}
      </SwitchRow>
      {dialog}
    </ShSection>
  );
}
