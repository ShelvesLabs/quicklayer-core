// The save reading and Reentry in the panel, where the edition offers them: the switch, which asks
// once and says what it reads, the list of save places with its check, and Reentry's rows, each
// only while the one above it is on.
import {
  pickLocalizedText,
  ShButton,
  ShConfirm,
  type ShDeclaredField,
  ShDeclaredSetting,
  ShIcon,
  type ShSectionMemory,
  type ShSettingValue,
  ShStatusLine,
  ShToggleRow,
  useShConfirm,
} from "@shelveslabs/ui";
import { type ReactNode, useState } from "react";
import { createStore, type Store, type Translate as TranslateOf } from "../index";
import type { PresentationKey } from "./catalogs";
import { useSettingsValues, useStore } from "./hooks";
import { LandOnRow } from "./land";
import type { PanelSettings } from "./panel";
import { changedSwitches, Section } from "./sections";
import { SAVES_SECTION } from "./settings";

type Translate = TranslateOf<PresentationKey>;

/**
 * The switch that reads the saves; off until the user turns it on and accepts what it reads.
 * @since 0.3.0
 */
export const SAVES_SWITCH = "readSaves";
/**
 * Set once the user accepted what the save reading reads; never drawn.
 * @since 0.3.0
 */
export const SAVES_ACCEPTED = "savesAccepted";
/**
 * Days between two checks of the list of save places.
 * @since 0.3.0
 */
export const SAVES_LIST_DAYS = "savesListDays";
/**
 * Reentry, under the save reading.
 * @since 0.3.0
 */
export const REENTRY_SWITCH = "reentry";
/**
 * Days since the last session before Reentry shows; 0 is the next day.
 * @since 0.3.0
 */
export const REENTRY_AFTER = "reentryAfter";
/**
 * The achievements bar, under Reentry.
 * @since 0.3.0
 */
export const REENTRY_BAR = "reentryBar";
/**
 * Keeps the bar under the running game's card once Reentry shrank.
 * @since 0.3.0
 */
export const REENTRY_KEEP_BAR = "reentryKeepBar";

/**
 * What the panel says of the list of save places.
 * @since 0.3.0
 */
export interface SavesFacts {
  /** Installed games the list knows. */
  readonly known: number;
  /** Installed games. */
  readonly installed: number;
  /** The last check of the list, in ms since the epoch; null before the first. */
  readonly checkedAt: number | null;
  /** True while a check runs. */
  readonly checking: boolean;
  /** Whether the last check failed. */
  readonly failed: boolean;
  /** True while what the reading keeps is being erased. */
  readonly erasing: boolean;
}

/**
 * The list of save places, where the edition keeps it.
 * @since 0.3.0
 */
export interface SavesList {
  readonly state: Store<SavesFacts>;
  /** Checks the list now, whatever the days. */
  checkNow(): void;
  /** Removes what the reading keeps on the device; false when it could not. Left out where the
   *  edition cannot. */
  erase?(): Promise<boolean>;
}

/**
 * Why the plugin that reads the saves cannot be used: it is not installed or is too old, the user
 * keeps it off, or it does not answer.
 * @since 0.3.0
 */
export type SavesMissing = "absent" | "off" | "silent";

/**
 * Another plugin that reads the saves for this one.
 * @since 0.3.0
 */
export interface SavesThrough {
  /** What to call it in the middle of a sentence, in the language in use. */
  name(): string;
  /** Null while it can be used. */
  readonly state: Store<{ readonly missing: SavesMissing | null }>;
}

/**
 * The save reading, as the panel shows it.
 * @since 0.3.0
 */
export interface SavesPort {
  readonly list?: SavesList;
  readonly through?: SavesThrough;
}

const FIELDS: ReadonlyMap<string, ShDeclaredField> = /* @__PURE__ */ new Map(
  /* @__PURE__ */ SAVES_SECTION.fields.map((field) => [field.id, field]),
);

const fieldOf = (id: string) => FIELDS.get(id) as ShDeclaredField;

function listText(facts: SavesFacts, locale: string, t: Translate): string {
  if (facts.checking) return t("panel.saves.checking");
  if (facts.checkedAt === null) return t("panel.saves.never");
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(facts.checkedAt);
  return t("panel.saves.found", { known: facts.known, installed: facts.installed, date });
}

const CONSENT = [
  "panel.saves.consent-body",
  "panel.saves.consent-copy",
  "panel.saves.consent-list",
  "panel.saves.consent-kept",
  "panel.saves.consent-network",
] as const;

const CONSENT_THROUGH = [
  "panel.saves.consent-through",
  "panel.saves.consent-copy",
  "panel.saves.consent-through-kept",
] as const;

function consentText({ through }: SavesPort, t: Translate): string {
  if (!through) return CONSENT.map((key) => t(key)).join(" ");
  return CONSENT_THROUGH.map((key) => t(key, { reader: through.name() })).join(" ");
}

type Write = (id: string, value: ShSettingValue) => void;

// Every write goes through the edition's settings, and the first switch on asks.
function useSavesSwitch(settings: PanelSettings, saves: SavesPort, t: Translate) {
  const openConfirm = useShConfirm();
  const [asking, setAsking] = useState(false);
  const write: Write = (id, value) => {
    const answer = settings.port.set(id, value);
    if (answer.status === "refused") settings.onRefused?.(id, answer.reason ?? "");
  };
  const question = {
    title: t("panel.saves.consent-title"),
    description: consentText(saves, t),
    confirmLabel: t("panel.saves.consent-accept"),
    cancelLabel: t("panel.saves.consent-cancel"),
    onConfirm: () => {
      setAsking(false);
      write(SAVES_ACCEPTED, true);
      write(SAVES_SWITCH, true);
    },
    onCancel: () => setAsking(false),
  };
  const turn = (on: boolean) => {
    if (!on || settings.port.get()[SAVES_ACCEPTED] === true) write(SAVES_SWITCH, on);
    else if (!openConfirm(question)) setAsking(true);
  };
  return { write, turn, dialog: asking ? <ShConfirm {...question} /> : null };
}

/**
 * What {@link SavesSection} draws from.
 * @since 0.3.0
 */
export interface SavesSectionProps {
  readonly settings: PanelSettings;
  readonly saves: SavesPort;
  readonly sections: ShSectionMemory;
  readonly locale: string;
  readonly t: Translate;
}

interface SwitchProps {
  readonly id: string;
  readonly settings: PanelSettings;
  readonly locale: string;
  readonly checked: boolean;
  readonly onChange: (on: boolean) => void;
  /** Why it cannot be turned on; without one it can. */
  readonly blocked?: string;
  /** While something it would undo is under way. */
  readonly locked?: boolean;
  readonly children?: ReactNode;
}

function SwitchRow(props: SwitchProps) {
  const { id, settings, locale, checked, onChange, blocked, locked, children } = props;
  const { label, description } = fieldOf(id);
  return (
    <ShToggleRow
      label={pickLocalizedText(label, locale)}
      description={blocked ?? (description && pickLocalizedText(description, locale))}
      checked={checked}
      disabled={!settings.writable || locked || (blocked !== undefined && !checked)}
      onChange={onChange}
    >
      {children}
    </ShToggleRow>
  );
}

function ChoiceRow({ id, settings, locale }: Pick<SwitchProps, "id" | "settings" | "locale">) {
  return (
    <ShDeclaredSetting
      field={fieldOf(id)}
      port={settings.port}
      locale={locale}
      disabled={!settings.writable}
      onRefused={settings.onRefused}
    />
  );
}

type ListProps = Pick<SavesSectionProps, "settings" | "locale" | "t"> & {
  readonly list: SavesList;
};

function ListRows({ list, settings, locale, t }: ListProps) {
  const facts = useStore(list.state);
  return (
    <>
      <ChoiceRow id={SAVES_LIST_DAYS} settings={settings} locale={locale} />
      <ShStatusLine
        state={facts.failed ? "warning" : "off"}
        label={listText(facts, locale, t)}
        detail={facts.failed ? t("panel.saves.failed") : undefined}
      />
      <ShButton
        shape="wide"
        icon={<ShIcon name="refresh" />}
        disabled={facts.checking}
        onActivate={() => list.checkNow()}
      >
        {t("panel.saves.check-now")}
      </ShButton>
    </>
  );
}

type Erasing = "no" | "asked" | "running" | "failed" | "done";

// The reading turns off first, so nothing asked later brings back what goes.
function useErase(erase: SavesList["erase"], write: Write, t: Translate) {
  const openConfirm = useShConfirm();
  const [step, setStep] = useState<Erasing>("no");
  const run = async () => {
    setStep("running");
    write(SAVES_SWITCH, false);
    const erased = await erase?.();
    if (erased) write(SAVES_ACCEPTED, false);
    setStep(erased ? "done" : "failed");
  };
  const question = {
    title: t("panel.saves.erase-title"),
    description: t("panel.saves.erase-body"),
    confirmLabel: t("panel.saves.erase-accept"),
    cancelLabel: t("panel.saves.consent-cancel"),
    onConfirm: () => void run(),
    onCancel: () => setStep("no"),
  };
  const ask = () => {
    if (!openConfirm(question)) setStep("asked");
  };
  return {
    offered: erase !== undefined,
    step,
    ask,
    dialog: step === "asked" ? <ShConfirm {...question} /> : null,
  };
}

const ENDED: readonly Erasing[] = ["failed", "done"];

interface EraseRowsProps extends Pick<SavesSectionProps, "settings" | "t"> {
  readonly erase: ReturnType<typeof useErase>;
  readonly isAccepted: boolean;
  readonly isOn: boolean;
}

// Erasing takes away the button that was pressed, so the focus lands on the switch before it.
function EraseRows({ erase, isAccepted, isOn, settings, t }: EraseRowsProps) {
  const { step, ask, offered } = erase;
  return (
    <>
      {!isOn && ENDED.includes(step) && <LandOnRow key={step} />}
      {step === "failed" && <ShStatusLine state="warning" label={t("panel.saves.erase-failed")} />}
      {offered && isAccepted && (
        <ShButton
          shape="wide"
          icon={<ShIcon name="trash" />}
          disabled={!settings.writable || step === "running"}
          onActivate={ask}
        >
          {t("panel.saves.erase")}
        </ShButton>
      )}
    </>
  );
}

const SWITCHES = [SAVES_SWITCH, REENTRY_SWITCH, REENTRY_BAR, REENTRY_KEEP_BAR];
const PRESENT = /* @__PURE__ */ createStore<{ readonly missing: SavesMissing | null }>({
  missing: null,
});

const NO_LIST: Pick<SavesList, "erase"> & {
  readonly state: Store<{ readonly erasing?: boolean }>;
} = /* @__PURE__ */ { state: /* @__PURE__ */ createStore({}) };

// Why the plugin that reads the saves cannot be used, in a sentence; nothing while it can.
function useBlocked({ through }: SavesPort, t: Translate): string | undefined {
  const { missing } = useStore(through?.state ?? PRESENT);
  if (!through || !missing) return undefined;
  return t(`panel.saves.through-${missing}`, { reader: through.name() });
}

/**
 * The save reading with Reentry under it, in a section that starts closed; the switch alone while
 * it is off or the plugin that reads the saves cannot be used.
 * @since 0.3.0
 */
export function SavesSection(props: SavesSectionProps) {
  const { settings, saves, locale, t } = props;
  const values = useSettingsValues(settings.port);
  const { write, turn, dialog } = useSavesSwitch(settings, saves, t);
  const blocked = useBlocked(saves, t);
  const { list = NO_LIST } = saves;
  const { erasing } = useStore(list.state);
  const erase = useErase(list.erase, write, t);
  const isAccepted = values[SAVES_ACCEPTED] === true;
  // Turned on elsewhere, without the question, it reads nothing: it is still off here.
  const isOn = values[SAVES_SWITCH] === true && isAccepted;
  const row = (id: string) => ({
    id,
    settings,
    locale,
    checked: values[id] === true,
    onChange: (on: boolean) => write(id, on),
  });
  const rows = (
    <>
      <SwitchRow
        {...row(SAVES_SWITCH)}
        checked={isOn}
        onChange={turn}
        blocked={blocked}
        locked={erasing}
      >
        {saves.list && <ListRows {...props} list={saves.list} />}
        <SwitchRow {...row(REENTRY_SWITCH)}>
          <ChoiceRow {...row(REENTRY_AFTER)} />
          <SwitchRow {...row(REENTRY_BAR)}>
            <SwitchRow {...row(REENTRY_KEEP_BAR)} />
          </SwitchRow>
        </SwitchRow>
      </SwitchRow>
      <EraseRows erase={erase} isAccepted={isAccepted} isOn={isOn} settings={settings} t={t} />
      {dialog ?? erase.dialog}
    </>
  );
  if (!isOn) return rows;
  return (
    <Section
      id={SAVES_SECTION.id}
      title={pickLocalizedText(SAVES_SECTION.label, locale)}
      sections={props.sections}
      summary={changedSwitches(SWITCHES.map(fieldOf), values)}
      note={saves.list && t("panel.saves.credit")}
    >
      {rows}
    </Section>
  );
}
