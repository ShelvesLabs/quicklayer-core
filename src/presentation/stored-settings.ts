// The settings of an edition that keeps them itself, over its key-value store. Read once at
// start; until then and when the read fails, the defaults. A write is checked against its field
// and kept even when saving it fails, so the panel follows what the user chose.
import type {
  ShDeclaredField,
  ShDeclaredSection,
  ShSettingsPort,
  ShSettingsSnapshot,
  ShSettingValue,
  ShSettingWriteResult,
} from "@shelveslabs/ui";
import type { KeyValue } from "../index";
import {
  ADDITIONAL_SECTION,
  NATIVE_SECTION,
  SETTINGS_DECLARATION,
  type SettingDefault,
} from "./settings";

/**
 * The key the settings are kept under, all in one value.
 * @since 0.3.0
 */
export const SETTINGS_KEY = "values";

type Fields = ReadonlyMap<string, ShDeclaredField>;

const fieldsOf = (sections: readonly ShDeclaredSection[]): Fields =>
  new Map(sections.flatMap((section) => section.fields.map((field) => [field.id, field])));

// The native integrations and the additional features are kept beside the shared settings; the
// panel draws them apart.
const declaredFields = () =>
  fieldsOf([...SETTINGS_DECLARATION.sections, NATIVE_SECTION, ADDITIONAL_SECTION]);

const defaultsOf = (fields: Fields) =>
  Object.fromEntries([...fields].map(([id, field]) => [id, field.default]));

// Each made in one call, so a build that reads no stored setting leaves both out.
const FIELDS = /* @__PURE__ */ declaredFields();

/**
 * Every setting's default, by id: the shared ones, the native integrations and the additional
 * features, in the order they are saved.
 * @since 0.3.0
 */
export const ALL_DEFAULT_SETTINGS: Readonly<Record<string, SettingDefault>> =
  /* @__PURE__ */ defaultsOf(FIELDS);

/**
 * Why a setting refuses a value.
 * @since 0.3.0
 */
export type SettingRefusal = "unknown-key" | "wrong-type" | "not-an-option" | "out-of-range";

const inRange = (field: ShDeclaredField, value: number) =>
  Number.isInteger(value) && value >= (field.min ?? value) && value <= (field.max ?? value);

const offered = (field: ShDeclaredField, value: unknown) =>
  !field.options || field.options.some((option) => option.value === value);

/**
 * Why the setting `id` refuses `value`, or undefined when it takes it. A setting takes a value of
 * its default's type that is one of its options, when it has them; a number has to be whole and
 * within the field's range.
 * @since 0.3.0
 * @example
 * settingRefusal("retentionDays", 90); // undefined
 * settingRefusal("retentionDays", 45); // "not-an-option"
 */
export function settingRefusal(id: string, value: unknown): SettingRefusal | undefined {
  return refusalIn(FIELDS, id, value);
}

function refusalIn(fields: Fields, id: string, value: unknown): SettingRefusal | undefined {
  const field = fields.get(id);
  if (!field) return "unknown-key";
  if (typeof value !== typeof field.default) return "wrong-type";
  if (!offered(field, value)) return "not-an-option";
  return typeof value === "number" && !inRange(field, value) ? "out-of-range" : undefined;
}

// What a saved value holds that its fields still take.
function kept(fields: Fields, saved: unknown): ShSettingsSnapshot {
  if (typeof saved !== "object" || saved === null) return {};
  const fine = Object.entries(saved).filter(
    ([id, value]) => refusalIn(fields, id, value) === undefined,
  );
  return Object.fromEntries(fine);
}

/**
 * The settings of an edition that keeps them itself.
 * @since 0.3.0
 */
export interface StoredSettings {
  /** Read, observe and write; each write is checked as {@link settingRefusal} checks a value. */
  readonly port: ShSettingsPort;
  /** Reads the saved values; the defaults stay where the read fails. */
  load(): Promise<void>;
}

/**
 * The settings over an edition's key-value store: the defaults until `load` reads what was saved,
 * leaving out what the fields no longer take. A write its field takes is kept at once and every
 * value saved under {@link SETTINGS_KEY}; `onError` hears a read or a save that fails. `beside`
 * names the sections an edition keeps after the others, such as `SAVES_SECTION` where it reads
 * saves.
 * @since 0.3.0
 * @example
 * const settings = storedSettings(kv, (error) => console.warn("the settings", error));
 * await settings.load();
 * settings.port.set("retentionDays", 90); // { status: "ok" }
 */
export function storedSettings(
  kv: KeyValue,
  onError: (error: unknown) => void,
  beside: readonly ShDeclaredSection[] = [],
): StoredSettings {
  const fields = beside.length === 0 ? FIELDS : new Map([...FIELDS, ...fieldsOf(beside)]);
  const defaults = defaultsOf(fields);
  let values: ShSettingsSnapshot = { ...defaults };
  const listeners = new Set<(snapshot: ShSettingsSnapshot) => void>();
  const changed = (next: ShSettingsSnapshot) => {
    values = next;
    for (const listener of Array.from(listeners)) listener(values);
  };
  const port: ShSettingsPort = {
    get: () => values,
    set(id: string, value: ShSettingValue): ShSettingWriteResult {
      const reason = refusalIn(fields, id, value);
      if (reason) return { status: "refused", reason };
      changed({ ...values, [id]: value });
      kv.set(SETTINGS_KEY, values).catch(onError);
      return { status: "ok" };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return {
    port,
    load: () =>
      kv
        .get(SETTINGS_KEY)
        .then((saved) => changed({ ...defaults, ...kept(fields, saved) }), onError),
  };
}
